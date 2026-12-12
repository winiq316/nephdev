import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  getManagedNephdevdFenceEnvironmentId,
  managedNephdevdServerName
} from '../../../shared/remote-runtime/ssh/managed-nephdevd-ssh-owner'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { findNephdevdMigrationSourceCutoverForTarget } from '../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import { abandonNephdevdConversion } from '../../managed-server/migration/cutover/nephdevd-conversion-abandon'
import { retainNephdevdMigrationSource } from '../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-source-retention'
import { enableMovedNephdevdAutomationsForTarget } from '../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-moved-automations'
import { hasNephdevdTemplate } from '../../nephdevd/artifact-slots/nephdevd-artifact-materializer'
import { isNephdevdHostUnavailableFixableOnHost } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import { managedServerUpdateDeps } from '../../ssh/host-server/managed-server-update-deps'
import { ensureNephdevdManagedTunnel } from '../../managed-server/lifecycle/nephdevd-managed-tunnel'
import { verifyNephdevdManagedServing } from '../../managed-server/lifecycle/nephdevd-managed-serving-verify'
import { convertSshTargetToManagedNephdevd } from '../../managed-server/lifecycle/nephdevd-runtime-conversion'
import {
  nephdevdMigrationDestinationFor,
  nephdevdServerAutomationEnablerFor,
  nephdevdServerFolderCatalogFor,
  nephdevdServerRepositoriesFor
} from '../../managed-server/lifecycle/nephdevd-runtime-conversion-wiring'
import { createManagedNephdevdEnvironment } from '../../managed-server/lifecycle/nephdevd-runtime-deployment'
import type { HostServerOnConnectDeps } from '../../ssh/host-server/ssh-host-server-on-connect'
import {
  censusSshHostRelaysBeforeSession,
  relayTerminalsOnConnect
} from '../../ssh/legacy-relay/endpoints/ssh-host-relay-terminals-on-connect'
import { requireManagedNephdevdInfrastructure } from '../../managed-server/lifecycle/nephdevd-managed-runtime-context'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { setSshHostServerStatus } from '../../ssh/host-server/ssh-host-server-status'
import { trackSshHostServerEvent } from '../../ssh/host-server/ssh-host-server-telemetry'
import { knownSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'
import { knownNephdevdTunnelTransport } from '../../managed-server/lifecycle/nephdevd-tunnel-transport-memo'
import { getSshTargetRegistryStore } from '../../ssh/targets/ssh-target-registry'
import { releaseUnreachableNephdevdSetup } from '../../managed-server/migration/cutover/nephdevd-unreachable-setup-release'
import { broadcastSshState } from './ssh-renderer-broadcast'
import { connectInFlight } from './ssh-connect-attempt-registry'
import { startLegacyRelayBridge } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-registry'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'

export function hostServerOnConnectDeps(userDataPath: string): HostServerOnConnectDeps {
  const registry = getSshTargetRegistryStore()!
  const claims = registry.getNephdevdRuntimeClaims()
  const store = registry.getNephdevdMigrationSource()
  const appVersion = getAppEnvironment().getVersion()
  const isRegistered = async (environmentId: string): Promise<boolean> =>
    (await listEnvironments(userDataPath)).some((entry) => entry.id === environmentId)
  return {
    // A fence alone may be unfinished setup; only registered servers count.
    managedEnvironmentId: async (target) => {
      const environmentId = getManagedNephdevdFenceEnvironmentId(target)
      return environmentId && (await isRegistered(environmentId)) ? environmentId : null
    },
    ensureTunnel: async (environmentId) => {
      await ensureNephdevdManagedTunnel(userDataPath, environmentId)
    },
    ensureServing: (environmentId) => verifyNephdevdManagedServing(userDataPath, environmentId),
    retainCommittedSource: async (target) => {
      const head = findNephdevdMigrationSourceCutoverForTarget(userDataPath, target.id)
      if (head?.phase !== 'destination-committed') {
        return 0
      }
      await retainNephdevdMigrationSource(userDataPath, head.migrationId, store)
      // Retry what earlier connects could not reach the server to re-enable.
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === head.destinationEnvironmentId
      )
      return environment
        ? enableMovedNephdevdAutomationsForTarget(
            userDataPath,
            target.id,
            nephdevdServerAutomationEnablerFor(environment)
          )
        : 0
    },
    hasTemplate: hasNephdevdTemplate,
    recordedUnavailable: (target) =>
      target.managedServerUnavailable?.appVersion === appVersion
        ? target.managedServerUnavailable.reason
        : null,
    recordUnavailable: (target, reason) => {
      if (!isNephdevdHostUnavailableFixableOnHost(reason)) {
        registry.updateTarget(target.id, { managedServerUnavailable: { reason, appVersion } })
      }
    },
    ...managedServerUpdateDeps(userDataPath),
    isEmptyHost: (target) => {
      // An interrupted empty-host deploy passes its own claim, recorded by its provisioning intent.
      const environmentId = getManagedNephdevdFenceEnvironmentId(target)
      return claims.preflight(
        target.id,
        environmentId
          ? { environmentId, recorded: target.nephdevdProvisioning !== undefined }
          : undefined
      ).claimable
    },
    relayTerminals: (target) =>
      relayTerminalsOnConnect({
        store,
        targetId: target.id,
        censusHost: async () =>
          censusSshHostRelaysBeforeSession(
            await requireManagedNephdevdInfrastructure().connectionManager.connect(target),
            target.id
          )
      }),
    deploy: (target) =>
      createManagedNephdevdEnvironment(userDataPath, {
        name: target.nephdevdProvisioning?.name ?? managedNephdevdServerName(target),
        sshTargetId: target.id
      }),
    convert: async (target, hostProof) => {
      // COMPAT(legacy-relay-bridge): find the panes old relays still run before the tabs remount.
      if (hostProof?.bridged) {
        await startLegacyRelayBridge(target.id)
      }
      const converted = await convertSshTargetToManagedNephdevd(userDataPath, {
        sshTargetId: target.id,
        name: managedNephdevdServerName(target),
        // The connect's own census already answered; a conversion before any session reuses it.
        censusHost: (host) =>
          hostProof ? Promise.resolve(hostProof) : censusHostRelayTerminalsFor(host)(),
        isBridgedPaneLease: isBridgeableLease,
        // Releasing the direct session here would cancel the connect that requested conversion.
        destinationFor: nephdevdMigrationDestinationFor,
        serverRepositoriesFor: nephdevdServerRepositoriesFor,
        serverFolderCatalogFor: nephdevdServerFolderCatalogFor,
        serverAutomationEnablerFor: nephdevdServerAutomationEnablerFor
      })
      // A quiet retry's refusal is not the user's attempt, so it keeps their consent.
      const quiet = connectInFlight.get(target.id)?.quiet?.active === true
      if (converted.outcome === 'converted' || (converted.outcome === 'refused' && !quiet)) {
        // Move-anyway consent covers one attempt; retain it on failure so held-fence verification can resume.
        registry.updateTarget(target.id, { managedServerLeaveBehind: undefined })
      }
      return converted
    },
    abandonDeploy: async (target) => {
      const environmentId =
        getManagedNephdevdFenceEnvironmentId(target) ??
        getManagedNephdevdFenceEnvironmentId(registry.getTarget(target.id))
      if (environmentId && !(await isRegistered(environmentId))) {
        claims.release(target.id, environmentId)
        await claims.flush()
      }
    },
    hasUnfinishedConversion: (target) => {
      const head = findNephdevdMigrationSourceCutoverForTarget(userDataPath, target.id)
      return (
        head !== null &&
        !head.supersedesMigrationId &&
        (head.phase === 'source-fenced' || head.phase === 'destination-staged')
      )
    },
    abandonConversion: async (target) => {
      await abandonNephdevdConversion({
        userDataPath,
        store,
        claims,
        targetId: target.id,
        destinationFor: nephdevdMigrationDestinationFor
      })
    },
    isFencedBeforeStaging: (target) =>
      findNephdevdMigrationSourceCutoverForTarget(userDataPath, target.id)?.phase === 'source-fenced',
    releaseUnreachableSetup: (target) =>
      releaseUnreachableNephdevdSetup({ userDataPath, claims, targetId: target.id }),
    // Read at report time: a deploy or conversion learns the platform while the decision runs.
    report: (target, event) =>
      trackSshHostServerEvent(
        event,
        knownSshHostPlatform(target.id),
        knownNephdevdTunnelTransport(target.id)
      ),
    progress: (target, phase) => {
      // Cancelled decisions keep running; their progress must not revive connection status.
      const attempt = connectInFlight.get(target.id)
      if (!attempt || attempt.quiet?.active) {
        return
      }
      setSshHostServerStatus(target.id, { kind: 'setting-up', phase })
      broadcastSshState(target.id, {
        targetId: target.id,
        status: 'connecting',
        error: null,
        reconnectAttempt: 0
      })
    }
  }
}
