/** Registered destinations must abort/prove empty, then unregister before fence release so later starts cannot reclaim the host. Never-registered destinations held nothing. */
import { removeManagedNephdevdEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-nephdevd-store'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { closeNephdevdManagedTunnel } from '../../lifecycle/nephdevd-managed-tunnel'
import {
  abortNephdevdMigrationCutover,
  type NephdevdMigrationAbortResult,
  type NephdevdMigrationCutoverContext,
  type NephdevdMigrationDestinationCatalog
} from './nephdevd-migration-cutover-coordinator'
import { findNephdevdMigrationSourceCutoverForTarget } from '../../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import {
  releaseNephdevdMigrationFence,
  releaseUndeployedMigrationFence
} from '../../../ssh/migration-source/nephdevd-migration-source-fence'

export async function abandonNephdevdConversion(args: {
  userDataPath: string
  store: NephdevdMigrationCutoverContext['store']
  claims: NephdevdMigrationCutoverContext['claims']
  targetId: string
  destinationFor: (environment: KnownRuntimeEnvironment) => NephdevdMigrationDestinationCatalog
}): Promise<NephdevdMigrationAbortResult | 'none'> {
  const cutover = findNephdevdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Committed delta chains resolve only through the delta flow.
  if (!cutover || cutover.supersedesMigrationId) {
    return 'none'
  }
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  const environment = (await listEnvironments(args.userDataPath)).find(
    (entry) => entry.id === cutover.destinationEnvironmentId
  )
  if (!environment) {
    await releaseUndeployedMigrationFence({ ...args, isDestinationRegistered: isRegistered })
    return 'none'
  }
  const context = { ...args, destination: args.destinationFor(environment) }
  return abortNephdevdMigrationCutover(context, cutover.migrationId, async (aborted) => {
    await closeNephdevdManagedTunnel(environment.id).catch(() => undefined)
    await removeManagedNephdevdEnvironment(args.userDataPath, environment.id)
    await releaseNephdevdMigrationFence(context, aborted)
  })
}
