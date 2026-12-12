import type { NephdevdMigrationManifest } from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import {
  NEPHDEVD_MIGRATION_DEPENDENCY_KINDS,
  type NephdevdMigrationDependencyKind
} from '../../../../../shared/nephdevd-migration/nephdevd-migration-preflight'
import type { PersistedState } from '../../../../../shared/nephdev-profiles/persisted-state-types'
import type { TerminalScrollbackSnapshotStorage } from '../../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  inspectNephdevdMigrationSourceSessions,
  type NephdevdMigrationSourceSessionInspection
} from './nephdevd-source-session-dependencies'
import {
  collectNephdevdMigrationSourceDormantState,
  nephdevdMigrationLeavesBehind
} from '../dormancy/nephdevd-source-dormant-state'
import {
  createNephdevdMigrationSourceScope,
  nephdevdMigrationOwnerMatchesScope,
  nephdevdMigrationPartitionScope,
  type NephdevdMigrationSourceScope
} from '../catalog/nephdevd-source-scope'
import { paneBelongsToTabs } from '../../../../../shared/workspace-session/workspace-session-pane-ownership'

export type NephdevdMigrationSourceDependencyCensus = {
  totalCount: number
  counts: Record<NephdevdMigrationDependencyKind, number>
  /** Blocker names and remedies where available. */
  names?: Partial<Record<NephdevdMigrationDependencyKind, string[]>>
}

export function collectNephdevdMigrationUntransferredDependencyCensus(
  state: PersistedState,
  manifest: NephdevdMigrationManifest,
  storage?: TerminalScrollbackSnapshotStorage
): NephdevdMigrationSourceDependencyCensus {
  const scope = createNephdevdMigrationSourceScope({
    source: manifest.source,
    catalog: manifest.payload,
    repos: state.repos
  })
  const sessions = inspectNephdevdMigrationSourceSessions(state, {
    hostId: scope.hostId,
    ownerMatches: (ownerKey, partitionHostId) =>
      nephdevdMigrationOwnerMatchesScope(
        ownerKey,
        nephdevdMigrationPartitionScope(scope, partitionHostId)
      )
  })
  const dormant = collectNephdevdMigrationSourceDormantState(
    state,
    manifest.source,
    manifest.payload,
    storage,
    manifest.destinationEnvironmentId
  )
  const counts: Record<NephdevdMigrationDependencyKind, number> = {
    ...dormant.blockedCounts,
    'terminal-lease': state.sshRemotePtyLeases.filter(
      (lease) => lease.targetId === scope.targetId && lease.state !== 'terminated'
    ).length,
    // Retained recoveries can stay behind; the terminal gate still requires exit.
    'terminal-recovery': nephdevdMigrationLeavesBehind(state, scope.targetId)
      ? 0
      : countTerminalRecoveryState(state, scope, sessions)
  }
  return {
    counts,
    totalCount: NEPHDEVD_MIGRATION_DEPENDENCY_KINDS.reduce((total, kind) => total + counts[kind], 0),
    names: {
      ...(dormant.blockedSessionItems.length > 0
        ? { 'workspace-session': dormant.blockedSessionItems }
        : {}),
      ...(dormant.runningAutomationItems.length > 0
        ? { 'automation-run': dormant.runningAutomationItems }
        : {})
    }
  }
}

// The terminal gate proves recovery leases exited; hook aliases add no independent terminal ownership.
function countTerminalRecoveryState(
  state: PersistedState,
  scope: NephdevdMigrationSourceScope,
  sessions: NephdevdMigrationSourceSessionInspection
): number {
  return state.migrationUnsupportedPtyEntries.filter(
    (entry) =>
      nephdevdMigrationOwnerMatchesScope(entry.worktreeId, scope) ||
      (entry.tabId ? sessions.tabIds.has(entry.tabId) : false) ||
      sessions.ptyIds.has(entry.ptyId) ||
      (entry.paneKey ? paneBelongsToTabs(entry.paneKey, sessions.tabIds) : false)
  ).length
}
