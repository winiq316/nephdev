import { ipcMain } from 'electron'
/** IPC for a host an older build changed after conversion: move its newer projects, or keep the server's. */
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  NephdevdDeltaMovePreview,
  NephdevdDeltaMoveResult
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { requireManagedNephdevdInfrastructure } from '../../../managed-server/lifecycle/nephdevd-managed-runtime-context'
import { ensureNephdevdManagedTunnel } from '../../../managed-server/lifecycle/nephdevd-managed-tunnel'
import {
  keepNephdevdServerVersion,
  runNephdevdDeltaMove
} from '../../../managed-server/migration/cutover/nephdevd-migration-delta-move'
import { planNephdevdDeltaMove } from '../../../managed-server/migration/cutover/nephdevd-migration-delta-plan'
import { censusHostRelayTerminalsFor } from '../../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import {
  nephdevdMigrationDestinationFor,
  nephdevdServerAutomationEnablerFor
} from '../../../managed-server/lifecycle/nephdevd-runtime-conversion-wiring'
import { enableMovedNephdevdAutomationsForTarget } from '../../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-moved-automations'
import { requiredString } from './nephdevd-runtime-lifecycle-handlers'
import { publishResolvedChangedHostStatus } from './runtime-environment-managed-tunnel'
import { runTargetLifecycle } from '../../ssh/ssh-target-lifecycle-queue'

export function registerNephdevdDeltaMoveHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:previewNephdevdDeltaMove',
    (_event, args: { sshTargetId: string }): NephdevdDeltaMovePreview => {
      const { store, target } = requireChangedHost(args)
      const plan = planNephdevdDeltaMove(getUserDataPath(), store, target)
      const { sshTargetId, environmentId, added, notReflected, blockers } = plan
      return { sshTargetId, environmentId, added, notReflected, blockers }
    }
  )
  ipc.handle(
    'runtimeEnvironments:moveNephdevdDelta',
    async (_event, args: { sshTargetId: string }): Promise<NephdevdDeltaMoveResult> => {
      const userDataPath = getUserDataPath()
      const { store, claims, target } = requireChangedHost(args)
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === target.nephdevdFence?.environmentId
      )
      if (!environment) {
        throw new Error('This host’s NephDev server is no longer registered.')
      }
      const result = await runNephdevdDeltaMove({
        userDataPath,
        store,
        claims,
        target,
        environment,
        connectDestination: async () =>
          nephdevdMigrationDestinationFor(
            await ensureNephdevdManagedTunnel(userDataPath, environment.id)
          ),
        censusHost: censusHostRelayTerminalsFor(target),
        runTargetLifecycle
      })
      if (result.outcome === 'moved') {
        // Tunnel repair may have re-paired the server; read its current credentials.
        const paired = (await listEnvironments(userDataPath)).find(
          (entry) => entry.id === environment.id
        )
        const automationsLeftDisabled = await enableMovedNephdevdAutomationsForTarget(
          userDataPath,
          target.id,
          nephdevdServerAutomationEnablerFor(paired ?? environment)
        ).catch((error: unknown) => {
          console.warn('[ssh] Could not re-enable moved automations:', error)
          return 0
        })
        publishResolvedChangedHostStatus(target, environment.id, automationsLeftDisabled)
      }
      return result
    }
  )
  ipc.handle(
    'runtimeEnvironments:keepNephdevdServerVersion',
    async (_event, args: { sshTargetId: string }): Promise<void> => {
      const { store, claims, target, environmentId } = requireChangedHost(args)
      await runTargetLifecycle(target.id, () =>
        keepNephdevdServerVersion({ userDataPath: getUserDataPath(), store, claims, target })
      )
      publishResolvedChangedHostStatus(target, environmentId)
    }
  )
}

function requireChangedHost(args: { sshTargetId: string } | undefined) {
  const sshTargetId = requiredString(args?.sshTargetId, 'SSH target')
  const { targetStore, claims } = requireManagedNephdevdInfrastructure()
  const store = targetStore.getNephdevdMigrationSource()
  const target = store.getSshTarget(sshTargetId)
  if (!target?.nephdevdFence?.sourceChangedAt) {
    throw new Error('This SSH host has no changes from an older NephDev to resolve.')
  }
  return { store, claims, target, environmentId: target.nephdevdFence.environmentId }
}
