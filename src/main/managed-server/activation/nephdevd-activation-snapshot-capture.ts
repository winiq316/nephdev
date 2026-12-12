/** Capture runs only after the incumbent's confirmed exit: a live SQLite WAL is not a backup boundary. */
import { execNephdevdStateMutationOr } from '../host-state/nephdevd-state-mutation-exec'
import { nephdevdSnapshotsRoot } from '../host-state/nephdevd-snapshot-room'
import {
  captureNephdevdStateSnapshotCommand,
  parseNephdevdSnapshotCapture
} from '../host-state/nephdevd-state-snapshot'
import { nephdevdSnapshotFailureReason } from '../host-state/nephdevd-state-snapshot-space'
import { nephdevdRemoteBaseDir } from '../install/nephdevd-remote-windows-node'
import type { NephdevdActivationRecord, NephdevdStateSnapshot } from './nephdevd-activation-record'
import type { NephdevdActivateTransaction } from './nephdevd-activation-transaction'
import { nephdevdSnapshotPath } from './nephdevd-incumbent-recovery'
import type { NephdevdSlotOptions } from './nephdevd-recovery-slot'

export type NephdevdActivationSnapshotCapture =
  | { state: 'captured' | 'empty'; snapshot: NephdevdStateSnapshot | null }
  | { state: 'failed'; reason: string | null }

export async function captureNephdevdActivationSnapshot(
  options: NephdevdSlotOptions,
  transaction: Pick<NephdevdActivateTransaction, 'snapshot' | 'candidateVersion' | 'startedAt'>,
  recordBefore: NephdevdActivationRecord
): Promise<NephdevdActivationSnapshotCapture> {
  const { dirName } = transaction.snapshot
  const output = await execNephdevdStateMutationOr(
    options,
    captureNephdevdStateSnapshotCommand(
      options.host,
      options.userDataDir,
      nephdevdSnapshotPath(options, dirName),
      nephdevdRemoteBaseDir(options.host, options.remoteHome),
      {
        snapshotsRoot: nephdevdSnapshotsRoot(options),
        keep: [dirName, ...(recordBefore.snapshot ? [recordBefore.snapshot.dirName] : [])]
      }
    ),
    'FAILED'
  )
  const state = parseNephdevdSnapshotCapture(output)
  if (state === 'failed') {
    return { state, reason: nephdevdSnapshotFailureReason(output) }
  }
  return {
    state,
    snapshot:
      state === 'captured'
        ? {
            dirName,
            takenBeforeVersion: transaction.candidateVersion,
            readableByVersion: recordBefore.active,
            takenAt: transaction.startedAt
          }
        : null
  }
}
