import { nephdevdRemoteBaseDir } from '../install/nephdevd-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type { NephdevdRollbackOptions, NephdevdRollbackResult } from '../install/nephdevd-remote-rollback'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { withRolledBackVersion } from '../activation/nephdevd-activation-record'
import { writeNephdevdActivationRecord } from '../activation/nephdevd-activation-record-store'
import { launchAndJudgeNephdevdSlot } from '../activation/nephdevd-candidate-launch-verdict'
import { assessNephdevdRollback } from './nephdevd-rollback-safety'
import { NEPHDEVD_LOG_FILENAME } from '../install/nephdevd-remote-host-support'
import {
  captureNephdevdStateSnapshotCommand,
  nephdevdRollbackRescueDirName,
  parseNephdevdSnapshotCapture,
  parseNephdevdSnapshotPresence,
  parseNephdevdSnapshotRestore,
  probeNephdevdStateSnapshotCommand,
  restoreNephdevdStateSnapshotCommand
} from '../host-state/nephdevd-state-snapshot'
import {
  newestStateMtimeCommand,
  parseNewestStateMtimeSeconds
} from '../host-state/nephdevd-state-newest-mtime'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import type { NephdevdActivationLockControl } from '../activation/nephdevd-activation-lock'
import {
  rollbackStartingState,
  type NephdevdRollbackTransaction
} from '../activation/nephdevd-activation-transaction'
import {
  createNephdevdRollbackTransaction,
  withNephdevdRollbackPhase,
  withNephdevdRollbackRescue
} from '../activation/nephdevd-activation-transaction-transitions'
import { writeNephdevdActivationTransaction } from '../activation/nephdevd-activation-transaction-store'
import {
  ROLLBACK_STALE_COUNT,
  rollbackLiveChatRefusal,
  rollbackRecountRefusal
} from './nephdevd-rollback-admission'
import { createNephdevdManagedStopRequest } from './nephdevd-managed-remote-stop'
import { runFencedStop } from '../activation/nephdevd-fenced-stop'
import { execNephdevdRemoteOr, withoutAbortSignal } from '../install/nephdevd-remote-runtime-control'
import { execNephdevdStateMutationOr } from '../host-state/nephdevd-state-mutation-exec'
import {
  nephdevdSlotDir,
  resolveNephdevdSlotIdentity,
  type NephdevdSlotIdentity
} from '../activation/nephdevd-recovery-slot'
import { nephdevdSnapshotPath } from '../activation/nephdevd-incumbent-recovery'
import {
  putTransactionIncumbentBack,
  restoreAfterRejectedCandidate
} from '../activation/nephdevd-transaction-incumbent'
import {
  readNephdevdRollbackBarrierTarget,
  rollbackBarrierRefusal,
  stopIncumbentBehindTerminalBarrier
} from './nephdevd-rollback-terminal-barrier'
import { withNephdevdLogTail } from '../install/nephdevd-remote-log-tail'
import { errorMessage } from '../../../shared/errors/error-message'

async function stateWritesSinceActivation(options: NephdevdRollbackOptions): Promise<boolean | null> {
  const activatedAtSeconds = Math.floor(Date.parse(options.record.activatedAt ?? '') / 1000)
  if (!Number.isFinite(activatedAtSeconds)) {
    return null
  }
  const newest = parseNewestStateMtimeSeconds(
    await execNephdevdRemoteOr(
      options,
      newestStateMtimeCommand(
        options.host,
        options.userDataDir,
        nephdevdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  return newest === null ? null : newest >= activatedAtSeconds
}

export async function rollbackNephdevdLocked(
  options: NephdevdRollbackOptions,
  lock: NephdevdActivationLockControl
): Promise<NephdevdRollbackResult> {
  const liveChats = rollbackLiveChatRefusal(options.census)
  if (liveChats) {
    return liveChats
  }
  const now = options.now ?? ((): Date => new Date())
  const snapshot = options.record.snapshot
  const presence = snapshot
    ? parseNephdevdSnapshotPresence(
        await execNephdevdRemoteOr(
          options,
          probeNephdevdStateSnapshotCommand(
            options.host,
            nephdevdSnapshotPath(options, snapshot.dirName),
            nephdevdRemoteBaseDir(options.host, options.remoteHome)
          )
        )
      )
    : 'absent'
  const safety = assessNephdevdRollback({
    record: options.record,
    snapshotPresent: presence === 'unverifiable' ? null : presence === 'present',
    census: options.census,
    targetDaemonProtocol: options.targetDaemonProtocol,
    stateWritesSinceActivation: await stateWritesSinceActivation(options)
  })
  if (safety.safety === 'unsafe') {
    return { outcome: 'refused', code: safety.code, reason: safety.reason }
  }
  if (!snapshot || !options.record.active) {
    return {
      outcome: 'refused',
      code: 'nephdevd_rollback_no_active',
      reason: 'No nephdevd version is active on this host, so there is nothing to roll back from.'
    }
  }
  let incumbent: NephdevdSlotIdentity
  try {
    incumbent = await resolveNephdevdSlotIdentity(options, options.record.active)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      outcome: 'refused',
      code: 'nephdevd_rollback_active_identity_unverifiable',
      reason: `The active nephdevd identity could not be verified: ${errorMessage(error)} Nothing was changed.`
    }
  }

  const barrierTarget = await readNephdevdRollbackBarrierTarget(options, incumbent.version)
  if (barrierTarget.state === 'refused') {
    return { outcome: 'refused', code: barrierTarget.code, reason: barrierTarget.reason }
  }
  const startedAt = now()
  let transaction: NephdevdRollbackTransaction = createNephdevdRollbackTransaction({
    transactionId: randomUUID(),
    incumbentVersion: incumbent.version,
    targetVersion: safety.target,
    recordBefore: options.record,
    recordAfter: withRolledBackVersion(options.record, startedAt),
    rescueDirName: nephdevdRollbackRescueDirName(incumbent.version, startedAt.getTime()),
    now: startedAt
  })
  const fenced = await runFencedStop({
    admissionFenceId: barrierTarget.fencedManagedStop ? transaction.transactionId : undefined,
    recountCensus: options.recountCensus,
    releaseIncumbentAdmission: options.releaseIncumbentAdmission,
    now: () => now().getTime(),
    refuse: (census) => rollbackRecountRefusal(census, barrierTarget.fencedManagedStop),
    prepare: (deadline) => {
      if (deadline !== undefined) {
        lock.retainOnError()
        transaction = {
          ...transaction,
          stopRequest: createNephdevdManagedStopRequest(
            barrierTarget.context,
            transaction.transactionId,
            deadline
          )
        }
      }
      return writeNephdevdActivationTransaction(options, transaction)
    },
    stale: () => ROLLBACK_STALE_COUNT,
    stop: (stillFenced) => {
      lock.retainOnError()
      // Cancellation after mutation could strand a stopped host; finish or recover instead.
      options = withoutAbortSignal(options)
      // Pre-lock census can go stale; the fenced stop supplies the terminal-safety proof.
      return stopIncumbentBehindTerminalBarrier(
        options,
        transaction.stopRequest ??
          createNephdevdManagedStopRequest(barrierTarget.context, transaction.transactionId),
        stillFenced
      )
    },
    // Withdrawn stops leave the incumbent serving and needing admission reopened.
    stopMayHaveBeenSent: (barrier) => barrier.state !== 'withdrawn'
  })
  if ('refused' in fenced) {
    return fenced.refused
  }
  const blocked = rollbackBarrierRefusal(fenced.stopped)
  if (blocked) {
    if (blocked.retainFence) {
      lock.retain()
    }
    const recovered = blocked.restartIncumbent
      ? ` ${await putIncumbentBack(options, lock, transaction, incumbent)}`
      : ''
    return { outcome: blocked.outcome, code: blocked.code, reason: blocked.reason + recovered }
  }
  transaction = withNephdevdRollbackPhase(transaction, 'incumbent-stopped', now())
  await writeNephdevdActivationTransaction(options, transaction)

  const rescue = parseNephdevdSnapshotCapture(
    await execNephdevdStateMutationOr(
      options,
      captureNephdevdStateSnapshotCommand(
        options.host,
        options.userDataDir,
        nephdevdSnapshotPath(options, transaction.rescue.dirName),
        nephdevdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (rescue === 'failed') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'nephdevd_rollback_rescue_snapshot_failed',
      reason:
        'The current state could not be preserved in a rescue snapshot, so the data root was ' +
        `not replaced. ${recovered}`
    }
  }
  transaction = withNephdevdRollbackRescue(transaction, rescue, now())
  await writeNephdevdActivationTransaction(options, transaction)

  // Restore before launching: older builds must never load newer state.
  const restored = parseNephdevdSnapshotRestore(
    await execNephdevdStateMutationOr(
      options,
      restoreNephdevdStateSnapshotCommand(
        options.host,
        options.userDataDir,
        nephdevdSnapshotPath(options, snapshot.dirName),
        nephdevdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (restored !== 'restored') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'nephdevd_rollback_restore_failed',
      reason: `The pre-activation snapshot could not be restored (${restored}). ${recovered}`
    }
  }
  transaction = withNephdevdRollbackPhase(transaction, 'rollback-state-restored', now())
  await writeNephdevdActivationTransaction(options, transaction)

  const targetDir = nephdevdSlotDir(options, safety.target)
  const { verdict, launchError } = await launchAndJudgeNephdevdSlot(options, {
    remoteInstallDir: targetDir,
    fullVersion: safety.target,
    buildHash: options.targetBuildHash
  })
  if (verdict.decision === 'reject') {
    const reason =
      launchError === undefined
        ? verdict.reason
        : `It failed while starting: ${errorMessage(launchError)}`
    const recovered = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: targetDir,
      launchedVersion: safety.target,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: rescueVerdict(transaction),
      launchedFromState: rollbackStartingState(transaction)
    })
    return {
      outcome: 'failed',
      code: launchError === undefined ? verdict.code : 'nephdevd_rollback_target_launch_failed',
      reason: await withNephdevdLogTail(
        options,
        targetDir,
        `The rollback target ${safety.target} did not come up healthy: ${reason} ${recovered} ` +
          `Its stderr is at ${joinRemotePath(options.host, targetDir, NEPHDEVD_LOG_FILENAME)}.`
      )
    }
  }

  // Until target readiness is proven, active must still identify the recoverable incumbent.
  transaction = withNephdevdRollbackPhase(transaction, 'target-ready', now())
  await writeNephdevdActivationTransaction(options, transaction)
  await writeNephdevdActivationRecord(options, transaction.recordAfter)
  return {
    outcome: 'rolled-back',
    target: safety.target,
    discarded: safety.safety === 'lossy' ? safety.discards : [],
    verdict
  }
}

type RestoreState = Parameters<typeof putTransactionIncumbentBack>[2]['restoreState']

function rescueVerdict(transaction: NephdevdRollbackTransaction): RestoreState {
  return transaction.rescue.state === 'pending' ? null : transaction.rescue
}

async function putIncumbentBack(
  options: NephdevdRollbackOptions,
  lock: NephdevdActivationLockControl,
  transaction: NephdevdRollbackTransaction,
  incumbent: NephdevdSlotIdentity
): Promise<string> {
  const failure = await putTransactionIncumbentBack(options, lock, {
    transactionStartedAt: transaction.startedAt,
    launchedVersion: null,
    incumbent,
    restoreState: rescueVerdict(transaction)
  })
  return failure ?? `nephdevd ${incumbent.version} was restored and is serving again.`
}
