// Commit receipts remain authoritative indefinitely; abandoned stages expire.
import { MAX_NEPHDEVD_MIGRATION_IMPORT_RECEIPTS } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest-validation'
import type {
  NephdevdMigrationImportReceipt,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { MAX_NEPHDEVD_MIGRATION_EVICTED_RECEIPTS } from '../../../../shared/nephdevd-migration/nephdevd-migration-evicted-receipts'
import type { PersistedState } from '../../../../shared/nephdev-profiles/persisted-state-types'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  nephdevdMigrationStagingKey,
  type NephdevdMigrationRequestIdentity
} from '../blob-transfer/nephdevd-migration-staged-file'

// Allow a week for clients that went offline mid-move.
export const NEPHDEVD_MIGRATION_STAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function findNephdevdMigrationImportReceipt(
  state: PersistedState,
  manifest: NephdevdMigrationManifest
): NephdevdMigrationImportReceipt | undefined {
  const receipt = state.nephdevdMigrationImportReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  if (receipt) {
    return receipt
  }
  const evicted = state.nephdevdMigrationEvictedReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  // Rebuild the remaining receipt fields from the manifest.
  return evicted
    ? {
        version: manifest.version,
        migrationId: evicted.migrationId,
        manifestSha256: evicted.manifestSha256,
        source: structuredClone(manifest.source),
        importedAt: evicted.importedAt,
        repositoryIds: manifest.payload.repositories.map((repo) => repo.id),
        projectGroupIds: manifest.payload.projectGroups.map((group) => group.id),
        folderWorkspaceIds: manifest.payload.folderWorkspaces.map((workspace) => workspace.id)
      }
    : undefined
}

/** Compact evicted receipts without losing proof of commit. */
export function recordNephdevdMigrationImportReceipt(
  state: PersistedState,
  receipt: NephdevdMigrationImportReceipt
): void {
  const receipts = [...(state.nephdevdMigrationImportReceipts ?? []), receipt]
  const overflow = receipts.length - MAX_NEPHDEVD_MIGRATION_IMPORT_RECEIPTS
  if (overflow > 0) {
    state.nephdevdMigrationEvictedReceipts = [
      ...(state.nephdevdMigrationEvictedReceipts ?? []),
      ...receipts.slice(0, overflow).map(({ migrationId, manifestSha256, importedAt }) => ({
        migrationId,
        manifestSha256,
        importedAt
      }))
    ].slice(-MAX_NEPHDEVD_MIGRATION_EVICTED_RECEIPTS)
  }
  state.nephdevdMigrationImportReceipts = receipts.slice(-MAX_NEPHDEVD_MIGRATION_IMPORT_RECEIPTS)
}

export function isLiveNephdevdMigrationStage(stagedAt: string, now: number): boolean {
  return now - Date.parse(stagedAt) < NEPHDEVD_MIGRATION_STAGE_TTL_MS
}

export function expireNephdevdMigrationStages(state: PersistedState, now: number): boolean {
  const staged = state.nephdevdMigrationStagedCatalogs ?? []
  const live = staged.filter((entry) => isLiveNephdevdMigrationStage(entry.stagedAt, now))
  if (live.length === staged.length) {
    return false
  }
  state.nephdevdMigrationStagedCatalogs = live
  return true
}

export type NephdevdMigrationCommitGenerationRuntime = Pick<
  StoreRuntimeState,
  'writeGeneration' | 'lastDurableWriteGeneration' | 'nephdevdMigrationCommitWriteGenerations'
>

/** Call right after the commit's `scheduleSave`; `generationBefore` is read just before it. */
export function recordNephdevdMigrationCommitWriteGeneration(
  runtime: NephdevdMigrationCommitGenerationRuntime,
  migration: NephdevdMigrationRequestIdentity,
  generationBefore: number
): void {
  // Suppressed saves never advance generation; only a disk-loaded receipt can prove durability.
  runtime.nephdevdMigrationCommitWriteGenerations.set(
    nephdevdMigrationStagingKey(migration),
    runtime.writeGeneration > generationBefore ? runtime.writeGeneration : Number.POSITIVE_INFINITY
  )
}

/** Require disk durability before consuming blobs a restart might need to retry. */
export function isNephdevdMigrationCommitDurable(
  runtime: NephdevdMigrationCommitGenerationRuntime,
  migration: NephdevdMigrationRequestIdentity
): boolean {
  const key = nephdevdMigrationStagingKey(migration)
  const required = runtime.nephdevdMigrationCommitWriteGenerations.get(key)
  if (required === undefined) {
    return true
  }
  if (runtime.lastDurableWriteGeneration < required) {
    return false
  }
  runtime.nephdevdMigrationCommitWriteGenerations.delete(key)
  return true
}
