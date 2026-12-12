// Only process-exited may commit; dispatched phases nest under prepared for released readers.
import {
  serializeNephdevdActivationRecord,
  withDeactivatedVersion,
  withDeactivatedVersionCommitted,
  type NephdevdActivationRecord
} from '../activation/nephdevd-activation-record'
import { NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from '../activation/nephdevd-activation-transaction-schema'
import type { NephdevdManagedStopRequest } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'

export type NephdevdDecommissionTransaction = {
  schemaVersion: typeof NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION
  transactionId: string
  operation: 'decommission'
  phase: 'prepared' | 'stop-dispatched' | 'process-exited'
  startedAt: string
  updatedAt: string
  activeVersion: string
  recordBefore: NephdevdActivationRecord
  recordAfter: NephdevdActivationRecord
  request: NephdevdManagedStopRequest | null
}

/** Released desktops drop this field. */
type NephdevdDecommissionDispatch = {
  phase: 'stop-dispatched' | 'process-exited'
  request: NephdevdManagedStopRequest
}

type NephdevdDecommissionJournal = Omit<NephdevdDecommissionTransaction, 'phase' | 'request'> & {
  phase: 'prepared'
  request: null
  dispatched?: NephdevdDecommissionDispatch
}

export type NephdevdDecommissionRecoveryPlan =
  | { action: 'confirm-decommissioned'; version: string; record: NephdevdActivationRecord | null }
  /** Completion or cancellation must settle a possibly delivered request. */
  | { action: 'resume-stop'; request: NephdevdManagedStopRequest; record: NephdevdActivationRecord }
  | { action: 'keep-serving'; version: string }

export function createNephdevdDecommissionTransaction(options: {
  transactionId: string
  recordBefore: NephdevdActivationRecord & { active: string }
  now: Date
}): NephdevdDecommissionTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'decommission',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    activeVersion: options.recordBefore.active,
    recordBefore: options.recordBefore,
    recordAfter: withDeactivatedVersion(options.recordBefore),
    request: null
  }
}

export function withNephdevdDecommissionStopDispatched(
  transaction: NephdevdDecommissionTransaction,
  request: NephdevdManagedStopRequest,
  now: Date
): NephdevdDecommissionTransaction {
  return { ...transaction, phase: 'stop-dispatched', updatedAt: now.toISOString(), request }
}

export function withNephdevdDecommissionProcessExited(
  transaction: NephdevdDecommissionTransaction,
  now: Date
): NephdevdDecommissionTransaction {
  return { ...transaction, phase: 'process-exited', updatedAt: now.toISOString() }
}

/** Keep top-level prepared so released readers relaunch the recorded build instead of downgrading.
 * Their parser drops dispatched; their completed-stop path loses activeAppVersion protection. */
export function nephdevdDecommissionJournal(
  transaction: NephdevdDecommissionTransaction
): NephdevdDecommissionJournal {
  const { phase, request, ...rest } = transaction
  return phase === 'prepared' || !request
    ? { ...rest, phase: 'prepared', request: null }
    : { ...rest, phase: 'prepared', request: null, dispatched: { phase, request } }
}

export function nephdevdDecommissionTransactionDefect(
  transaction: NephdevdDecommissionTransaction
): string | null {
  if (transaction.recordBefore.active !== transaction.activeVersion) {
    return 'decommission version does not match recordBefore'
  }
  if (
    serializeNephdevdActivationRecord(transaction.recordAfter) !==
    serializeNephdevdActivationRecord(withDeactivatedVersion(transaction.recordBefore))
  ) {
    return 'recordAfter is not the deactivated recordBefore'
  }
  if (transaction.request && transaction.request.version !== transaction.activeVersion) {
    return 'stop request names another version'
  }
  return null
}

export function planNephdevdDecommissionRecovery(
  transaction: NephdevdDecommissionTransaction,
  committed: boolean
): NephdevdDecommissionRecoveryPlan {
  if (committed) {
    return { action: 'confirm-decommissioned', version: transaction.activeVersion, record: null }
  }
  if (transaction.phase === 'process-exited') {
    return {
      action: 'confirm-decommissioned',
      version: transaction.activeVersion,
      record: committedNephdevdDecommissionRecord(transaction)
    }
  }
  if (transaction.phase === 'stop-dispatched' && transaction.request) {
    return {
      action: 'resume-stop',
      request: transaction.request,
      record: committedNephdevdDecommissionRecord(transaction)
    }
  }
  return { action: 'keep-serving', version: transaction.activeVersion }
}

/** Preserve advisory fields alongside the journaled recordAfter. */
export function committedNephdevdDecommissionRecord(
  transaction: NephdevdDecommissionTransaction
): NephdevdActivationRecord {
  return withDeactivatedVersionCommitted(transaction.recordBefore)
}
