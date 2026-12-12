/** Read-only export preflight: catalog rows and representable dormant state can migrate; ownership, live leases and untransferred dependencies block. */
import { isLiveSshPtyLease } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../persistence/loading-store/store'
import type {
  NephdevdMigrationBlocker,
  NephdevdMigrationPreflight
} from '../../../shared/nephdevd-migration/nephdevd-migration-preflight'
import {
  createNephdevdMigrationManifest,
  type NephdevdMigrationExportStore
} from '../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-migration-manifest-export'
import {
  collectTargetCatalogBlockers,
  resolveNephdevdPreflightTarget
} from './ssh-target-nephdevd-claims'
import { collectUntransferredDependentBlockers } from './ssh-target-nephdevd-dependents'
import {
  preservesNephdevdMigrationBridgedPanes,
  type NephdevdMigrationPaneLeasePredicate
} from '../migration-source/nephdevd-migration-bridged-panes'

export type NephdevdMigrationPreflightStore = NephdevdMigrationExportStore &
  Pick<
    Store,
    'getSshTarget' | 'getSshRemotePtyLeases' | 'inspectNephdevdMigrationUntransferredDependencies'
  >

/** `owner` passes the environment's own fence only when its migration journal is on disk. */
export function preflightNephdevdMigrationExport(
  store: NephdevdMigrationPreflightStore,
  targetId: string,
  owner?: { environmentId: string; recorded: boolean },
  /** COMPAT(legacy-relay-bridge): leases a bridged proof left running for the bridge. */
  bridgedPtyIds: readonly string[] = []
): NephdevdMigrationPreflight {
  const resolved = resolveNephdevdPreflightTarget(store, targetId, owner)
  if ('result' in resolved) {
    return resolved.result
  }
  const { target } = resolved
  const blockers: NephdevdMigrationBlocker[] = [...collectTargetCatalogBlockers(store, target)]
  const terminalLeases = store
    .getSshRemotePtyLeases(targetId)
    .filter((lease) => isLiveSshPtyLease(lease) && !bridgedPtyIds.includes(lease.ptyId))
    .map(({ ptyId, worktreeId, tabId, leafId, state, updatedAt }) => ({
      ptyId,
      worktreeId,
      tabId,
      leafId,
      state,
      updatedAt
    }))
  if (terminalLeases.length > 0) {
    // A relay PTY cannot move to nephdevd; its work must finish first.
    blockers.push({
      code: 'nephdevd_migration_direct_ssh_terminal_leases',
      category: 'live-or-unverifiable',
      terminalLeases
    })
  }
  blockers.push(
    ...collectUntransferredDependentBlockers(store, createNephdevdMigrationManifest(store, target))
  )
  return {
    targetId,
    targetLabel: target.label,
    claimable: !blockers.some(isBlockingNephdevdMigrationBlocker),
    blockers
  }
}

/** Confirmed Move anyway can leave saved state, but desktop drafts that cannot be left still block. */
export function leaveBehindClearsNephdevdMigrationBlockers(
  store: NephdevdMigrationPreflightStore & Pick<Store, 'createNephdevdMigrationLeaveBehindView'>,
  targetId: string,
  bridgedPtyIds: readonly string[] = [],
  isBridgedPaneLease?: NephdevdMigrationPaneLeasePredicate
): boolean {
  const view = store.createNephdevdMigrationLeaveBehindView(targetId)
  const preflight = preflightNephdevdMigrationExport(
    {
      ...view,
      getSshTarget: (id) => store.getSshTarget(id),
      getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id)
    },
    targetId,
    undefined,
    bridgedPtyIds
  )
  const target = store.getSshTarget(targetId)
  return (
    preflight.claimable &&
    target !== undefined &&
    preservesNephdevdMigrationBridgedPanes(
      createNephdevdMigrationManifest(view, target).payload,
      store.getSshRemotePtyLeases(targetId),
      bridgedPtyIds,
      isBridgedPaneLease
    )
  )
}

/** Only saved state blocks: a confirmed "Move anyway" may leave it on this desktop. */
export function onlyLeavableNephdevdMigrationBlockers(
  blockers: readonly NephdevdMigrationBlocker[]
): boolean {
  const blocking = blockers.filter(isBlockingNephdevdMigrationBlocker)
  return (
    blocking.length > 0 &&
    blocking.every((blocker) => blocker.code === 'nephdevd_migration_dependent_state')
  )
}

export function isBlockingNephdevdMigrationBlocker(blocker: NephdevdMigrationBlocker): boolean {
  return (
    blocker.category !== 'drainable-static-state' &&
    blocker.code !== 'nephdevd_migration_saved_port_forwards'
  )
}
