import {
  nephdevdMigrationAutomationRunHistoryBlob,
  withNephdevdMigrationAutomationRunHistory
} from '../../../../shared/nephdevd-migration/nephdevd-migration-automation-run-history'
import type { NephdevdMigrationManifest } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { readNephdevdMigrationBlob } from '../blob-transfer/nephdevd-migration-blob-staging'

/** The manifest signs the history's digest, so its rows import with the catalog or not at all. */
export function withStagedAutomationRunHistory(
  manifest: NephdevdMigrationManifest,
  blobRoot: string
): NephdevdMigrationManifest {
  const ref = manifest.payload.dormantState?.automationRunHistory
  if (!ref) {
    return manifest
  }
  const descriptor = nephdevdMigrationAutomationRunHistoryBlob(ref)
  return withNephdevdMigrationAutomationRunHistory(
    manifest,
    readNephdevdMigrationBlob(manifest, blobRoot, descriptor).toString('utf8')
  )
}
