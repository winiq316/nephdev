import type { NephdevdMigrationManifest } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import {
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import { describeOversizedNephdevdMigrationPayload } from './nephdevd-migration-payload-capacity'

/** The largest catalog-request params that still fit the host's sealed inbound frame. */
export const NEPHDEVD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES =
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES - REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES

/** Reject oversized manifest requests before fencing: stage/state/full abort would all exceed the sealed frame and close its socket. */
export function assertNephdevdMigrationRequestFits(params: {
  manifest: NephdevdMigrationManifest
}): void {
  if (!nephdevdMigrationRequestFits(params)) {
    throw new Error(
      describeOversizedNephdevdMigrationPayload(
        params.manifest.payload,
        NEPHDEVD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
      )
    )
  }
}

export function nephdevdMigrationRequestFits(params: { manifest: NephdevdMigrationManifest }): boolean {
  return (
    Buffer.byteLength(JSON.stringify(params), 'utf8') <= NEPHDEVD_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
  )
}
