import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { NephdevdMigrationManifest } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import {
  decodeNephdevdMigrationSnapshotChunk,
  type NephdevdMigrationSnapshotChunkRequest,
  type NephdevdMigrationSnapshotChunkResult,
  type NephdevdMigrationSnapshotUploadState,
  type NephdevdMigrationTerminalScrollbackSnapshot
} from '../../../../shared/nephdevd-migration/nephdevd-migration-scrollback'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  getTerminalScrollbackSnapshotPath,
  getTerminalScrollbackSnapshotRoot,
  type TerminalScrollbackSnapshotStorage
} from '../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  appendNephdevdMigrationStagedChunk,
  ensureNephdevdMigrationDirectory,
  inspectNephdevdMigrationFinalFile,
  linkNephdevdMigrationStagedFile,
  nephdevdMigrationFileMatches,
  nephdevdMigrationStagedFileSize,
  nephdevdMigrationStagingDirectory,
  pruneNephdevdMigrationStagingDirectories,
  removeNephdevdMigrationStagingDirectory,
  requireStagedNephdevdMigrationManifest
} from '../blob-transfer/nephdevd-migration-staged-file'

/** Only the staged manifest's snapshots may receive chunks; retried ranges must match. */
export function stageNephdevdMigrationSnapshotChunk(args: {
  stagedManifest: NephdevdMigrationManifest | null
  storage: TerminalScrollbackSnapshotStorage
  request: NephdevdMigrationSnapshotChunkRequest
}): NephdevdMigrationSnapshotChunkResult {
  const manifest = requireStagedNephdevdMigrationManifest(
    args.stagedManifest,
    args.request,
    'nephdevd_migration_snapshot_catalog_not_staged'
  )
  const descriptor = requireDescriptor(manifest, args.request.ref)
  const bytes = decodeNephdevdMigrationSnapshotChunk(args.request.bytesBase64)
  ensureNephdevdMigrationDirectory(stagingDirectory(args.storage, manifest))
  const acknowledgedOffset = appendNephdevdMigrationStagedChunk({
    channel: 'snapshot',
    path: stagedSnapshotPath(args.storage, manifest, descriptor),
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    ref: args.request.ref,
    acknowledgedOffset
  }
}

export function inspectNephdevdMigrationSnapshotUploads(
  manifest: NephdevdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): NephdevdMigrationSnapshotUploadState[] | undefined {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  if (snapshots.length === 0) {
    return undefined
  }
  return snapshots.map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectFinalSnapshot(storage, descriptor) === 'matching'
        ? descriptor.byteLength
        : nephdevdMigrationStagedFileSize(
            stagedSnapshotPath(storage, manifest, descriptor),
            descriptor.byteLength
          )
  }))
}

export function assertNephdevdMigrationSnapshotsReady(
  manifest: NephdevdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  for (const upload of inspectNephdevdMigrationSnapshotUploads(manifest, storage) ?? []) {
    const finalStatus = inspectFinalSnapshot(storage, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`nephdevd_migration_snapshot_destination_conflict:${upload.ref}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`nephdevd_migration_snapshot_incomplete:${upload.ref}`)
    }
    const path =
      finalStatus === 'matching'
        ? getTerminalScrollbackSnapshotPath(upload.ref, storage)
        : stagedSnapshotPath(storage, manifest, upload)
    if (!path || !nephdevdMigrationFileMatches(path, upload)) {
      throw new Error(`nephdevd_migration_snapshot_digest_mismatch:${upload.ref}`)
    }
  }
}

export function commitNephdevdMigrationSnapshots(
  manifest: NephdevdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  assertNephdevdMigrationSnapshotsReady(manifest, storage)
  const root = getTerminalScrollbackSnapshotRoot(storage)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (const descriptor of snapshots) {
    const finalPath = getTerminalScrollbackSnapshotPath(descriptor.ref, storage)
    if (!finalPath) {
      throw new Error('nephdevd_migration_snapshot_ref_invalid')
    }
    linkNephdevdMigrationStagedFile({
      stagedPath: stagedSnapshotPath(storage, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `nephdevd_migration_snapshot_destination_conflict:${descriptor.ref}`
    })
  }
  syncDirectoryDurablySync(root)
  removeNephdevdMigrationStagingDirectory(root, manifest)
}

export function abortNephdevdMigrationSnapshots(
  manifest: NephdevdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  removeNephdevdMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

export function pruneNephdevdMigrationSnapshotStaging(
  stagedManifests: readonly NephdevdMigrationManifest[],
  storage: TerminalScrollbackSnapshotStorage
): void {
  pruneNephdevdMigrationStagingDirectories(getTerminalScrollbackSnapshotRoot(storage), stagedManifests)
}

function requireDescriptor(
  manifest: NephdevdMigrationManifest,
  ref: string
): NephdevdMigrationTerminalScrollbackSnapshot {
  const descriptor = manifest.payload.dormantState?.terminalScrollbackSnapshots?.find(
    (entry) => entry.ref === ref
  )
  if (!descriptor) {
    throw new Error('nephdevd_migration_snapshot_unknown')
  }
  return descriptor
}

function inspectFinalSnapshot(
  storage: TerminalScrollbackSnapshotStorage,
  descriptor: NephdevdMigrationTerminalScrollbackSnapshot
): 'absent' | 'matching' | 'conflict' {
  return inspectNephdevdMigrationFinalFile(
    getTerminalScrollbackSnapshotPath(descriptor.ref, storage),
    descriptor
  )
}

function stagingDirectory(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: NephdevdMigrationManifest
): string {
  return nephdevdMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

function stagedSnapshotPath(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: NephdevdMigrationManifest,
  descriptor: NephdevdMigrationTerminalScrollbackSnapshot
): string {
  return join(stagingDirectory(storage, manifest), `${descriptor.ref}.${descriptor.sha256}.part`)
}
