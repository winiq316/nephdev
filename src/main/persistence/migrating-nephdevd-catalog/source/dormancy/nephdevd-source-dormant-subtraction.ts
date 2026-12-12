import type { NephdevdMigrationManifest } from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type { PersistedState } from '../../../../../shared/nephdev-profiles/persisted-state-types'
import { subtractNephdevdSourceWorktreeMetadata } from '../worktrees/nephdevd-source-worktree-metadata'
import { subtractNephdevdMigrationSourceAutomationState } from '../automations/nephdevd-source-automation-subtraction'
import { subtractNephdevdMigrationSourceWorkspaceSession } from '../sessions/nephdevd-source-workspace-session-subtraction'
import { subtractNephdevdMigrationClientState } from '../clients/nephdevd-source-client-subtraction'

/** Mutate a delta-view copy only. */
export function subtractNephdevdMigrationSourceDormantState(
  state: PersistedState,
  manifest: NephdevdMigrationManifest
): void {
  // Include state a downgraded build added even when the manifest had none.
  subtractNephdevdSourceWorktreeMetadata(state, manifest)
  subtractNephdevdMigrationSourceAutomationState(state, manifest)
  const dormant = manifest.payload.dormantState
  if (!dormant) {
    return
  }
  dormant.worktreeLineage.forEach((entry) => delete state.worktreeLineageById[entry.sourceKey])
  dormant.workspaceLineage.forEach(
    (entry) => delete state.workspaceLineageByChildKey[entry.sourceKey]
  )
  for (const preset of dormant.sparsePresets) {
    const remaining = (state.sparsePresetsByRepo[preset.repoId] ?? []).filter(
      (entry) => entry.id !== preset.id
    )
    if (remaining.length > 0) {
      state.sparsePresetsByRepo[preset.repoId] = remaining
    } else {
      delete state.sparsePresetsByRepo[preset.repoId]
    }
  }
  for (const entry of dormant.retiredWorktreeNames) {
    delete state.retiredWorktreeNamesByRepo?.[entry.repoId]
  }
  subtractNephdevdMigrationSourceWorkspaceSession(state, manifest)
  subtractNephdevdMigrationClientState(state, manifest)
  // Retain snapshot files: the prior durable profile and rollback evidence can still reference them.
}
