import type { NephdevdActivationRecord } from './nephdevd-activation-record'
import { NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from './nephdevd-activation-transaction-schema'
import type { NephdevdCandidateProcess } from './nephdevd-foreground-candidate-process'
import type {
  NephdevdActivateTransaction,
  NephdevdRollbackTransaction
} from './nephdevd-activation-transaction'

export function createNephdevdActivationTransaction(options: {
  transactionId: string
  candidateVersion: string
  appVersion?: string
  recordBefore: NephdevdActivationRecord
  snapshotDirName: string
  now: Date
}): NephdevdActivateTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'activate',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    candidateVersion: options.candidateVersion,
    candidateAppVersion: options.appVersion ?? null,
    recordBefore: options.recordBefore,
    recordAfter: null,
    snapshot: { dirName: options.snapshotDirName, state: 'pending' }
  }
}

export function withNephdevdActivationIncumbentStopped(
  transaction: NephdevdActivateTransaction,
  now: Date
): NephdevdActivateTransaction {
  return {
    ...transaction,
    phase: 'incumbent-stopped',
    updatedAt: now.toISOString()
  }
}

export function withNephdevdActivationSnapshot(
  transaction: NephdevdActivateTransaction,
  state: 'captured' | 'empty',
  now: Date
): NephdevdActivateTransaction {
  return {
    ...transaction,
    phase: 'snapshot-captured',
    updatedAt: now.toISOString(),
    snapshot: { dirName: transaction.snapshot.dirName, state }
  }
}

export function withNephdevdActivationCandidateProcess(
  transaction: NephdevdActivateTransaction,
  candidateProcess: NephdevdCandidateProcess,
  now: Date
): NephdevdActivateTransaction {
  return { ...transaction, updatedAt: now.toISOString(), candidateProcess }
}

export function withNephdevdActivationCandidateReady(
  transaction: NephdevdActivateTransaction,
  recordAfter: NephdevdActivationRecord,
  now: Date
): NephdevdActivateTransaction {
  return {
    ...transaction,
    phase: 'candidate-ready',
    updatedAt: now.toISOString(),
    recordAfter
  }
}

export function createNephdevdRollbackTransaction(options: {
  transactionId: string
  incumbentVersion: string
  targetVersion: string
  recordBefore: NephdevdActivationRecord
  recordAfter: NephdevdActivationRecord
  rescueDirName: string
  now: Date
}): NephdevdRollbackTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: NEPHDEVD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'rollback',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    incumbentVersion: options.incumbentVersion,
    targetVersion: options.targetVersion,
    recordBefore: options.recordBefore,
    recordAfter: options.recordAfter,
    rescue: { dirName: options.rescueDirName, state: 'pending' }
  }
}

export function withNephdevdRollbackPhase(
  { stopRequest: _stopRequest, ...transaction }: NephdevdRollbackTransaction,
  phase: 'incumbent-stopped' | 'rollback-state-restored' | 'target-ready',
  now: Date
): NephdevdRollbackTransaction {
  return { ...transaction, phase, updatedAt: now.toISOString() }
}

export function withNephdevdRollbackRescue(
  transaction: NephdevdRollbackTransaction,
  state: 'captured' | 'empty',
  now: Date
): NephdevdRollbackTransaction {
  return {
    ...transaction,
    phase: 'rescue-captured',
    updatedAt: now.toISOString(),
    rescue: { dirName: transaction.rescue.dirName, state }
  }
}
