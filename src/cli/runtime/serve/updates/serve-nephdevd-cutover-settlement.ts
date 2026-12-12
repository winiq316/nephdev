/** Ends a cutover on one proven slot. Collection is never run here: the generation that serves next owns it. */
import type { NephdevdPendingActivationIntent } from '../../../../shared/remote-runtime/serve-supervisor/nephdevd-supervised-update-handoff'
import type { NephdevdActivationLockControl } from '../../../../main/managed-server/activation/nephdevd-activation-lock'
import type {
  NephdevdActivationRecord,
  NephdevdBaseIdentity,
  NephdevdStateSnapshot
} from '../../../../main/managed-server/activation/nephdevd-activation-record'
import type { NephdevdActivateTransaction } from '../../../../main/managed-server/activation/nephdevd-activation-transaction'
import type {
  NephdevdSlotIdentity,
  NephdevdSlotOptions
} from '../../../../main/managed-server/activation/nephdevd-recovery-slot'
import {
  putTransactionIncumbentBack,
  withActivatedVersion,
  withNephdevdActivationCandidateReady,
  writeNephdevdActivationRecord,
  writeNephdevdActivationTransaction
} from '../../../../main/managed-server/nephdevd-serve-update-runtime'
import { supervisedNephdevdRecoveryOptions } from './serve-nephdevd-recovery-options'
import {
  clearNephdevdUpdateFailureNotice,
  writeNephdevdUpdateFailureNotice
} from './serve-nephdevd-pending-intent'

/** Retiring slots and runtimes is queued for the serving generation, which re-reads every pin when it runs. */
export type NephdevdSettlementMaintenance = {
  transactionId: string
  settled: 'activated' | 'rolled-back'
  candidateVersion: string
}

export function nephdevdSettlementMaintenance(
  transaction: Pick<NephdevdActivateTransaction, 'transactionId' | 'candidateVersion'>,
  settled: NephdevdSettlementMaintenance['settled']
): NephdevdSettlementMaintenance {
  const { transactionId, candidateVersion } = transaction
  return { transactionId, settled, candidateVersion }
}

/** Journal first, then the record: a crash between the two is finished by recovery, never undone. */
export async function commitActivatedNephdevdSlot(options: {
  slotOpts: NephdevdSlotOptions
  userDataPath: string
  intent: NephdevdPendingActivationIntent
  recordBefore: NephdevdActivationRecord
  snapshot: NephdevdStateSnapshot | null
  transaction: NephdevdActivateTransaction
  /** The base build a first cutover replaces; boot rollback returns to it only against this identity. */
  previousBase: NephdevdBaseIdentity | undefined
}): Promise<void> {
  const now = new Date()
  const recordAfter = withActivatedVersion(
    options.recordBefore,
    options.intent.candidateVersion,
    options.snapshot,
    now,
    options.intent.candidateAppVersion,
    options.previousBase
  )
  await writeNephdevdActivationTransaction(
    options.slotOpts,
    withNephdevdActivationCandidateReady(options.transaction, recordAfter, now)
  )
  await writeNephdevdActivationRecord(options.slotOpts, recordAfter)
  // A notice from an earlier attempt at this version would contradict the commit.
  await clearNephdevdUpdateFailureNotice(options.userDataPath).catch(() => undefined)
}

/**
 * The candidate never committed, so the snapshot is put back over anything it wrote, under the
 * profile's exclusive admission. If another owner is live or the restore cannot be done, fence,
 * journal and snapshot stay and nothing is started.
 */
export async function settleUnactivatedNephdevdCandidate(options: {
  slotOpts: NephdevdSlotOptions
  userDataPath: string
  intent: NephdevdPendingActivationIntent
  transaction: NephdevdActivateTransaction
  incumbent: NephdevdSlotIdentity
  /** False while the candidate was never spawned, so there is no state to compare. */
  launched: boolean
  lock: NephdevdActivationLockControl
  why: string
}): Promise<{ restored: true } | { restored: false; reason: string }> {
  const { intent, transaction } = options
  const failure = await putTransactionIncumbentBack(
    supervisedNephdevdRecoveryOptions({ ...options.slotOpts, userDataPath: options.userDataPath }),
    options.lock,
    {
      transactionStartedAt: transaction.startedAt,
      launchedVersion: options.launched ? intent.candidateVersion : null,
      incumbent: options.incumbent,
      restoreState: options.launched ? transaction.snapshot : null,
      candidateProcess: transaction.candidateProcess
    },
    // This run saw only its own child exit; whether anything else owns the profile is probed afresh.
    false
  )
  const reason = failure
    ? `Update to ${intent.candidateAppVersion} failed (${options.why}) and candidate slot ` +
      `${intent.candidateVersion} is stopped, but the previous build was not restored: ${failure} ` +
      `The activation fence, journal and snapshot ${transaction.snapshot.dirName} are retained.`
    : `Update to ${intent.candidateAppVersion} failed and was rolled back to ${intent.fromVersion}: ${options.why}`
  await writeNephdevdUpdateFailureNotice(options.userDataPath, intent.candidateAppVersion, reason)
  return failure ? { restored: false, reason } : { restored: true }
}
