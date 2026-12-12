// Journal before mutation and retain until the recorded slot is restored; recordAfter/core matching determines commit during recovery.
import {
  parseNephdevdActivationRecord,
  coreNephdevdActivationRecord,
  serializeNephdevdActivationRecord,
  type NephdevdActivationRecord
} from './nephdevd-activation-record'
import {
  type NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
  NephdevdActivationTransactionSchema
} from './nephdevd-activation-transaction-schema'
import {
  nephdevdDecommissionJournal,
  nephdevdDecommissionTransactionDefect,
  planNephdevdDecommissionRecovery,
  type NephdevdDecommissionRecoveryPlan,
  type NephdevdDecommissionTransaction
} from '../lifecycle/nephdevd-decommission-transaction'
import { errorMessage } from '../../../shared/errors/error-message'
import type { NephdevdCandidateProcess } from './nephdevd-foreground-candidate-process'
import { RELAY_INSTALL_LOCK_NAME } from '../../../shared/remote-runtime/relay/relay-install-lock-name'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import type { NephdevdManagedStopRequest } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'

export const NEPHDEVD_ACTIVATION_TRANSACTION_FILENAME = 'transaction.json'
export const NEPHDEVD_ACTIVATION_TRANSACTION_DIRNAME = '.nephdevd-activation-transaction'

export function nephdevdActivationTransactionRoot(
  host: RemoteHostPlatform,
  remoteHome: string
): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR, NEPHDEVD_ACTIVATION_TRANSACTION_DIRNAME)
}

export function nephdevdActivationFenceLockDir(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(
    host,
    nephdevdActivationTransactionRoot(host, remoteHome),
    RELAY_INSTALL_LOCK_NAME
  )
}

export function nephdevdActivationTransactionPath(
  host: RemoteHostPlatform,
  remoteHome: string
): string {
  return joinRemotePath(
    host,
    nephdevdActivationTransactionRoot(host, remoteHome),
    NEPHDEVD_ACTIVATION_TRANSACTION_FILENAME
  )
}

export type NephdevdSnapshotVerdict = {
  dirName: string
  state: 'pending' | 'captured' | 'empty'
}

export type NephdevdActivateTransaction = {
  schemaVersion: typeof NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION
  transactionId: string
  operation: 'activate'
  phase: 'prepared' | 'incumbent-stopped' | 'snapshot-captured' | 'candidate-ready'
  startedAt: string
  updatedAt: string
  candidateVersion: string
  /** Retain the initiating app version when recovery finishes the activation commit. */
  candidateAppVersion?: string | null
  recordBefore: NephdevdActivationRecord
  recordAfter: NephdevdActivationRecord | null
  snapshot: NephdevdSnapshotVerdict
  /** A foreground candidate has no slot PID file; journaled before it may take the profile. */
  candidateProcess?: NephdevdCandidateProcess
}

export type NephdevdRollbackTransaction = {
  schemaVersion: typeof NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION
  transactionId: string
  operation: 'rollback'
  phase:
    | 'prepared'
    | 'incumbent-stopped'
    | 'rescue-captured'
    | 'rollback-state-restored'
    | 'target-ready'
  startedAt: string
  updatedAt: string
  incumbentVersion: string
  targetVersion: string
  recordBefore: NephdevdActivationRecord
  recordAfter: NephdevdActivationRecord
  rescue: NephdevdSnapshotVerdict
  stopRequest?: NephdevdManagedStopRequest
}

export type NephdevdActivationTransaction =
  | NephdevdActivateTransaction
  | NephdevdRollbackTransaction
  | NephdevdDecommissionTransaction

type NephdevdActivationTransactionReadResult =
  | { state: 'absent' }
  | { state: 'ok'; transaction: NephdevdActivationTransaction }
  | { state: 'unreadable'; reason: string }

/** Recovery must quiesce the launched slot before undoing state. */
type NephdevdTransactionRecoveryPlan =
  | { action: 'stabilize-committed'; activeVersion: string | null }
  /** Candidate passed readiness; only committing its journaled activation record remains. */
  | { action: 'finish-commit'; record: NephdevdActivationRecord }
  | {
      action: 'undo'
      /** Slot that may have used state after the handoff. */
      launchedVersion: string | null
      activeVersion: string | null
      restoreState: NephdevdSnapshotVerdict | null
      launchedFromState?: NephdevdSnapshotVerdict | null
    }
  | NephdevdDecommissionRecoveryPlan
  | { action: 'refuse'; code: string; reason: string }

export function parseNephdevdActivationTransaction(
  raw: string | null
): NephdevdActivationTransactionReadResult {
  if (raw === null || raw.trim() === '') {
    return { state: 'absent' }
  }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (error) {
    return unreadable(`transaction is not JSON: ${errorMessage(error)}`)
  }
  const parsed = NephdevdActivationTransactionSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path.length ? issue.path.join('.') : 'transaction'
    return unreadable(`${path} is invalid: ${issue?.message ?? 'unknown shape'}`)
  }
  const recordBefore = parseNestedRecord(parsed.data.recordBefore, 'recordBefore')
  if (recordBefore.state === 'unreadable') {
    return recordBefore
  }
  if (parsed.data.operation === 'decommission') {
    const after = parseNestedRecord(parsed.data.recordAfter, 'recordAfter')
    if (after.state === 'unreadable') {
      return after
    }
    const { dispatched, ...journal } = parsed.data
    const transaction = {
      ...journal,
      ...dispatched,
      recordBefore: recordBefore.record,
      recordAfter: after.record
    }
    const defect = nephdevdDecommissionTransactionDefect(transaction)
    return defect ? unreadable(defect) : { state: 'ok', transaction }
  }
  if (parsed.data.operation === 'activate') {
    const recordAfter =
      parsed.data.recordAfter === null
        ? null
        : parseNestedRecord(parsed.data.recordAfter, 'recordAfter')
    if (recordAfter?.state === 'unreadable') {
      return recordAfter
    }
    if (recordAfter && recordAfter.record.active !== parsed.data.candidateVersion) {
      return unreadable('recordAfter does not activate candidateVersion')
    }
    return {
      state: 'ok',
      transaction: {
        ...parsed.data,
        recordBefore: recordBefore.record,
        recordAfter: recordAfter?.record ?? null
      }
    }
  }
  const recordAfter = parseNestedRecord(parsed.data.recordAfter, 'recordAfter')
  if (recordAfter.state === 'unreadable') {
    return recordAfter
  }
  if (
    recordBefore.record.active !== parsed.data.incumbentVersion ||
    recordBefore.record.previous !== parsed.data.targetVersion
  ) {
    return unreadable('rollback versions do not match recordBefore')
  }
  if (
    recordAfter.record.active !== parsed.data.targetVersion ||
    recordAfter.record.previous !== null ||
    recordAfter.record.snapshot !== null
  ) {
    return unreadable('recordAfter is not a completed rollback record')
  }
  return {
    state: 'ok',
    transaction: {
      ...parsed.data,
      recordBefore: recordBefore.record,
      recordAfter: recordAfter.record
    }
  }
}

export function serializeNephdevdActivationTransaction(
  transaction: NephdevdActivationTransaction & { fenceToken?: string }
): string {
  // Decommission serialization must preserve any existing fenceToken.
  const journal =
    transaction.operation === 'decommission' ? nephdevdDecommissionJournal(transaction) : transaction
  return `${JSON.stringify(journal, null, 2)}\n`
}

export function planNephdevdTransactionRecovery(
  transaction: NephdevdActivationTransaction,
  currentRecord: NephdevdActivationRecord
): NephdevdTransactionRecoveryPlan {
  if (transaction.operation === 'decommission') {
    const committed = sameNephdevdActivationRecord(currentRecord, transaction.recordAfter)
    return committed || sameNephdevdActivationRecord(currentRecord, transaction.recordBefore)
      ? planNephdevdDecommissionRecovery(transaction, committed)
      : recordChangedRefusal(transaction)
  }
  if (
    transaction.recordAfter &&
    sameNephdevdActivationRecord(currentRecord, transaction.recordAfter)
  ) {
    return {
      action: 'stabilize-committed',
      activeVersion: transaction.recordAfter.active
    }
  }
  if (!sameNephdevdActivationRecord(currentRecord, transaction.recordBefore)) {
    return recordChangedRefusal(transaction)
  }
  if (transaction.phase === 'candidate-ready' || transaction.phase === 'target-ready') {
    return {
      action: 'finish-commit',
      record: transaction.recordAfter ?? neverRecord()
    }
  }
  if (transaction.operation === 'activate') {
    // Launch follows a durable snapshot verdict.
    const launched = transaction.phase === 'snapshot-captured'
    return {
      action: 'undo',
      launchedVersion: launched ? transaction.candidateVersion : null,
      activeVersion: transaction.recordBefore.active,
      restoreState: launched ? transaction.snapshot : null
    }
  }
  // Rescue holds incumbent state; restore it once target-state replacement may have begun.
  const replaced = transaction.phase === 'rollback-state-restored'
  const rescued = replaced || transaction.phase === 'rescue-captured'
  return {
    action: 'undo',
    launchedVersion: replaced ? transaction.targetVersion : null,
    activeVersion: transaction.incumbentVersion,
    // A mid-restore crash retains rescue-captured even when live state is already partly replaced.
    restoreState: rescued ? transaction.rescue : null,
    launchedFromState: replaced ? rollbackStartingState(transaction) : null
  }
}

export function rollbackStartingState(
  transaction: Pick<NephdevdRollbackTransaction, 'recordBefore'>
): NephdevdSnapshotVerdict | null {
  const snapshot = transaction.recordBefore.snapshot
  return snapshot ? { dirName: snapshot.dirName, state: 'captured' } : null
}

export function sameNephdevdActivationRecord(
  left: NephdevdActivationRecord,
  right: NephdevdActivationRecord
): boolean {
  return (
    serializeNephdevdActivationRecord(coreNephdevdActivationRecord(left)) ===
    serializeNephdevdActivationRecord(coreNephdevdActivationRecord(right))
  )
}

function parseNestedRecord(
  value: unknown,
  field: string
): { state: 'ok'; record: NephdevdActivationRecord } | { state: 'unreadable'; reason: string } {
  const parsed = parseNephdevdActivationRecord(JSON.stringify(value))
  return parsed.state === 'ok'
    ? { state: 'ok', record: parsed.record }
    : unreadable(
        `${field} is invalid: ${parsed.state === 'absent' ? 'record is absent' : parsed.reason}`
      )
}

function recordChangedRefusal(
  transaction: NephdevdActivationTransaction
): Extract<NephdevdTransactionRecoveryPlan, { action: 'refuse' }> {
  return {
    action: 'refuse',
    code: 'nephdevd_recovery_activation_record_changed',
    reason:
      `The activation record matches neither side of the interrupted ${transaction.operation}. ` +
      'Preserving the activation fence for operator inspection.'
  }
}

function neverRecord(): never {
  throw new Error('A committed phase must carry its record; the schema enforces this.')
}

function unreadable(reason: string): { state: 'unreadable'; reason: string } {
  return { state: 'unreadable', reason }
}
