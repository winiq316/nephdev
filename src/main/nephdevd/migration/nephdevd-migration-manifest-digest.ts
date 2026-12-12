import { createHash } from 'node:crypto'
import {
  nephdevdMigrationManifestHashInput,
  serializeNephdevdMigrationValue,
  type NephdevdMigrationManifest
} from '../../../shared/nephdevd-migration/nephdevd-migration-manifest'

export function computeNephdevdMigrationManifestSha256(
  manifest: Omit<NephdevdMigrationManifest, 'manifestSha256'>
): string {
  return createHash('sha256').update(nephdevdMigrationManifestHashInput(manifest)).digest('hex')
}

/** Hash the received manifest: unknown fields from newer peers are part of its signature. */
export function assertNephdevdMigrationManifestDigest(manifest: unknown): void {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    throw new Error('nephdevd_migration_manifest_invalid')
  }
  const unsigned = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => key !== 'manifestSha256')
  )
  const digest = createHash('sha256').update(serializeNephdevdMigrationValue(unsigned)).digest('hex')
  if (!('manifestSha256' in manifest) || digest !== manifest.manifestSha256) {
    throw new Error('nephdevd_migration_manifest_digest_mismatch')
  }
}
