/** Unchanged state makes restoring the snapshot a no-op, so rollback is one atomic record write. Any doubt keeps record and snapshot. */
import { execNephdevdRemote } from '../install/nephdevd-remote-runtime-control'
import { nephdevdRemoteBaseDir } from '../install/nephdevd-remote-windows-node'
import {
  compareNephdevdStateSnapshotCommand,
  nephdevdSnapshotIsUnchanged
} from '../host-state/nephdevd-state-snapshot'
import { NEPHDEVD_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { errorMessage } from '../../../shared/errors/error-message'
import { withNephdevdActivationLock } from './nephdevd-activation-lock'
import { withRolledBackVersion, type NephdevdActivationRecord } from './nephdevd-activation-record'
import {
  readNephdevdActivationRecordStrict,
  writeNephdevdActivationRecord
} from './nephdevd-activation-record-store'
import { readNephdevdActivationTransaction } from './nephdevd-activation-transaction-store'
import {
  initialNephdevdActivationAdmissionCommand,
  parseInitialNephdevdActivationAdmission
} from './nephdevd-initial-activation-admission'
import { nephdevdSnapshotPath } from './nephdevd-incumbent-recovery'
import type { NephdevdSlotOptions } from './nephdevd-recovery-slot'

export type NephdevdUnchangedStateRollback =
  | { outcome: 'rolled-back'; record: NephdevdActivationRecord }
  /** `retry` marks a refusal another run or a later boot may clear by itself. */
  | { outcome: 'refused'; code: string; retry: boolean; reason: string }

export async function rollBackUnchangedNephdevdActivation(
  options: NephdevdSlotOptions,
  input: {
    /** The unusable active slot; a record that moved on is not this caller's to roll back. */
    activeVersion: string
    /** Proves the exact predecessor and names a slot dir whose runtime can run the owner probe. */
    provePredecessor: (
      record: NephdevdActivationRecord
    ) => Promise<{ runtimeDir: string } | { refusal: string }>
    now?: () => Date
  }
): Promise<NephdevdUnchangedStateRollback> {
  const refuse = (code: string, reason: string, retry = false): NephdevdUnchangedStateRollback => ({
    outcome: 'refused',
    code,
    retry,
    reason
  })
  try {
    return await withNephdevdActivationLock<NephdevdUnchangedStateRollback>(
      options,
      async () => {
        if (await readNephdevdActivationTransaction(options)) {
          return refuse(
            'nephdevd_boot_rollback_transaction_pending',
            'An interrupted activation must be reconciled first.',
            true
          )
        }
        const record = await readNephdevdActivationRecordStrict(options)
        if (record.active !== input.activeVersion) {
          return refuse(
            'nephdevd_boot_rollback_record_changed',
            'Another run changed the activation record.',
            true
          )
        }
        if (!record.snapshot) {
          return refuse(
            'nephdevd_boot_rollback_snapshot_missing',
            'The activation record names no pre-activation snapshot.'
          )
        }
        const predecessor = await input.provePredecessor(record)
        if ('refusal' in predecessor) {
          return refuse('nephdevd_boot_rollback_no_safe_predecessor', predecessor.refusal)
        }
        const owner = parseInitialNephdevdActivationAdmission(
          await execNephdevdRemote(
            options,
            initialNephdevdActivationAdmissionCommand(
              options.host,
              options.userDataDir,
              predecessor.runtimeDir,
              options.nodePath
            )
          )
        )
        if (owner.decision !== 'proceed') {
          return refuse(owner.code, owner.reason, true)
        }
        const snapshotDir = nephdevdSnapshotPath(options, record.snapshot.dirName)
        const comparison = await execNephdevdRemote(
          options,
          compareNephdevdStateSnapshotCommand(
            options.host,
            options.userDataDir,
            snapshotDir,
            nephdevdRemoteBaseDir(options.host, options.remoteHome)
          )
        ).catch(() => '')
        if (!nephdevdSnapshotIsUnchanged(comparison)) {
          return refuse(
            NEPHDEVD_RECOVERY_CHANGED_STATE_CODE,
            `Profile state changed since the snapshot at ${snapshotDir} (or the comparison ` +
              'could not be made), so the previous build was not started against it. The ' +
              'snapshot is retained.'
          )
        }
        const rolledBack = withRolledBackVersion(record, (input.now ?? (() => new Date()))())
        await writeNephdevdActivationRecord(options, rolledBack)
        return { outcome: 'rolled-back', record: rolledBack }
      },
      () =>
        refuse('nephdevd_boot_rollback_fence_held', 'Another run holds the activation fence.', true)
    )
  } catch (error) {
    return refuse(
      'nephdevd_boot_rollback_unverifiable',
      `The rollback preconditions could not be verified: ${errorMessage(error)}`
    )
  }
}
