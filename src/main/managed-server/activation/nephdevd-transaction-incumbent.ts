import type { NephdevdActivationLockControl } from './nephdevd-activation-lock'
import type { NephdevdSnapshotVerdict } from './nephdevd-activation-transaction'
import type { NephdevdCandidateProcess } from './nephdevd-foreground-candidate-process'
import { nephdevdStopFreedTheHost } from '../install/nephdevd-remote-process-control'
import { withoutAbortSignal } from '../install/nephdevd-remote-runtime-control'
import {
  launchNephdevdSlot,
  nephdevdSlotDir,
  resolveNephdevdSlotIdentity,
  slotProvenStopped,
  stopNephdevdSlot,
  NEPHDEVD_SLOT_STOP_WAIT_SECONDS,
  type NephdevdSlotIdentity,
  type NephdevdSlotOptions
} from './nephdevd-recovery-slot'
import {
  recoverNephdevdIncumbent,
  type NephdevdIncumbentRecoveryOptions
} from './nephdevd-incumbent-recovery'
import { errorMessage } from '../../../shared/errors/error-message'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'

/** A stopped incumbent this update never relaunches needs no build hash; an unreadable one must not block it (#52171). */
export async function resolveTransactionIncumbent(
  options: NephdevdSlotOptions,
  version: string,
  leaveStopped: boolean
): Promise<NephdevdSlotIdentity | { unverified: string }> {
  try {
    return await resolveNephdevdSlotIdentity(options, version)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return leaveStopped
      ? { version, remoteDir: nephdevdSlotDir(options, version), buildHash: '' }
      : { unverified: errorMessage(error) }
  }
}

const LEFT_STOPPED = (version: string): string =>
  `nephdevd ${version} was not running before this update and could not start, so it was left ` +
  'stopped. NephDev will try the update again.'

/** Return null on proven exit; otherwise retain the fence when a delivered stop may still change the host. */
export async function stopTransactionIncumbent(
  options: NephdevdSlotOptions,
  incumbent: NephdevdSlotIdentity,
  lock: NephdevdActivationLockControl,
  /** Called when the stop signalled a live process: that incumbent was serving and must be relaunched on rollback. */
  onSignalled?: () => void,
  /** The candidate slot, whose runtime can read owner records if the incumbent's broke. */
  candidateDir?: string
): Promise<{ reason: string; stopMayBeUnderway: boolean } | null> {
  const stopped = await stopNephdevdSlot(options, incumbent.remoteDir, false)
  if (stopped === 'stopped') {
    onSignalled?.()
  }
  if (nephdevdStopFreedTheHost(stopped)) {
    return null
  }
  // No stop was sent: a slot that died before readiness (or exec) has no PID to agree with (#52171).
  if (
    (stopped === 'unknown' || stopped === 'no-pid') &&
    (await slotProvenStopped(options, incumbent.remoteDir, candidateDir ? [candidateDir] : []))
  ) {
    return null
  }
  // Only a stop that may have been delivered can still change the host; otherwise nothing happened.
  const stopMayBeUnderway = stopped === 'still-running' || stopped === 'unconfirmed'
  if (stopMayBeUnderway) {
    lock.retain()
  }
  return {
    reason:
      `Could not verify that nephdevd ${incumbent.version} exited within ` +
      `${NEPHDEVD_SLOT_STOP_WAIT_SECONDS}s (${stopped}).`,
    stopMayBeUnderway
  }
}

export async function restartAfterSnapshotFailure(
  options: NephdevdSlotOptions,
  incumbent: NephdevdSlotIdentity,
  lock: NephdevdActivationLockControl,
  /** The incumbent was proven not running and could not start before this update (#52171). */
  leaveStopped = false
): Promise<string> {
  if (leaveStopped) {
    // Nothing changed the state and nothing ran before; relaunching a known-failing slot would only retain the fence.
    lock.recovered()
    return LEFT_STOPPED(incumbent.version)
  }
  try {
    await launchNephdevdSlot(withoutAbortSignal(options), incumbent)
    lock.recovered()
    return `nephdevd ${incumbent.version} was restarted and is serving again.`
  } catch (error) {
    lock.retain()
    return `restarting nephdevd ${incumbent.version} failed: ${errorMessage(error)} This host requires recovery.`
  }
}

/** Restore changed state and incumbent only after both slots prove exit; refusal retains the fence. */
export async function putTransactionIncumbentBack(
  options: NephdevdIncumbentRecoveryOptions,
  lock: NephdevdActivationLockControl,
  input: {
    transactionStartedAt: string
    launchedVersion: string | null
    incumbent: NephdevdSlotIdentity | null
    restoreState: NephdevdSnapshotVerdict | null
    launchedFromState?: NephdevdSnapshotVerdict | null
    candidateProcess?: NephdevdCandidateProcess
  },
  /** False when the caller saw only its own child exit: the slots are then probed again. */
  slotsProvenExited = true
): Promise<string | null> {
  try {
    const recovery = await recoverNephdevdIncumbent(withoutAbortSignal(options), {
      ...input,
      slotsProvenExited
    })
    if (recovery.outcome === 'refused') {
      lock.retain()
      return recovery.reason
    }
    lock.recovered()
    return null
  } catch (error) {
    lock.retain()
    return `Restoring the previous version failed: ${errorMessage(error)} This host requires recovery.`
  }
}

/** Stop the rejected candidate before safely restoring incumbent state. */
export async function restoreAfterRejectedCandidate(
  options: NephdevdSlotOptions,
  lock: NephdevdActivationLockControl,
  input: {
    launchedDir: string
    launchedVersion: string
    transactionStartedAt: string
    incumbent: NephdevdSlotIdentity | null
    restoreState: NephdevdSnapshotVerdict | null
    launchedFromState?: NephdevdSnapshotVerdict | null
    /** See restartAfterSnapshotFailure: restore state, but do not relaunch an unstartable incumbent. */
    leaveIncumbentStopped?: boolean
  }
): Promise<string> {
  const { launchedDir, leaveIncumbentStopped, ...restore } = input
  const stopped = await stopNephdevdSlot(withoutAbortSignal(options), launchedDir, true).catch(
    (error: unknown) => `unverifiable: ${errorMessage(error)}`
  )
  if (stopped !== 'stopped' && stopped !== 'already-exited') {
    lock.retain()
    return (
      `nephdevd ${input.launchedVersion} could not be confirmed stopped (${stopped}), so nothing ` +
      'was restored over state it may still own. This host requires recovery.'
    )
  }
  const failure = await putTransactionIncumbentBack(
    leaveIncumbentStopped ? { ...options, skipIncumbentLaunch: true } : options,
    lock,
    restore
  )
  return (
    failure ??
    (input.incumbent && leaveIncumbentStopped
      ? LEFT_STOPPED(input.incumbent.version)
      : input.incumbent
        ? `nephdevd ${input.incumbent.version} was restarted and is serving again.`
        : 'No previous version was active, so this host is now serving nothing.')
  )
}
