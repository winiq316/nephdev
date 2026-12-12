import { MAX_NEPHDEVD_MIGRATION_STAGED_CATALOGS } from '../../../shared/nephdevd-migration/nephdevd-migration-staged-catalog-validation'
import { NEPHDEVD_CATALOG_COMMIT_DOMAINS } from './catalog-commit/nephdevd-catalog-commit-domains'
import { NEPHDEVD_MIGRATION_MANIFEST_VERSION } from '../../../shared/nephdevd-migration/nephdevd-migration-manifest-validation'
import type {
  NephdevdMigrationCatalogAbortResult,
  NephdevdMigrationCatalogReference,
  NephdevdMigrationCatalogReferenceAbortResult,
  NephdevdMigrationCatalogState,
  NephdevdMigrationImportReceipt,
  NephdevdMigrationManifest
} from '../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type {
  NephdevdMigrationSnapshotChunkRequest,
  NephdevdMigrationSnapshotChunkResult
} from '../../../shared/nephdevd-migration/nephdevd-migration-scrollback'
import type {
  NephdevdMigrationBlobChunkRequest,
  NephdevdMigrationBlobChunkResult,
  NephdevdMigrationBlobDescriptor
} from '../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import type { RepoLifecycleOperations } from '../loading-store/project-catalog/repo-lifecycle-operations'
import type { StoreRuntimeState } from '../loading-store/store-runtime-state'

import { scheduleSave } from '../loading-store/profile-writing/write-scheduling'
import type { WriteSchedulingOperations } from '../loading-store/profile-writing/write-scheduling'
import {
  applyPreparedNephdevdMigrationCatalog,
  assertNephdevdMigrationReceiptMatchesManifest,
  assertSameNephdevdMigrationManifest,
  prepareNephdevdMigrationCatalog,
  type PreparedNephdevdMigrationCatalog
} from './catalog-commit/nephdevd-catalog-records'
import {
  expireNephdevdMigrationStages,
  findNephdevdMigrationImportReceipt,
  isLiveNephdevdMigrationStage,
  recordNephdevdMigrationCommitWriteGeneration,
  recordNephdevdMigrationImportReceipt,
  type NephdevdMigrationCommitGenerationRuntime
} from './catalog-commit/nephdevd-catalog-receipt-ledger'
import {
  abortNephdevdMigrationSnapshots,
  assertNephdevdMigrationSnapshotsReady,
  commitNephdevdMigrationSnapshots,
  inspectNephdevdMigrationSnapshotUploads,
  pruneNephdevdMigrationSnapshotStaging,
  stageNephdevdMigrationSnapshotChunk
} from './terminal-history/nephdevd-scrollback-snapshot-transfer'
import {
  abortNephdevdMigrationBlobs,
  assertNephdevdMigrationBlobSetMatches,
  assertNephdevdMigrationBlobsReady,
  commitNephdevdMigrationBlobs,
  inspectNephdevdMigrationBlobUploads,
  pruneNephdevdMigrationBlobStaging,
  stageNephdevdMigrationBlobChunk
} from './blob-transfer/nephdevd-migration-blob-staging'
import { withStagedAutomationRunHistory } from './catalog-commit/nephdevd-staged-automation-run-history'
import { assertNephdevdMigrationBlobContentsValid } from './blob-transfer/nephdevd-migration-blob-installers'
import {
  abortNephdevdMigrationCatalogByReference,
  committedMigrations,
  stagedManifests
} from './catalog-commit/nephdevd-catalog-reference-abort'

type NephdevdCatalogImportRuntime = NephdevdMigrationCommitGenerationRuntime &
  Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage' | 'nephdevdMigrationBlobRoot'>

const nephdevdCatalogImportContext = Symbol('NephdevdCatalogImportPersistence')
type NephdevdCatalogImportContext = {
  runtime: NephdevdCatalogImportRuntime
  repos: RepoLifecycleOperations
  scheduling: WriteSchedulingOperations
}

// Manifests arrive parsed; the RPC boundary verified the digest over the bytes as sent.

export class NephdevdCatalogImportPersistence {
  readonly [nephdevdCatalogImportContext]: NephdevdCatalogImportContext

  constructor(
    runtime: NephdevdCatalogImportRuntime,
    repos: RepoLifecycleOperations,
    scheduling: WriteSchedulingOperations
  ) {
    this[nephdevdCatalogImportContext] = { runtime, repos, scheduling }
  }

  stageNephdevdMigrationCatalog(
    manifest: NephdevdMigrationManifest,
    options: { now?: () => Date } = {}
  ): NephdevdMigrationCatalogState {
    const context = this[nephdevdCatalogImportContext]
    const now = options.now ?? (() => new Date())
    if (expireNephdevdMigrationStages(context.runtime.state, now().getTime())) {
      scheduleSave(context.scheduling, ['nephdevdMigrationStagedCatalogs'])
    }
    pruneNephdevdMigrationSnapshotStaging(
      stagedManifests(context.runtime.state),
      context.runtime.terminalScrollbackSnapshotStorage
    )
    pruneNephdevdMigrationBlobStaging(
      stagedManifests(context.runtime.state),
      committedMigrations(context.runtime.state),
      context.runtime.nephdevdMigrationBlobRoot
    )
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    prepareNephdevdMigrationCatalog(manifest, context.runtime.state)
    if (current.state === 'staged') {
      return current
    }
    const staged = context.runtime.state.nephdevdMigrationStagedCatalogs ?? []
    if (staged.length >= MAX_NEPHDEVD_MIGRATION_STAGED_CATALOGS) {
      throw new Error('nephdevd_migration_staging_capacity_exceeded')
    }
    const stagedAt = now().toISOString()
    context.runtime.state.nephdevdMigrationStagedCatalogs = [
      ...staged,
      {
        version: NEPHDEVD_MIGRATION_MANIFEST_VERSION,
        manifest: structuredClone(manifest),
        stagedAt
      }
    ]
    scheduleSave(context.scheduling, ['nephdevdMigrationStagedCatalogs'])
    return stagedCatalogState(manifest, stagedAt, context.runtime)
  }

  stageNephdevdMigrationSnapshotChunk(
    request: NephdevdMigrationSnapshotChunkRequest
  ): NephdevdMigrationSnapshotChunkResult {
    const context = this[nephdevdCatalogImportContext]
    return stageNephdevdMigrationSnapshotChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      storage: context.runtime.terminalScrollbackSnapshotStorage,
      request
    })
  }

  stageNephdevdMigrationBlobChunk(
    request: NephdevdMigrationBlobChunkRequest
  ): NephdevdMigrationBlobChunkResult {
    const context = this[nephdevdCatalogImportContext]
    return stageNephdevdMigrationBlobChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      root: context.runtime.nephdevdMigrationBlobRoot,
      request
    })
  }

  /** Omitted expectedBlobs preserves older senders' commit behavior. */
  commitStagedNephdevdMigrationCatalog(
    manifest: NephdevdMigrationManifest,
    options: { now?: () => Date; expectedBlobs?: readonly NephdevdMigrationBlobDescriptor[] } = {}
  ): NephdevdMigrationCatalogState {
    const context = this[nephdevdCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    if (current.state !== 'staged') {
      throw new Error('nephdevd_migration_catalog_not_staged')
    }
    const blobRoot = context.runtime.nephdevdMigrationBlobRoot
    assertNephdevdMigrationSnapshotsReady(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    if (options.expectedBlobs) {
      assertNephdevdMigrationBlobSetMatches(manifest, blobRoot, options.expectedBlobs)
    }
    assertNephdevdMigrationBlobsReady(manifest, blobRoot)
    assertNephdevdMigrationBlobContentsValid(manifest, blobRoot)
    const prepared = prepareNephdevdMigrationCatalog(
      withStagedAutomationRunHistory(manifest, blobRoot),
      context.runtime.state
    )
    commitNephdevdMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    commitNephdevdMigrationBlobs(manifest, blobRoot)
    const receipt = commitPreparedCatalog(context, manifest, prepared, options.now)
    const generationBefore = context.runtime.writeGeneration
    scheduleSave(context.scheduling, NEPHDEVD_CATALOG_COMMIT_DOMAINS)
    recordNephdevdMigrationCommitWriteGeneration(context.runtime, manifest, generationBefore)
    return committedCatalogState(receipt)
  }

  abortStagedNephdevdMigrationCatalog(
    manifest: NephdevdMigrationManifest
  ): NephdevdMigrationCatalogAbortResult {
    const context = this[nephdevdCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed' || current.state === 'absent') {
      return { ...current, aborted: false }
    }
    // Staged rows are dormant and unreferenced outside this stage.
    context.runtime.state.nephdevdMigrationStagedCatalogs = (
      context.runtime.state.nephdevdMigrationStagedCatalogs ?? []
    ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
    abortNephdevdMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    abortNephdevdMigrationBlobs(manifest, context.runtime.nephdevdMigrationBlobRoot)
    scheduleSave(context.scheduling, ['nephdevdMigrationStagedCatalogs'])
    return { ...absentCatalogState(manifest), aborted: true }
  }

  /** Use the stored manifest when the source cannot send one. */
  abortStagedNephdevdMigrationCatalogByReference(
    reference: NephdevdMigrationCatalogReference
  ): NephdevdMigrationCatalogReferenceAbortResult {
    return abortNephdevdMigrationCatalogByReference(
      this[nephdevdCatalogImportContext].runtime.state,
      reference,
      (manifest) => this.abortStagedNephdevdMigrationCatalog(manifest)
    )
  }

  getNephdevdMigrationCatalogState(manifest: NephdevdMigrationManifest): NephdevdMigrationCatalogState {
    const context = this[nephdevdCatalogImportContext]
    return migrationCatalogState(context.runtime, manifest)
  }

  hasStagedNephdevdMigrationCatalog(now: number = Date.now()): boolean {
    return (this[nephdevdCatalogImportContext].runtime.state.nephdevdMigrationStagedCatalogs ?? []).some(
      (entry) => isLiveNephdevdMigrationStage(entry.stagedAt, now)
    )
  }
}

function commitPreparedCatalog(
  context: NephdevdCatalogImportContext,
  manifest: NephdevdMigrationManifest,
  prepared: PreparedNephdevdMigrationCatalog,
  now?: () => Date
): NephdevdMigrationImportReceipt {
  applyPreparedNephdevdMigrationCatalog(prepared, context.runtime.state, context.repos)
  const receipt: NephdevdMigrationImportReceipt = {
    version: NEPHDEVD_MIGRATION_MANIFEST_VERSION,
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    source: structuredClone(manifest.source),
    importedAt: (now ?? (() => new Date()))().toISOString(),
    repositoryIds: prepared.repositories.map((repo) => repo.id),
    projectGroupIds: prepared.projectGroups.map((group) => group.id),
    folderWorkspaceIds: prepared.folderWorkspaces.map((workspace) => workspace.id)
  }
  context.runtime.state.nephdevdMigrationStagedCatalogs = (
    context.runtime.state.nephdevdMigrationStagedCatalogs ?? []
  ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
  recordNephdevdMigrationImportReceipt(context.runtime.state, receipt)
  return receipt
}

function migrationCatalogState(
  runtime: NephdevdCatalogImportRuntime,
  manifest: NephdevdMigrationManifest
): NephdevdMigrationCatalogState {
  const { state } = runtime
  const receipt = findNephdevdMigrationImportReceipt(state, manifest)
  if (receipt) {
    assertCommittedReceipt(receipt, manifest)
    return committedCatalogState(receipt)
  }
  const staged = state.nephdevdMigrationStagedCatalogs?.find(
    (entry) => entry.manifest.migrationId === manifest.migrationId
  )
  if (!staged) {
    return absentCatalogState(manifest)
  }
  assertSameNephdevdMigrationManifest(staged.manifest, manifest)
  return stagedCatalogState(manifest, staged.stagedAt, runtime)
}

// A committed receipt stays authoritative even after live rows and snapshots change.
function assertCommittedReceipt(
  receipt: NephdevdMigrationImportReceipt,
  manifest: NephdevdMigrationManifest
): void {
  if (receipt.manifestSha256 !== manifest.manifestSha256) {
    throw new Error('nephdevd_migration_id_reused_with_different_manifest')
  }
  assertNephdevdMigrationReceiptMatchesManifest(receipt, manifest)
}

function absentCatalogState(manifest: NephdevdMigrationManifest): NephdevdMigrationCatalogState {
  return {
    state: 'absent',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256
  }
}

function stagedCatalogState(
  manifest: NephdevdMigrationManifest,
  stagedAt: string,
  runtime: NephdevdCatalogImportRuntime
): NephdevdMigrationCatalogState {
  const snapshotUploads = inspectNephdevdMigrationSnapshotUploads(
    manifest,
    runtime.terminalScrollbackSnapshotStorage
  )
  // Omit absent uploads to preserve older hosts' response shape.
  const blobUploads = inspectNephdevdMigrationBlobUploads(manifest, runtime.nephdevdMigrationBlobRoot)
  return {
    state: 'staged',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    stagedAt,
    ...(snapshotUploads ? { snapshotUploads } : {}),
    ...(blobUploads ? { blobUploads } : {})
  }
}

function committedCatalogState(receipt: NephdevdMigrationImportReceipt): NephdevdMigrationCatalogState {
  return {
    state: 'committed',
    migrationId: receipt.migrationId,
    manifestSha256: receipt.manifestSha256,
    receipt: structuredClone(receipt)
  }
}
