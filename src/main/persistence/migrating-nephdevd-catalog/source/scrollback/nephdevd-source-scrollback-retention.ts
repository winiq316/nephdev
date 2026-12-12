import type { NephdevdMigrationManifest } from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  readTerminalScrollbackStoredBytesSync,
  writeTerminalScrollbackSnapshotSync
} from '../../../../pty/scrollback/terminal-scrollback-snapshots'
import { deleteUnreferencedNephdevdMigrationScrollback } from './nephdevd-source-scrollback-cleanup'
import {
  findSnapshotBytes,
  matchesNephdevdMigrationSnapshotBytes
} from './nephdevd-source-scrollback-state'

type RetentionRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'retainedScrollbackRefsByMigrationId'
>

/** Persist signed snapshots until commit/abandonment so tab closes cannot break transfer retries. */
export function syncNephdevdMigrationScrollbackRetention(
  runtime: RetentionRuntime,
  pending: readonly NephdevdMigrationManifest[]
): void {
  const held = runtime.retainedScrollbackRefsByMigrationId
  const pendingIds = new Set(pending.map((manifest) => manifest.migrationId))
  const released = [...held].filter(([migrationId]) => !pendingIds.has(migrationId))
  for (const manifest of pending) {
    if (held.has(manifest.migrationId)) {
      continue
    }
    const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
    for (const descriptor of snapshots) {
      persistInlineSnapshot(runtime, descriptor)
    }
    held.set(manifest.migrationId, new Set(snapshots.map((snapshot) => snapshot.ref)))
  }
  for (const [migrationId] of released) {
    held.delete(migrationId)
  }
  deleteUnreferencedNephdevdMigrationScrollback(
    runtime,
    released.flatMap(([, refs]) => [...refs])
  )
}

function persistInlineSnapshot(
  runtime: RetentionRuntime,
  descriptor: NonNullable<
    NonNullable<NephdevdMigrationManifest['payload']['dormantState']>['terminalScrollbackSnapshots']
  >[number]
): void {
  const storage = runtime.terminalScrollbackSnapshotStorage
  // A newer inline copy (local-only park) can supersede a file under the same ref; keep what was signed.
  const stored = readTerminalScrollbackStoredBytesSync(descriptor.ref, storage)
  if (matchesNephdevdMigrationSnapshotBytes(stored, descriptor)) {
    return
  }
  const bytes = findSnapshotBytes(runtime.state, descriptor, storage)
  if (bytes) {
    writeTerminalScrollbackSnapshotSync({
      tabId: descriptor.tabId,
      leafId: descriptor.leafId,
      buffer: bytes.toString('utf8'),
      storage
    })
  }
}
