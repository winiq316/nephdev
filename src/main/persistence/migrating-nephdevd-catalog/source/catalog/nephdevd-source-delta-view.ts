// Export only additions from older builds by subtracting prior migrations from a profile copy.
import type {
  NephdevdMigrationCatalogPayload,
  NephdevdMigrationDormantStatePayload,
  NephdevdMigrationManifest,
  NephdevdMigrationManifestSource
} from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { subtractNephdevdSourceCatalogState } from './nephdevd-source-catalog-subtraction'
import {
  collectNephdevdMigrationUntransferredDependencyCensus,
  type NephdevdMigrationSourceDependencyCensus
} from '../sessions/nephdevd-source-dependency-census'
import { subtractNephdevdMigrationSourceDormantState } from '../dormancy/nephdevd-source-dormant-subtraction'
import { collectNephdevdMigrationSourceDormantState } from '../dormancy/nephdevd-source-dormant-state'
import { subtractNephdevdMigrationScopeWorkspaceSession } from '../sessions/nephdevd-source-workspace-session-subtraction'

export type NephdevdMigrationDeltaView = {
  getRepos: () => Repo[]
  getFolderWorkspaces: () => FolderWorkspace[]
  getProjectGroups: () => ProjectGroup[]
  collectNephdevdMigrationSourceDormantState: (
    source: NephdevdMigrationManifestSource,
    catalog: NephdevdMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ) => NephdevdMigrationDormantStatePayload
  inspectNephdevdMigrationUntransferredDependencies: (
    manifest: NephdevdMigrationManifest
  ) => NephdevdMigrationSourceDependencyCensus
}

/** moved includes today's edits to previously migrated rows. */
export function createNephdevdMigrationDeltaView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  moved: NephdevdMigrationManifest
): NephdevdMigrationDeltaView {
  const state = structuredClone(runtime.state)
  subtractNephdevdSourceCatalogState(state, moved)
  subtractNephdevdMigrationSourceDormantState(state, moved)
  // The server owns the moved projects' tabs now, even ones the older build left unmovable.
  subtractNephdevdMigrationScopeWorkspaceSession(state, moved)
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
