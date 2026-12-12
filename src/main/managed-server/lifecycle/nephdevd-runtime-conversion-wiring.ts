import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { disconnectRegisteredSshTarget } from '../../ipc/ssh/ssh-session-teardown'
import type { NephdevdMigrationDestinationCatalog } from '../migration/cutover/nephdevd-migration-cutover-coordinator'
import {
  abortRemoteNephdevdMigrationCatalog,
  commitRemoteNephdevdMigrationCatalog,
  readRemoteNephdevdMigrationCatalogState,
  stageRemoteNephdevdMigrationCatalog
} from '../migration/catalog/nephdevd-migration-catalog-client'
import {
  listRemoteNephdevdRepositories,
  type NephdevdServerRepository
} from '../migration/linking/nephdevd-server-repositories'
import {
  stageRemoteNephdevdMigrationBlobChunk,
  stageRemoteNephdevdMigrationSnapshotChunk
} from '../migration/transfers/nephdevd-migration-chunk-client'
import { readRemoteNephdevdMigrationCapabilities } from '../migration/catalog/nephdevd-migration-capabilities-client'
import { abortRemoteNephdevdMigrationCatalogByReference } from '../migration/catalog/nephdevd-migration-catalog-reference-client'
import {
  enableRemoteNephdevdAutomation,
  type EnableServerAutomation
} from '../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-moved-automations'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'
import type { NephdevdManagedConversionArgs } from './nephdevd-runtime-conversion'

import {
  listRemoteNephdevdFolderCatalog,
  type NephdevdServerFolderCatalog
} from '../migration/linking/nephdevd-server-folder-workspaces'

export function nephdevdMigrationDestinationFor(
  environment: KnownRuntimeEnvironment
): NephdevdMigrationDestinationCatalog {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return {
    readState: (manifest) => readRemoteNephdevdMigrationCatalogState(pairingCode, manifest, options),
    stage: (manifest) => stageRemoteNephdevdMigrationCatalog(pairingCode, manifest, options),
    commit: (manifest) => commitRemoteNephdevdMigrationCatalog(pairingCode, manifest, options),
    abort: (manifest) => abortRemoteNephdevdMigrationCatalog(pairingCode, manifest, options),
    abortByReference: (manifest) =>
      abortRemoteNephdevdMigrationCatalogByReference(pairingCode, manifest, options),
    stageChunk: (request) => stageRemoteNephdevdMigrationSnapshotChunk(pairingCode, request, options),
    readCapabilities: () => readRemoteNephdevdMigrationCapabilities(pairingCode, options),
    stageBlobChunk: (request) => stageRemoteNephdevdMigrationBlobChunk(pairingCode, request, options)
  }
}

export function nephdevdServerRepositoriesFor(
  environment: KnownRuntimeEnvironment
): Promise<NephdevdServerRepository[]> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteNephdevdRepositories(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function nephdevdServerFolderCatalogFor(
  environment: KnownRuntimeEnvironment
): Promise<NephdevdServerFolderCatalog> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteNephdevdFolderCatalog(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function nephdevdServerAutomationEnablerFor(
  environment: KnownRuntimeEnvironment
): EnableServerAutomation {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return (automation) => enableRemoteNephdevdAutomation(pairingCode, automation, options)
}

export function conversionCollaborators(): Pick<
  NephdevdManagedConversionArgs,
  | 'destinationFor'
  | 'serverRepositoriesFor'
  | 'serverFolderCatalogFor'
  | 'serverAutomationEnablerFor'
  | 'censusHost'
  | 'isBridgedPaneLease'
  | 'releaseDirectSession'
> {
  return {
    destinationFor: nephdevdMigrationDestinationFor,
    serverRepositoriesFor: nephdevdServerRepositoriesFor,
    serverFolderCatalogFor: nephdevdServerFolderCatalogFor,
    serverAutomationEnablerFor: nephdevdServerAutomationEnablerFor,
    censusHost: (target) => censusHostRelayTerminalsFor(target)(),
    isBridgedPaneLease: isBridgeableLease,
    releaseDirectSession: disconnectRegisteredSshTarget
  }
}
