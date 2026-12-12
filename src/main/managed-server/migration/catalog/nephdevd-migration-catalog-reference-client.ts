import { parseNephdevdMigrationCatalogReferenceAbortResult } from '../../../../shared/nephdevd-migration/nephdevd-migration-catalog-state'
import type {
  NephdevdMigrationCatalogReference,
  NephdevdMigrationCatalogReferenceAbortResult
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { NEPHDEVD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/nephdevd-runtime-capabilities'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  NEPHDEVD_MIGRATION_DESTINATION_UNSUPPORTED,
  sendSupportedMigrationRequest,
  type CatalogRequestOptions
} from './nephdevd-migration-request'

/** Unlike migration-unsupported, this refusal cannot prove no earlier stage exists. */
export const NEPHDEVD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED =
  'nephdevd_migration_destination_abort_by_reference_unsupported:Update NephDev on this host to cancel this move.'

/** Abort by manifest identity when the full request cannot fit the sealed frame. */
export async function abortRemoteNephdevdMigrationCatalogByReference(
  pairingCode: string,
  manifest: NephdevdMigrationCatalogReference,
  options: CatalogRequestOptions = {}
): Promise<NephdevdMigrationCatalogReferenceAbortResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('nephdevd_migration_pairing_code_invalid')
  }
  let supportsReference = false
  let response: RuntimeRpcResponse<unknown>
  try {
    response = await sendSupportedMigrationRequest(
      pairing,
      'nephdevd.migration.abortCatalogByReference',
      { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 },
      options,
      false,
      null,
      (capabilities) => {
        supportsReference = capabilities.includes(
          NEPHDEVD_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY
        )
        if (!supportsReference) {
          throw new Error(NEPHDEVD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
        }
      }
    )
  } catch (error) {
    // A missing method on a host that advertised it proves nothing about what it staged.
    if (
      supportsReference &&
      error instanceof Error &&
      error.message === NEPHDEVD_MIGRATION_DESTINATION_UNSUPPORTED
    ) {
      throw new Error(NEPHDEVD_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
    }
    throw error
  }
  if (!response.ok) {
    throw new Error(`nephdevd_migration_abort_failed:${response.error.message}`)
  }
  return parseNephdevdMigrationCatalogReferenceAbortResult(response.result, manifest)
}
