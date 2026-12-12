import type { FolderWorkspace } from '../folder-workspaces/folder-workspace-types'
import type { Automation } from '../automations/automation-definition'
import type { AutomationRun } from '../automations/history/automation-run'
import type { NephdevdMigrationManifestVersion } from './nephdevd-migration-manifest-validation'
import type { ProjectGroup } from '../project/groups/project-group-types'
import type { Repo } from '../repository/repo-types'
import type { SparsePreset } from '../worktree/create-types'
import type { WorkspaceLineage, WorktreeLineage } from '../worktree/lineage-types'
import type { WorktreeMeta } from '../worktree/meta-types'
import type { RetiredNameRegistry } from '../worktree/naming/retired-name-registry'
import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'
import type { NephdevdMigrationClientStatePayload } from './nephdevd-migration-client-state'
import type {
  NephdevdMigrationSnapshotUploadState,
  NephdevdMigrationTerminalScrollbackSnapshot
} from './nephdevd-migration-scrollback'
import type { NephdevdMigrationBlobUploadState } from './nephdevd-migration-blob-transfer'

import { isRecord } from './nephdevd-migration-manifest-fields'

/** The relay-era SSH source: on the wire it never carries `kind` (see nephdevd-migration-source-kind). */
export type NephdevdMigrationSshManifestSource = {
  sshTargetId: string
  sshTargetGeneration: number | null
  targetLabel: string
}

/** Explicit desktop WSL project scope prevents destination path inference; generation orders delta moves. */
export type NephdevdMigrationLocalWslManifestSource = {
  kind: 'local-wsl'
  distro: string
  /** The distro's registry id, when known: a re-registered distro of the same name is another one. */
  distroGuid?: string
  scopeRepoIds: string[]
  scopeFolderWorkspaceIds: string[]
  generation: number
}

export type NephdevdMigrationManifestSource =
  | NephdevdMigrationSshManifestSource
  | NephdevdMigrationLocalWslManifestSource

export type NephdevdMigrationCatalogPayload = {
  repositories: Repo[]
  projectGroups: ProjectGroup[]
  folderWorkspaces: FolderWorkspace[]
  dormantState?: NephdevdMigrationDormantStatePayload
}

export type NephdevdMigrationDormantWorktreeMeta = {
  sourceKey: string
  worktreeId: string
  meta: WorktreeMeta
}

export type NephdevdMigrationDormantWorktreeLineage = {
  sourceKey: string
  worktreeId: string
  lineage: WorktreeLineage
}

export type NephdevdMigrationDormantWorkspaceLineage = {
  sourceKey: string
  childWorkspaceKey: string
  lineage: WorkspaceLineage
}

export type NephdevdMigrationDormantRetiredNames = {
  repoId: string
  registry: RetiredNameRegistry
}

export type NephdevdMigrationDormantRetirementNamespace = {
  sourceNamespaceKeys: string[]
  namespaceKey: string
  registry: RetiredNameRegistry
}

export type NephdevdMigrationAutomationRunHistoryRef = {
  sha256: string
  byteLength: number
}

export type NephdevdMigrationDormantStatePayload = {
  version: 1
  worktreeMeta: NephdevdMigrationDormantWorktreeMeta[]
  worktreeLineage: NephdevdMigrationDormantWorktreeLineage[]
  workspaceLineage: NephdevdMigrationDormantWorkspaceLineage[]
  sparsePresets: SparsePreset[]
  retiredWorktreeNames: NephdevdMigrationDormantRetiredNames[]
  retiredWorktreeNamespaces: NephdevdMigrationDormantRetirementNamespace[]
  workspaceSession?: WorkspaceSessionState
  terminalScrollbackSnapshots?: NephdevdMigrationTerminalScrollbackSnapshot[]
  automations?: Automation[]
  /** Inline runs, as older desktops send them; never alongside `automationRunHistory`. */
  automationRuns?: AutomationRun[]
  /** Digest of the runs sent as an `automation-run-history` blob, so history never bounds the manifest. */
  automationRunHistory?: NephdevdMigrationAutomationRunHistoryRef
  /** Client-owned durable intent projected to the destination authority. */
  clientState?: NephdevdMigrationClientStatePayload
}

export type NephdevdMigrationManifest = {
  version: NephdevdMigrationManifestVersion
  migrationId: string
  createdAt: string
  source: NephdevdMigrationManifestSource
  payload: NephdevdMigrationCatalogPayload
  /** Destination runtime identity used to re-key desktop routing after commit. */
  destinationEnvironmentId?: string
  manifestSha256: string
}

export type NephdevdMigrationImportReceipt = {
  version: NephdevdMigrationManifestVersion
  migrationId: string
  manifestSha256: string
  source: NephdevdMigrationManifestSource
  importedAt: string
  repositoryIds: string[]
  projectGroupIds: string[]
  folderWorkspaceIds: string[]
}

export type NephdevdMigrationStagedCatalog = {
  version: NephdevdMigrationManifestVersion
  manifest: NephdevdMigrationManifest
  stagedAt: string
}

export type NephdevdMigrationCatalogState =
  | {
      state: 'absent'
      migrationId: string
      manifestSha256: string
    }
  | {
      state: 'staged'
      migrationId: string
      manifestSha256: string
      stagedAt: string
      snapshotUploads?: NephdevdMigrationSnapshotUploadState[]
      /** Blobs staged so far; absent from hosts without the blob channel. */
      blobUploads?: NephdevdMigrationBlobUploadState[]
    }
  | {
      state: 'committed'
      migrationId: string
      manifestSha256: string
      receipt: NephdevdMigrationImportReceipt
    }

export type NephdevdMigrationCatalogAbortResult = NephdevdMigrationCatalogState & {
  aborted: boolean
  durableAbsent?: true
}

export type NephdevdMigrationCatalogReference = Pick<
  NephdevdMigrationManifest,
  'migrationId' | 'manifestSha256'
>

/** An abort by reference: no receipt, since an evicted one is rebuilt only from the manifest. */
export type NephdevdMigrationCatalogReferenceAbortResult = NephdevdMigrationCatalogReference & {
  state: 'absent' | 'committed'
  aborted: boolean
  durableAbsent?: true
  /** The receipt was flushed before this answer; older hosts never send it. */
  durableCommitted?: true
}

export function nephdevdMigrationManifestHashInput(
  manifest: Omit<NephdevdMigrationManifest, 'manifestSha256'>
): string {
  return serializeNephdevdMigrationValue(manifest)
}

export function serializeNephdevdMigrationValue(value: unknown): string {
  return JSON.stringify(canonicalizeJsonValue(value))
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue)
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonicalizeJsonValue(entry)])
  )
}
