// Offer "Move anyway" only when a consent-free preview shows it clears the blockers.
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { collectNephdevdMigrationUntransferredDependencyCensus } from '../sessions/nephdevd-source-dependency-census'
import { collectNephdevdMigrationSourceDormantState } from '../dormancy/nephdevd-source-dormant-state'
import type { NephdevdMigrationDeltaView } from './nephdevd-source-delta-view'

export function createNephdevdMigrationLeaveBehindView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  targetId: string
): NephdevdMigrationDeltaView {
  // Read-only collectors make a shallow copy sufficient.
  const state = {
    ...runtime.state,
    sshTargets: runtime.state.sshTargets.map((target) =>
      target.id === targetId
        ? { ...target, managedServerLeaveBehind: { confirmedAt: new Date(0).toISOString() } }
        : target
    )
  }
  const storage = runtime.terminalScrollbackSnapshotStorage
  return {
    getRepos: () => state.repos,
    getFolderWorkspaces: () => state.folderWorkspaces,
    getProjectGroups: () => state.projectGroups,
    collectNephdevdMigrationSourceDormantState: (source, catalog, destinationEnvironmentId) =>
      collectNephdevdMigrationSourceDormantState(
        state,
        source,
        catalog,
        storage,
        destinationEnvironmentId
      ).payload,
    inspectNephdevdMigrationUntransferredDependencies: (manifest) =>
      collectNephdevdMigrationUntransferredDependencyCensus(state, manifest, storage)
  }
}
