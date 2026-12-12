import { hasModernAutomationLaunchSetup } from '../../../../shared/automations/launch/automation-launch-setup'
import { automationCanonicalLaunchSetup } from '../../../../shared/automations/launch/automation-canonical-launch-setup'
import { AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY } from '../../../../shared/automations/automation-runtime-capabilities'
import {
  parseNephdevdMigrationCatalogAbortResult,
  parseNephdevdMigrationCatalogState
} from '../../../../shared/nephdevd-migration/nephdevd-migration-catalog-state'

import type {
  NephdevdMigrationCatalogAbortResult,
  NephdevdMigrationCatalogState,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'

import {
  findUnsupportedMigrationBlobKind,
  nephdevdMigrationBlobKindUnsupportedBlocker
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'

import type { NephdevdMigrationBlobDescriptor } from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import { nephdevdMigrationManifestBlobs } from '../../../../shared/nephdevd-migration/nephdevd-migration-automation-run-history'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { assertNephdevdMigrationRequestFits } from './nephdevd-migration-request-budget'
import { hasExtraAgentArgs } from '../../../../shared/agent-launch/startup/automation-extra-agent-args'
import { requiredNephdevdMigrationSourceCapability } from '../../../../shared/nephdevd-migration/nephdevd-migration-source-kind'
import type { CatalogRequestOptions } from './nephdevd-migration-request'
import { sendSupportedMigrationRequest } from './nephdevd-migration-request'

type NephdevdCatalogMigrationOperation = 'abort' | 'commit' | 'stage' | 'state'

const METHOD_BY_OPERATION: Record<NephdevdCatalogMigrationOperation, string> = {
  abort: 'nephdevd.migration.abortCatalog',
  commit: 'nephdevd.migration.commitCatalog',
  stage: 'nephdevd.migration.stageCatalog',
  state: 'nephdevd.migration.catalogState'
}

export function stageRemoteNephdevdMigrationCatalog(
  pairingCode: string,
  manifest: NephdevdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<NephdevdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'stage', manifest, options)
}

/** Expected blobs make the destination refuse incomplete commits. */
export async function commitRemoteNephdevdMigrationCatalog(
  pairingCode: string,
  manifest: NephdevdMigrationManifest,
  options: CatalogRequestOptions & {
    expectedBlobs?: readonly NephdevdMigrationBlobDescriptor[]
  } = {}
): Promise<NephdevdMigrationCatalogState> {
  const result = await request(pairingCode, 'commit', manifest, options, options.expectedBlobs)
  return parseNephdevdMigrationCatalogState(result, manifest)
}

export function readRemoteNephdevdMigrationCatalogState(
  pairingCode: string,
  manifest: NephdevdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<NephdevdMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'state', manifest, options)
}

export async function abortRemoteNephdevdMigrationCatalog(
  pairingCode: string,
  manifest: NephdevdMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<NephdevdMigrationCatalogAbortResult> {
  const result = await request(pairingCode, 'abort', manifest, options)
  const parsed = parseNephdevdMigrationCatalogAbortResult(result, manifest)
  // Older already-absent replies prove no durability, unlike real aborts.
  if (parsed.state === 'absent' && !parsed.aborted && parsed.durableAbsent !== true) {
    throw new Error('nephdevd_migration_abort_durability_unverifiable:destination_update_required')
  }
  return parsed
}

async function requestCatalogState(
  pairingCode: string,
  operation: Exclude<NephdevdCatalogMigrationOperation, 'abort'>,
  manifest: NephdevdMigrationManifest,
  options: CatalogRequestOptions
): Promise<NephdevdMigrationCatalogState> {
  const result = await request(pairingCode, operation, manifest, options)
  return parseNephdevdMigrationCatalogState(result, manifest)
}

async function request(
  pairingCode: string,
  operation: NephdevdCatalogMigrationOperation,
  manifest: NephdevdMigrationManifest,
  options: CatalogRequestOptions,
  expectedBlobs: readonly NephdevdMigrationBlobDescriptor[] = []
): Promise<unknown> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('nephdevd_migration_pairing_code_invalid')
  }
  // Preserve exact { manifest } wire shape for blob-free and SSH moves.
  const params = expectedBlobs.length > 0 ? { manifest, expectedBlobs } : { manifest }
  // Validation-size limits can exceed sealed-frame capacity; reject before the host closes the socket.
  assertNephdevdMigrationRequestFits(params)
  const imports = operation === 'stage' || operation === 'commit'
  const carriesExtraAgentArgs =
    imports &&
    (manifest.payload.dormantState?.automations ?? []).some((automation) =>
      hasExtraAgentArgs(automation.extraAgentArgs)
    )
  // An older host would drop the blob a manifest names and import without its rows.
  const requiredBlobs = imports
    ? [...expectedBlobs, ...nephdevdMigrationManifestBlobs(manifest)]
    : expectedBlobs
  const response = await sendSupportedMigrationRequest(
    pairing,
    METHOD_BY_OPERATION[operation],
    params,
    options,
    carriesExtraAgentArgs,
    // Recheck source capabilities on every operation; older hosts may misparse non-SSH sources.
    requiredNephdevdMigrationSourceCapability(manifest.source),
    // Hosts without blob capability would strip expectedBlobs and commit unchecked.
    (capabilities) => {
      if (
        imports &&
        (manifest.payload.dormantState?.automations ?? []).some((automation) =>
          hasModernAutomationLaunchSetup(automationCanonicalLaunchSetup(automation))
        ) &&
        !capabilities.includes(AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY)
      ) {
        throw new Error(
          'Update NephDev on the destination host to keep automation agent launch settings.'
        )
      }
      const unsupported = findUnsupportedMigrationBlobKind(requiredBlobs, capabilities)
      if (unsupported) {
        throw new Error(nephdevdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`nephdevd_migration_${operation}_failed:${response.error.message}`)
  }
  return response.result
}
