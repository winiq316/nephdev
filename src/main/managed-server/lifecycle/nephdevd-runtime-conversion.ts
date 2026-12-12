// Resume journaled migrations after lost contact; source rows stay authoritative until proven commit.
// Retain source rows afterwards for downgrade compatibility.
import { randomUUID } from 'node:crypto'
import type { NephdevdManagedConversionResult } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import type { NephdevdMigrationSourceCutover } from '../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'
import { recordManagedNephdevdMigration } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-nephdevd-store'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  getNephdevdSshDeployment,
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import { environmentMatchesManagedNephdevdCutover } from './nephdevd-managed-migration-status'
import { requireManagedNephdevdInfrastructure } from './nephdevd-managed-runtime-context'
import { ensureNephdevdManagedTunnel } from './nephdevd-managed-tunnel'
import {
  commitNephdevdMigrationDestination,
  type NephdevdMigrationDestinationCatalog
} from '../migration/cutover/nephdevd-migration-cutover-coordinator'
import {
  findNephdevdMigrationSourceCutoverForTarget,
  removeNephdevdMigrationJournalsForDestination
} from '../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { CensusHostRelayTerminals } from '../../ssh/migration-source/nephdevd-migration-terminal-gate'
import { createManagedNephdevdEnvironment } from './nephdevd-runtime-deployment'
import { createSshRelayMigrationSource } from '../../ssh/migration-source/nephdevd-migration-ssh-relay-source'
import {
  leaveBehindClearsNephdevdMigrationBlockers,
  onlyLeavableNephdevdMigrationBlockers
} from '../../ssh/targets/ssh-target-nephdevd-preflight'
import { NEPHDEVD_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON } from '../../ssh/migration-source/nephdevd-migration-source-fence'
import type { NephdevdMigrationPaneLeasePredicate } from '../../ssh/migration-source/nephdevd-migration-bridged-panes'
import { retainNephdevdMigrationSource } from '../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-source-retention'
import {
  enableMovedNephdevdAutomations,
  type EnableServerAutomation
} from '../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-moved-automations'
import {
  linkedNephdevdMigrationCutoverPort,
  linkedNephdevdMigrationProjects,
  linkServerHeldRepositories
} from '../migration/linking/nephdevd-migration-repository-link'
import type { NephdevdServerRepository } from '../migration/linking/nephdevd-server-repositories'
import type { NephdevdServerFolderCatalog } from '../migration/linking/nephdevd-server-folder-workspaces'

export type NephdevdManagedConversionArgs = {
  sshTargetId: string
  name: string
  censusHost?: ((target: SshTarget) => ReturnType<CensusHostRelayTerminals>) | null
  isBridgedPaneLease?: NephdevdMigrationPaneLeasePredicate
  destinationFor: (environment: KnownRuntimeEnvironment) => NephdevdMigrationDestinationCatalog
  /** Link matching host paths to existing server projects. */
  serverRepositoriesFor?: (environment: KnownRuntimeEnvironment) => Promise<NephdevdServerRepository[]>
  /** Link folder workspaces already present from earlier moves. */
  serverFolderCatalogFor?: (
    environment: KnownRuntimeEnvironment
  ) => Promise<NephdevdServerFolderCatalog>
  releaseDirectSession?: (sshTargetId: string) => Promise<void>
  /** Re-enables moved automations that ran on this desktop. */
  serverAutomationEnablerFor?: (environment: KnownRuntimeEnvironment) => EnableServerAutomation
  now?: () => Date
  signal?: AbortSignal
}

export async function convertSshTargetToManagedNephdevd(
  userDataPath: string,
  args: NephdevdManagedConversionArgs
): Promise<NephdevdManagedConversionResult> {
  const fenced = await fenceOrResume(userDataPath, args)
  if ('outcome' in fenced) {
    return fenced
  }
  const deployed = await createManagedNephdevdEnvironment(userDataPath, {
    name: fenced.destinationName,
    sshTargetId: fenced.sshTargetId,
    migration: true,
    signal: args.signal
  })
  if (deployed.outcome === 'deferred') {
    return deployed // Retain fence and journal for a later resume.
  }
  const environment = (await listEnvironments(userDataPath)).find(
    (entry) => entry.id === fenced.destinationEnvironmentId
  )
  if (!environment || !environmentMatchesManagedNephdevdCutover(environment, fenced)) {
    throw new Error('nephdevd_migration_destination_environment_mismatch')
  }
  // Record before commit so crashes cannot allow rollback across migrated state.
  await recordManagedNephdevdMigration(
    userDataPath,
    environment.id,
    (args.now ?? (() => new Date()))().toISOString()
  )
  // Tunnel repair may replace pairing credentials; use its returned environment for every request.
  const marked = await ensureNephdevdManagedTunnel(userDataPath, environment.id)
  const { claims, targetStore } = requireManagedNephdevdInfrastructure()
  const store = targetStore.getNephdevdMigrationSource()
  const destination = args.destinationFor(marked)
  const serverRepositoriesFor = args.serverRepositoriesFor
  const serverFolderCatalogFor = args.serverFolderCatalogFor
  let linked: Pick<
    NephdevdMigrationSourceCutover,
    'linkedRepositoryIds' | 'linkedFolderWorkspaceIds'
  > = {}
  const committed = await runTargetLifecycle(fenced.sshTargetId, async () => {
    const journaled = requireJournaledCutover(userDataPath, fenced)
    const cutover = serverRepositoriesFor
      ? await linkServerHeldRepositories({
          userDataPath,
          store,
          claims,
          cutover: journaled,
          destination,
          serverRepositories: () => serverRepositoriesFor(marked),
          ...(serverFolderCatalogFor
            ? { serverFolderCatalog: () => serverFolderCatalogFor(marked) }
            : {}),
          now: args.now
        })
      : journaled
    linked = cutover
    return commitNephdevdMigrationDestination(
      {
        userDataPath,
        store,
        claims,
        source: linkedNephdevdMigrationCutoverPort({ userDataPath, store, claims, cutover }),
        destination,
        now: args.now
      },
      cutover.migrationId
    )
  })
  if (committed.phase !== 'destination-committed' && committed.phase !== 'source-retired') {
    throw new Error(`nephdevd_migration_commit_not_proven:${committed.phase}`)
  }
  let automationsLeftDisabled = 0
  if (committed.phase === 'destination-committed') {
    await retainNephdevdMigrationSource(userDataPath, committed.migrationId, store, args.now)
    if (args.serverAutomationEnablerFor) {
      automationsLeftDisabled = await enableMovedNephdevdAutomations(
        userDataPath,
        committed.migrationId,
        args.serverAutomationEnablerFor(marked)
      ).catch((error: unknown) => {
        console.warn('[ssh] Could not re-enable moved automations:', error)
        return 0
      })
    }
  }
  const linkedProjects = linkedNephdevdMigrationProjects(store, linked)
  return {
    outcome: 'converted',
    environment: redactRuntimeEnvironment(marked),
    migrationId: committed.migrationId,
    ...(linkedProjects.length > 0 ? { linkedProjects } : {}),
    ...(automationsLeftDisabled > 0 ? { automationsLeftDisabled } : {})
  }
}

async function fenceOrResume(
  userDataPath: string,
  args: NephdevdManagedConversionArgs
): Promise<
  NephdevdMigrationSourceCutover | Extract<NephdevdManagedConversionResult, { outcome: 'refused' }>
> {
  const { claims, targetStore } = requireManagedNephdevdInfrastructure()
  const target = targetStore.getTarget(args.sshTargetId)
  if (!target) {
    return refuse('unverifiable', 'nephdevd_migration_target_not_found', 'The SSH host is gone.')
  }
  const store = targetStore.getNephdevdMigrationSource()
  const censusHost = args.censusHost
  const source = createSshRelayMigrationSource({
    userDataPath,
    store,
    claims,
    target,
    censusHost: censusHost ? () => censusHost(target) : null,
    isBridgedPaneLease: args.isBridgedPaneLease
  })
  const existing = source.resolveFence()
  if (existing.state === 'fenced') {
    return existing.cutover
  }
  const stale = existing.state === 'stale-journal' ? existing.cutover : null
  if (stale && !(await isRegistered(userDataPath, stale.destinationEnvironmentId))) {
    removeNephdevdMigrationJournalsForDestination(
      userDataPath,
      target.id,
      stale.destinationEnvironmentId
    )
  }
  const converted = (await listEnvironments(userDataPath)).some(
    (environment) => getNephdevdSshDeployment(environment)?.sshTargetId === target.id
  )
  if (converted) {
    return refuse('live', 'nephdevd_migration_already_managed', 'NephDev already runs on this SSH host.')
  }
  // Source fencing rechecks leases after acquisition.
  const terminalProof = await source.assessTerminals()
  if (terminalProof.verdict === 'live' || terminalProof.verdict === 'unverifiable') {
    return refuse(terminalProof.verdict, 'nephdevd_migration_terminals', terminalProof.reason)
  }
  source.retireProvenExitedTerminals(terminalProof)
  await args.releaseDirectSession?.(target.id)
  const result = await runTargetLifecycle(target.id, () =>
    source.acquireFence({
      destinationEnvironmentId: randomUUID(),
      destinationName: args.name,
      terminalProof,
      now: args.now,
      signal: args.signal
    })
  )
  if (result.outcome === 'fenced') {
    return result.cutover
  }
  if (result.blockers?.length) {
    // Surface blocked state in logs because connect shows only the summary reason.
    console.warn(
      '[ssh] Conversion refused by:',
      JSON.stringify(
        result.blockers.map((blocker) =>
          'dependencies' in blocker
            ? { code: blocker.code, dependencies: blocker.dependencies }
            : { code: blocker.code }
        )
      )
    )
  }
  const leavable =
    result.blockers &&
    onlyLeavableNephdevdMigrationBlockers(result.blockers) &&
    !target.managedServerLeaveBehind
  const canLeaveBehind =
    leavable &&
    leaveBehindClearsNephdevdMigrationBlockers(
      store,
      target.id,
      terminalProof.verdict === 'bridged' ? terminalProof.bridgedPtyIds : [],
      args.isBridgedPaneLease
    )
  if (leavable && terminalProof.verdict !== 'exited' && !canLeaveBehind) {
    // Leaving tabs behind would strand terminals still served by the legacy bridge.
    return refuse(
      result.verdict,
      result.code,
      `${result.reason} ${NEPHDEVD_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON}`
    )
  }
  return {
    ...refuse(result.verdict, result.code, result.reason),
    // Preview confirmation to avoid offering an export the confirmed path would refuse.
    ...(canLeaveBehind ? { canLeaveBehind: true } : {})
  }
}

function requireJournaledCutover(
  userDataPath: string,
  fenced: NephdevdMigrationSourceCutover
): NephdevdMigrationSourceCutover {
  const journaled = findNephdevdMigrationSourceCutoverForTarget(userDataPath, fenced.sshTargetId)
  if (journaled?.migrationId !== fenced.migrationId) {
    throw new Error('nephdevd_migration_source_fence_lost')
  }
  return journaled
}

async function isRegistered(userDataPath: string, environmentId: string): Promise<boolean> {
  return (await listEnvironments(userDataPath)).some(
    (environment) => environment.id === environmentId
  )
}

function refuse(
  verdict: 'live' | 'unverifiable',
  code: string,
  reason: string
): Extract<NephdevdManagedConversionResult, { outcome: 'refused' }> {
  return { outcome: 'refused', verdict, code, reason }
}
