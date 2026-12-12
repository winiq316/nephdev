import type { NephdevdMigrationStagedCatalog } from './nephdevd-migration-manifest'
import {
  NEPHDEVD_MIGRATION_MANIFEST_VERSION,
  parseNephdevdMigrationManifest
} from './nephdevd-migration-manifest-validation'
import { isRecord } from './nephdevd-migration-manifest-fields'

export const MAX_NEPHDEVD_MIGRATION_STAGED_CATALOGS = 4

export function normalizeNephdevdMigrationStagedCatalogs(
  value: unknown
): NephdevdMigrationStagedCatalog[] {
  if (!Array.isArray(value)) {
    return []
  }
  const staged: NephdevdMigrationStagedCatalog[] = []
  const seen = new Set<string>()
  for (let index = value.length - 1; index >= 0; index--) {
    try {
      const entry = parseStagedCatalog(value[index])
      if (!seen.has(entry.manifest.migrationId)) {
        seen.add(entry.manifest.migrationId)
        staged.push(entry)
        if (staged.length === MAX_NEPHDEVD_MIGRATION_STAGED_CATALOGS) {
          break
        }
      }
    } catch {
      // Invalid staging cannot prove fencing; drop it fail-closed.
    }
  }
  // Keep the migration journal runnable in the documented Node 18 rollback slot.
  return staged.reduceRight<NephdevdMigrationStagedCatalog[]>((reversed, entry) => {
    reversed.push(entry)
    return reversed
  }, [])
}

function parseStagedCatalog(value: unknown): NephdevdMigrationStagedCatalog {
  if (!isRecord(value) || value.version !== NEPHDEVD_MIGRATION_MANIFEST_VERSION) {
    throw new Error('nephdevd_migration_staged_catalog_invalid')
  }
  const stagedAt = typeof value.stagedAt === 'string' ? value.stagedAt : ''
  if (!Number.isFinite(Date.parse(stagedAt))) {
    throw new Error('nephdevd_migration_staged_at_invalid')
  }
  return {
    version: NEPHDEVD_MIGRATION_MANIFEST_VERSION,
    manifest: parseNephdevdMigrationManifest(value.manifest),
    stagedAt
  }
}
