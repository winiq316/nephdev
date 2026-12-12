/** Subtract earlier migrations' currently retained rows/state; export only additions. Never merge overlapping old source copies over server-owned state. */
import type {
  NephdevdDeltaMovePreview,
  NephdevdDeltaMoveRow
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import type {
  NephdevdMigrationCatalogPayload,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import {
  isRetainedNephdevdMigrationSourceCutover,
  type NephdevdMigrationSourceCutover
} from '../../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'

import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import { collectNephdevdMigrationSourceCatalog } from '../../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-source-catalog'
import { listNephdevdMigrationCutoverChainForTarget } from '../../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import {
  createNephdevdMigrationManifest,
  nephdevdMigrationCatalogIds,
  type NephdevdMigrationCatalogIds
} from '../../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-migration-manifest-export'
import type { NephdevdMigrationSnapshotSource } from '../transfers/nephdevd-migration-snapshot-coordinator'
import { collectUntransferredDependentBlockers } from '../../../ssh/targets/ssh-target-nephdevd-dependents'
import type { NephdevdMigrationPreflightStore } from '../../../ssh/targets/ssh-target-nephdevd-preflight'

export type NephdevdDeltaSourceStore = NephdevdMigrationPreflightStore & NephdevdMigrationSnapshotSource

export function unfinishedNephdevdDelta(
  chain: readonly NephdevdMigrationSourceCutover[]
): NephdevdMigrationSourceCutover | null {
  const head = chain.at(-1)
  return head?.supersedesMigrationId &&
    head.phase !== 'source-retired' &&
    !isRetainedNephdevdMigrationSourceCutover(head)
    ? head
    : null
}

export function committedNephdevdMigrationChain(
  chain: readonly NephdevdMigrationSourceCutover[]
): NephdevdMigrationSourceCutover[] {
  return (unfinishedNephdevdDelta(chain) ? chain.slice(0, -1) : chain).filter(
    (cutover) => cutover.phase === 'destination-committed' || cutover.phase === 'source-retired'
  )
}

export function nephdevdDeltaSourceStore(
  store: Store,
  target: SshTarget,
  moved: readonly NephdevdMigrationSourceCutover[],
  /** Older interrupted deltas may still include server-owned groups. */
  journaled?: NephdevdMigrationManifest
): NephdevdDeltaSourceStore {
  const ids = nephdevdMigrationCatalogIds(moved.map((cutover) => cutover.manifest.payload))
  // Never move projects/groups already owned through earlier links.
  const linked = moved.flatMap((cutover) => cutover.linkedRepositoryIds ?? [])
  const linkedGroups = moved.flatMap((cutover) => cutover.linkedProjectGroupIds ?? [])
  const linkedFolders = moved.flatMap((cutover) => cutover.linkedFolderWorkspaceIds ?? [])
  // New rows reference server-owned groups; exporting retained copies could overwrite newer server edits.
  const serverGroups = new Set([...ids.projectGroupIds, ...linkedGroups])
  const exported = new Set(journaled?.payload.projectGroups.map((group) => group.id))
  return nephdevdSourceStoreWithout(
    store,
    target,
    {
      ...ids,
      repositoryIds: new Set([...ids.repositoryIds, ...linked]),
      folderWorkspaceIds: new Set([...ids.folderWorkspaceIds, ...linkedFolders]),
      projectGroupIds: serverGroups
    },
    moved.at(-1)?.destinationEnvironmentId,
    new Set([...serverGroups].filter((id) => !exported.has(id)))
  )
}

export function nephdevdSourceStoreWithout(
  store: Store,
  target: SshTarget,
  owned: NephdevdMigrationCatalogIds,
  destinationEnvironmentId: string | undefined,
  /** Groups the server's record wins for: never exported, even while a moving row sits in one. */
  serverGroupIds: ReadonlySet<string> = new Set()
): NephdevdDeltaSourceStore {
  const ownedNow = createNephdevdMigrationManifest(store, target, {
    destinationEnvironmentId,
    onlyCatalog: owned
  })
  const view = store.createNephdevdMigrationDeltaView(ownedNow)
  return {
    ...view,
    serverOwnedProjectGroupIds: serverGroupIds,
    getSshTarget: (id) => store.getSshTarget(id),
    getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id),
    readNephdevdMigrationSourceSnapshotChunk: (...args) =>
      store.readNephdevdMigrationSourceSnapshotChunk(...args)
  }
}

export type NephdevdDeltaMovePlan = NephdevdDeltaMovePreview & {
  manifest: NephdevdMigrationManifest
  moved: NephdevdMigrationSourceCutover[]
  head: NephdevdMigrationSourceCutover
  resumes: NephdevdMigrationSourceCutover | null
  source: NephdevdDeltaSourceStore
}

export function planNephdevdDeltaMove(
  userDataPath: string,
  store: Store,
  target: SshTarget,
  options: { migrationId?: string; now?: () => Date } = {}
): NephdevdDeltaMovePlan {
  const environmentId = target.nephdevdFence?.environmentId
  if (!environmentId || !target.nephdevdFence?.sourceChangedAt) {
    throw new Error('nephdevd_delta_not_changed')
  }
  const chain = listNephdevdMigrationCutoverChainForTarget(userDataPath, target.id)
  const resumes = unfinishedNephdevdDelta(chain)
  const moved = committedNephdevdMigrationChain(chain)
  const head = chain.at(resumes ? -2 : -1)
  if (
    !head ||
    !isRetainedNephdevdMigrationSourceCutover(head) ||
    moved.at(-1)?.migrationId !== head.migrationId
  ) {
    throw new Error('nephdevd_delta_no_retained_migration')
  }
  const source = nephdevdDeltaSourceStore(store, target, moved, resumes?.manifest)
  const manifest =
    resumes?.manifest ??
    createNephdevdMigrationManifest(source, target, {
      migrationId: options.migrationId,
      now: options.now,
      destinationEnvironmentId: environmentId
    })
  const current = collectNephdevdMigrationSourceCatalog(store, target)
  return {
    sshTargetId: target.id,
    environmentId,
    added: catalogRows(manifest.payload),
    notReflected: notReflected(
      current,
      moved.map((cutover) => cutover.manifest.payload)
    ),
    blockers: collectUntransferredDependentBlockers(source, manifest),
    manifest,
    moved,
    head,
    resumes,
    source
  }
}

function catalogRows(catalog: NephdevdMigrationCatalogPayload): NephdevdDeltaMoveRow[] {
  return [
    ...catalog.repositories.map((row) => ({
      kind: 'repository' as const,
      id: row.id,
      label: row.displayName
    })),
    ...catalog.folderWorkspaces.map((row) => ({
      kind: 'folder-workspace' as const,
      id: row.id,
      label: row.name
    })),
    ...catalog.projectGroups.map((row) => ({
      kind: 'project-group' as const,
      id: row.id,
      label: row.name
    }))
  ]
}

/** Rows earlier migrations moved that an older build has since changed or removed. */
function notReflected(
  current: NephdevdMigrationCatalogPayload,
  movedPayloads: readonly NephdevdMigrationCatalogPayload[]
): NephdevdDeltaMovePreview['notReflected'] {
  const latestMoved = new Map<string, { row: NephdevdDeltaMoveRow; identity: string }>()
  for (const payload of movedPayloads) {
    for (const row of catalogRows(payload)) {
      latestMoved.set(`${row.kind}:${row.id}`, { row, identity: identityOf(payload, row) })
    }
  }
  const currentByKey = new Map(
    catalogRows(current).map((row) => [`${row.kind}:${row.id}`, identityOf(current, row)])
  )
  const edited: NephdevdDeltaMoveRow[] = []
  const removed: NephdevdDeltaMoveRow[] = []
  for (const [key, moved] of latestMoved) {
    const identity = currentByKey.get(key)
    if (identity === undefined) {
      removed.push(moved.row)
    } else if (identity !== moved.identity) {
      edited.push(moved.row)
    }
  }
  return { edited, removed }
}

function identityOf(catalog: NephdevdMigrationCatalogPayload, row: NephdevdDeltaMoveRow): string {
  switch (row.kind) {
    case 'repository': {
      const repo = catalog.repositories.find((entry) => entry.id === row.id)
      return `${repo?.path}\0${repo?.displayName}`
    }
    case 'folder-workspace': {
      const folder = catalog.folderWorkspaces.find((entry) => entry.id === row.id)
      return `${folder?.folderPath}\0${folder?.name}`
    }
    case 'project-group':
      return catalog.projectGroups.find((entry) => entry.id === row.id)?.name ?? ''
  }
}
