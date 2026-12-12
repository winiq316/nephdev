import { parseNephdevdMigrationSnapshotChunkResult } from '../../../../shared/nephdevd-migration/nephdevd-migration-scrollback'
import type {
  NephdevdMigrationSnapshotChunkRequest,
  NephdevdMigrationSnapshotChunkResult
} from '../../../../shared/nephdevd-migration/nephdevd-migration-scrollback'

import {
  findUnsupportedMigrationBlobKind,
  nephdevdMigrationBlobKindUnsupportedBlocker,
  parseNephdevdMigrationBlobChunkResult
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'

import type {
  NephdevdMigrationBlobChunkRequest,
  NephdevdMigrationBlobChunkResult
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'

import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { CatalogRequestOptions } from '../catalog/nephdevd-migration-request'
import { sendSupportedMigrationRequest } from '../catalog/nephdevd-migration-request'

export async function stageRemoteNephdevdMigrationSnapshotChunk(
  pairingCode: string,
  request: NephdevdMigrationSnapshotChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<NephdevdMigrationSnapshotChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('nephdevd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'nephdevd.migration.stageSnapshotChunk',
    request,
    options
  )
  if (!response.ok) {
    throw new Error(`nephdevd_migration_snapshot_failed:${response.error.message}`)
  }
  return parseNephdevdMigrationSnapshotChunkResult(response.result, request)
}

export async function stageRemoteNephdevdMigrationBlobChunk(
  pairingCode: string,
  request: NephdevdMigrationBlobChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<NephdevdMigrationBlobChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('nephdevd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'nephdevd.migration.stageBlobChunk',
    request,
    options,
    false,
    null,
    // Recheck every request so a downgraded destination cannot stage an unsupported blob kind.
    (capabilities) => {
      const unsupported = findUnsupportedMigrationBlobKind([request.blob], capabilities)
      if (unsupported) {
        throw new Error(nephdevdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`nephdevd_migration_blob_failed:${response.error.message}`)
  }
  return parseNephdevdMigrationBlobChunkResult(response.result, request)
}
