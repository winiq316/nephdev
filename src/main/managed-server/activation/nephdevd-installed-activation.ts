/** Journal durably before mutation so interrupted deploys can finish or recover. Release the fence only once the host is provably settled on one slot. */
import { nephdevdRemoteBaseDir } from '../install/nephdevd-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type { NephdevdDeployOptions, NephdevdDeployResult } from '../install/nephdevd-remote-deploy'
import { withActivatedVersion } from './nephdevd-activation-record'
import {
  readNephdevdActivationRecord,
  writeNephdevdActivationRecord
} from './nephdevd-activation-record-store'
import { launchAndJudgeNephdevdSlot } from './nephdevd-candidate-launch-verdict'
import { recountLostInProcessCount } from './nephdevd-update-plan'
import {
  asksCandidateForLiveDaemons,
  awaitsCandidateDaemonProbe,
  censusForLockedRecord,
  countedLockedRecord,
  nephdevdUpdatePlanner,
  type NephdevdUpdatePlan
} from './nephdevd-activation-census'
import { runFencedStop } from './nephdevd-fenced-stop'
import { NEPHDEVD_LOG_FILENAME } from '../install/nephdevd-remote-host-support'
import {
  NEPHDEVD_SNAPSHOT_SPACE_INSUFFICIENT_CODE,
  nephdevdSnapshotRoomRefusal
} from '../host-state/nephdevd-snapshot-room'
import { nephdevdSnapshotDirName } from '../host-state/nephdevd-state-snapshot'
import { captureNephdevdActivationSnapshot } from './nephdevd-activation-snapshot-capture'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { computeLocalNephdevdBuildHash } from '../install/nephdevd-local-build-hash'
import { preflightNephdevdCandidate } from './nephdevd-candidate-preflight'
import type { NephdevdActivationLockControl } from './nephdevd-activation-lock'
import type { NephdevdActivateTransaction } from './nephdevd-activation-transaction'
import {
  createNephdevdActivationTransaction,
  withNephdevdActivationCandidateReady,
  withNephdevdActivationIncumbentStopped,
  withNephdevdActivationSnapshot
} from './nephdevd-activation-transaction-transitions'
import { writeNephdevdActivationTransaction } from './nephdevd-activation-transaction-store'
import { execNephdevdRemoteOr, withoutAbortSignal } from '../install/nephdevd-remote-runtime-control'
import {
  initialNephdevdActivationAdmissionCommand,
  parseInitialNephdevdActivationAdmission
} from './nephdevd-initial-activation-admission'
import { nephdevdSlotDir, type NephdevdSlotIdentity } from './nephdevd-recovery-slot'
import {
  resolveTransactionIncumbent,
  restartAfterSnapshotFailure,
  restoreAfterRejectedCandidate,
  stopTransactionIncumbent
} from './nephdevd-transaction-incumbent'
import { withNephdevdLogTail } from '../install/nephdevd-remote-log-tail'
import { nephdevdCandidateLaunchFailureCode } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import { errorMessage } from '../../../shared/errors/error-message'

type Outcome = Extract<NephdevdDeployResult, { outcome: 'installed-not-activated' }>

export const NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE = 'nephdevd_activation_policy_refused'

export async function activateInstalledNephdevd(
  options: NephdevdDeployOptions & { localNephdevdDir: string },
  fullVersion: string,
  remoteDir: string,
  lock: NephdevdActivationLockControl
): Promise<NephdevdDeployResult> {
  const now = options.now ?? ((): Date => new Date())
  const notActivated = (
    code: string,
    reason: string,
    extra: { startCheckFailed?: true; forceable?: true } = {}
  ): Outcome => ({ outcome: 'installed-not-activated', fullVersion, code, reason, ...extra })
  const deferred = (defer: Extract<NephdevdUpdatePlan, { action: 'defer' }>): Outcome =>
    notActivated(defer.code, defer.reason, defer.forceable ? { forceable: true } : {})
  const record = await readNephdevdActivationRecord(options)
  const planFor = nephdevdUpdatePlanner(record, fullVersion, options.force)
  const census = censusForLockedRecord(options, record)
  let plan = planFor(census)
  if (plan.action === 'noop') {
    return { outcome: 'already-active', fullVersion }
  }
  const refusal = options.admitRecord?.(record, fullVersion)
  if (refusal) {
    return notActivated(NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE, refusal)
  }
  // Read the candidate's identity before any stop: a bundle without the Node launcher
  // (e.g. a standalone Bun build) must refuse here, while the incumbent still serves.
  let candidateBuildHash: string
  try {
    candidateBuildHash = computeLocalNephdevdBuildHash(options.localNephdevdDir)
  } catch (error) {
    return notActivated(
      'nephdevd_candidate_identity_unreadable',
      `The ${fullVersion} bundle at ${options.localNephdevdDir} has no readable launcher to prove ` +
        `which build a launch serves: ${errorMessage(error)} Nothing was stopped.`,
      { startCheckFailed: true }
    )
  }
  const asksCandidate = asksCandidateForLiveDaemons(census, options.force)
  if (plan.action === 'defer' && !awaitsCandidateDaemonProbe(census, plan, asksCandidate)) {
    return deferred(plan)
  }
  const preflight = await preflightNephdevdCandidate(
    { ...options, remoteInstallDir: remoteDir, fullVersion },
    asksCandidate
  )
  if ('failure' in preflight) {
    return notActivated(preflight.code, preflight.failure, { startCheckFailed: true })
  }
  const { hostDaemonProtocols } = preflight
  plan = planFor(census, hostDaemonProtocols)
  if (plan.action === 'defer') {
    return deferred(plan)
  }

  // Proven not running and unstartable (#52171): it is never relaunched here, so its hash is not needed.
  let leaveStopped = census.incumbentStopped === true
  let incumbent: NephdevdSlotIdentity | null = null
  if (record.active) {
    const resolved = await resolveTransactionIncumbent(options, record.active, leaveStopped)
    if ('unverified' in resolved) {
      return notActivated(
        'nephdevd_incumbent_identity_unverifiable',
        `The active nephdevd ${record.active} build identity could not be verified before ` +
          `stopping it: ${resolved.unverified} Nothing was stopped.`
      )
    }
    incumbent = resolved
  } else {
    const admission = parseInitialNephdevdActivationAdmission(
      await execNephdevdRemoteOr(
        options,
        initialNephdevdActivationAdmissionCommand(
          options.host,
          options.userDataDir,
          remoteDir,
          options.nodePath
        )
      )
    )
    if (admission.decision === 'defer') {
      return notActivated(admission.code, admission.reason)
    }
  }

  // Scan snapshot room before recount so slow scans cannot outdate stop admission.
  const roomless = await nephdevdSnapshotRoomRefusal(options, record, fullVersion)
  if (roomless) {
    return notActivated(NEPHDEVD_SNAPSHOT_SPACE_INSUFFICIENT_CODE, roomless)
  }

  const startedAt = now()
  let transaction: NephdevdActivateTransaction = createNephdevdActivationTransaction({
    transactionId: randomUUID(),
    candidateVersion: fullVersion,
    appVersion: options.appVersion,
    recordBefore: record,
    snapshotDirName: nephdevdSnapshotDirName(fullVersion, startedAt.getTime()),
    now: startedAt
  })
  const beginMutating = (): void => {
    lock.retainOnError()
    // After mutation starts, cancellation would strand a stopped host; finish or roll back.
    options = withoutAbortSignal(options)
  }
  if (incumbent) {
    // Recount immediately before stop; the initial census may predate a long upload.
    const fenced = await runFencedStop({
      recountCensus: () =>
        countedLockedRecord(options, record)
          ? options.recountCensus()
          : Promise.reject(new Error('not the incumbent this update counted')),
      releaseIncumbentAdmission: options.releaseIncumbentAdmission,
      now: () => now().getTime(),
      refuse: (recounted) => {
        const plan =
          recountLostInProcessCount(census, recounted) ?? planFor(recounted, hostDaemonProtocols)
        return plan.action === 'defer' ? deferred(plan) : null
      },
      prepare: () => writeNephdevdActivationTransaction(options, transaction),
      stale: () =>
        notActivated(
          'nephdevd_update_terminal_census_unavailable',
          'The terminal count went stale before the current server could be stopped, so nothing ' +
            'was stopped. NephDev will try the update again.'
        ),
      stop: () => {
        beginMutating()
        // A stop that signalled a live process proves the incumbent was serving after all.
        return stopTransactionIncumbent(
          options,
          incumbent,
          lock,
          () => {
            leaveStopped = false
          },
          remoteDir
        )
      },
      stopMayHaveBeenSent: (unstopped) => unstopped === null || unstopped.stopMayBeUnderway
    })
    if ('refused' in fenced) {
      return fenced.refused
    }
    if (fenced.stopped) {
      return notActivated(
        'nephdevd_outgoing_stop_incomplete',
        `${fenced.stopped.reason} No snapshot was taken and the candidate was not started. NephDev ` +
          'requires matching runtime readiness before signaling an incumbent and confirmed exit ' +
          'before snapshotting.'
      )
    }
  } else {
    await writeNephdevdActivationTransaction(options, transaction)
    beginMutating()
  }
  transaction = withNephdevdActivationIncumbentStopped(transaction, now())
  await writeNephdevdActivationTransaction(options, transaction)

  const captured = await captureNephdevdActivationSnapshot(options, transaction, record)
  if (captured.state === 'failed') {
    const { reason } = captured
    const restarted = incumbent
      ? ` The incumbent was stopped before snapshotting; ${await restartAfterSnapshotFailure(options, incumbent, lock, leaveStopped)}`
      : ''
    throw new Error(
      `Could not snapshot ${options.userDataDir} before activating ${fullVersion}` +
        `${reason ? `: ${reason}` : ''}. NephDev's persisted state carries no schema version, so ` +
        'without a snapshot a rollback has no way back. Refusing to activate. Fix what stops ' +
        `the copy (often a full disk or quota on ${nephdevdRemoteBaseDir(options.host, options.remoteHome)}), ` +
        `then reconnect.${restarted}`
    )
  }
  const { snapshot } = captured
  transaction = withNephdevdActivationSnapshot(transaction, captured.state, now())
  await writeNephdevdActivationTransaction(options, transaction)

  const { verdict, launchError } = await launchAndJudgeNephdevdSlot(options, {
    remoteInstallDir: remoteDir,
    fullVersion,
    buildHash: candidateBuildHash
  })
  if (verdict.decision === 'reject') {
    const [code, reason] =
      launchError === undefined
        ? [verdict.code, verdict.reason]
        : [
            nephdevdCandidateLaunchFailureCode(launchError),
            `The candidate failed while starting: ${errorMessage(launchError)}`
          ]
    const restored = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: nephdevdSlotDir(options, transaction.candidateVersion),
      launchedVersion: transaction.candidateVersion,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: transaction.snapshot,
      leaveIncumbentStopped: leaveStopped
    })
    const located =
      `${reason} Candidate stderr is at ` +
      `${joinRemotePath(options.host, remoteDir, NEPHDEVD_LOG_FILENAME)}. ${restored}`
    return notActivated(code, await withNephdevdLogTail(options, remoteDir, located), {
      startCheckFailed: true
    })
  }

  const recordAfter = withActivatedVersion(record, fullVersion, snapshot, now(), options.appVersion)
  transaction = withNephdevdActivationCandidateReady(transaction, recordAfter, now())
  await writeNephdevdActivationTransaction(options, transaction)
  await writeNephdevdActivationRecord(options, recordAfter)
  return { outcome: 'installed-and-activated', fullVersion, verdict }
}
