/** Journal only additions made after conversion to the same server; retain the full journal chain and source rows. Stage conflicts leave the changed mark and source intact; uncertain outcomes keep the journal for resume. */
import {
  NEPHDEVD_MIGRATION_SOURCE_CUTOVER_VERSION,
  type NephdevdMigrationSourceCutover
} from '../../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'
import type { NephdevdDeltaMoveResult } from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { recordManagedNephdevdMigration } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-nephdevd-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import {
  abortNephdevdMigrationCutover,
  commitNephdevdMigrationDestination,
  type NephdevdMigrationCutoverContext,
  type NephdevdMigrationDestinationCatalog
} from './nephdevd-migration-cutover-coordinator'
import {
  findNephdevdMigrationSourceCutoverForTarget,
  listNephdevdMigrationCutoverChainForTarget,
  removeNephdevdMigrationSourceCutover,
  writeNephdevdMigrationSourceCutover
} from '../../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import {
  committedNephdevdMigrationChain,
  nephdevdDeltaSourceStore,
  planNephdevdDeltaMove,
  unfinishedNephdevdDelta,
  type NephdevdDeltaMovePlan
} from './nephdevd-migration-delta-plan'
import { assertNephdevdMigrationRequestFits } from '../catalog/nephdevd-migration-request-budget'
import { retainNephdevdMigrationSource } from '../../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-migration-source-retention'
import {
  assessNephdevdMigrationTerminals,
  type NephdevdMigrationTerminalVerdict,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from '../../../ssh/migration-source/nephdevd-migration-terminal-gate'
import {
  currentNephdevdSourceFingerprint,
  nephdevdCatalogFingerprint,
  unmovedNephdevdSourceRows,
  withKeptNephdevdSourceRows
} from '../../../persistence/migrating-nephdevd-catalog/retained-source/nephdevd-retained-source'
import { collectNephdevdMigrationSourceCatalog } from '../../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-source-catalog'
import type { SshTargetNephdevdClaims } from '../../../ssh/targets/ssh-target-nephdevd-claims'
import { nephdevdMigrationRefusalReason } from './nephdevd-migration-refusal-reason'
import { errorMessage } from '../../../../shared/errors/error-message'

type NephdevdDeltaMoveArgs = {
  userDataPath: string
  store: Store
  claims: SshTargetNephdevdClaims
  target: SshTarget
  environment: KnownRuntimeEnvironment
  /** Build the destination after opening its tunnel: re-pairing during open can replace commit credentials. */
  connectDestination: () => Promise<NephdevdMigrationDestinationCatalog>
  /** Host census proves exit or identifies terminals preserved by the legacy bridge. */
  censusHost?: CensusHostRelayTerminals | null
  /** Serialize journal-through-commit with all other lifecycle changes to this host. */
  runTargetLifecycle: <T>(targetId: string, operation: () => Promise<T>) => Promise<T>
  now?: () => Date
}

export async function runNephdevdDeltaMove(args: NephdevdDeltaMoveArgs): Promise<NephdevdDeltaMoveResult> {
  const { userDataPath, store, target } = args
  const now = args.now ?? (() => new Date())
  const plan = planNephdevdDeltaMove(userDataPath, store, target, { now })
  // Capture baseline with the manifest before awaiting so both describe the same source.
  const planned = currentNephdevdSourceFingerprint(store, target)
  if (!plan.resumes && plan.added.length === 0) {
    return refuse('nephdevd_delta_nothing_new', 'An older build added nothing new to move.')
  }
  if (plan.blockers.length > 0) {
    return {
      ...refuse('nephdevd_migration_preflight_blocked', nephdevdMigrationRefusalReason(plan.blockers)),
      blockers: plan.blockers
    }
  }
  if (!plan.resumes) {
    // Reject before journaling or an unsendable delta could pin the fence permanently.
    assertNephdevdMigrationRequestFits({ manifest: plan.manifest })
  }
  const terminals = await assessNephdevdMigrationTerminals(store, target.id, args.censusHost)
  if (terminals.verdict !== 'exited' && terminals.verdict !== 'bridged') {
    return refuse('nephdevd_migration_terminals', terminals.reason)
  }
  const settled: SettledTerminals = terminals
  retireProvenExitedLeases(store, target.id, terminals)
  return args.runTargetLifecycle(target.id, async () => {
    // Another move may have journaled or finished while waiting for the lifecycle lock.
    const changedAt = store.getSshTarget(target.id)?.nephdevdFence?.sourceChangedAt
    const head = findNephdevdMigrationSourceCutoverForTarget(userDataPath, target.id)
    if (!changedAt || head?.migrationId !== (plan.resumes ?? plan.head).migrationId) {
      return refuse('nephdevd_delta_superseded', 'Another move of this host ran first.')
    }
    // Source remains writable before fencing; edits during census must not silently become the manifest's baseline.
    if (!plan.resumes && planned !== currentNephdevdSourceFingerprint(store, target)) {
      return refuse(
        'nephdevd_delta_source_changed',
        'This host changed while the move was starting. Try the move again.'
      )
    }
    const cutover = plan.resumes ?? journalDelta(args, plan, planned, settled, now)
    return commitDelta(args, plan, cutover, changedAt, now)
  })
}

type SettledTerminals = Extract<NephdevdMigrationTerminalVerdict, { verdict: 'exited' | 'bridged' }>

function journalDelta(
  args: NephdevdDeltaMoveArgs,
  plan: NephdevdDeltaMovePlan,
  planned: string,
  terminals: SettledTerminals,
  now: () => Date
): NephdevdMigrationSourceCutover {
  const timestamp = now().toISOString()
  const cutover: NephdevdMigrationSourceCutover = {
    version: NEPHDEVD_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: plan.manifest.migrationId,
    phase: 'source-fenced',
    startedAt: timestamp,
    updatedAt: timestamp,
    destinationEnvironmentId: plan.environmentId,
    destinationName: plan.head.destinationName,
    sshTargetId: args.target.id,
    sshTargetGeneration: plan.head.sshTargetGeneration,
    manifestSha256: plan.manifest.manifestSha256,
    provenPtyIds: terminals.verdict === 'exited' ? terminals.provenPtyIds : [],
    // COMPAT(legacy-relay-bridge): a move leaves relay terminals running for the bridge too.
    ...(terminals.verdict === 'bridged' ? { bridgedPtyIds: terminals.bridgedPtyIds } : {}),
    supersedesMigrationId: plan.head.migrationId,
    // Retained rows must match the whole source captured with this manifest.
    sourceBaselineFingerprint: planned,
    manifest: plan.manifest
  }
  writeNephdevdMigrationSourceCutover(args.userDataPath, cutover)
  return cutover
}

async function commitDelta(
  args: NephdevdDeltaMoveArgs,
  plan: NephdevdDeltaMovePlan,
  cutover: NephdevdMigrationSourceCutover,
  changedAt: string,
  now: () => Date
): Promise<NephdevdDeltaMoveResult> {
  const { userDataPath, store, target } = args
  // Clear the changed mark and freeze source for the move.
  store.updateSshTarget(target.id, { nephdevdFence: { environmentId: plan.environmentId } })
  await args.claims.flush()
  // Record before any new/resumed commit so rollback cannot cross the migration.
  await recordManagedNephdevdMigration(userDataPath, plan.environmentId, now().toISOString())
  let destination: NephdevdMigrationDestinationCatalog
  try {
    destination = await args.connectDestination()
  } catch (error) {
    // No request reached the server; keep the journal for later resume.
    await restoreChangedMark(args, cutover, changedAt)
    throw error
  }
  const context: NephdevdMigrationCutoverContext = {
    userDataPath,
    store: plan.source,
    freshSource: () => nephdevdDeltaSourceStore(store, target, plan.moved, cutover.manifest),
    claims: args.claims,
    destination,
    now
  }
  try {
    const committed = await commitNephdevdMigrationDestination(context, cutover.migrationId)
    if (committed.phase !== 'destination-committed' && committed.phase !== 'source-retired') {
      throw new Error(`nephdevd_migration_commit_not_proven:${committed.phase}`)
    }
  } catch (error) {
    const released = await releaseUncommittedDelta(args, context, cutover, changedAt)
    if (released === 'released') {
      return refuse('nephdevd_delta_refused_by_server', errorMessage(error))
    }
    if (released === 'kept') {
      throw error
    }
  }
  await retainNephdevdMigrationSource(userDataPath, cutover.migrationId, store, now)
  return { outcome: 'moved', migrationId: cutover.migrationId }
}

/** Release only on proven destination absence; otherwise retain journal for resume. Restore the host's changed mark either way. */
async function releaseUncommittedDelta(
  args: NephdevdDeltaMoveArgs,
  context: NephdevdMigrationCutoverContext,
  cutover: NephdevdMigrationSourceCutover,
  changedAt: string
): Promise<'released' | 'committed' | 'kept'> {
  const restoreMark = (): Promise<void> => restoreChangedMark(args, cutover, changedAt)
  try {
    const result = await abortNephdevdMigrationCutover(context, cutover.migrationId, async () => {
      // Restore the mark first so a crash during journal removal leaves a resumable marked host.
      await restoreMark()
      removeNephdevdMigrationSourceCutover(args.userDataPath, cutover.migrationId)
    })
    return result.outcome === 'released' ? 'released' : 'committed'
  } catch {
    await restoreMark()
    return 'kept'
  }
}

async function restoreChangedMark(
  args: Pick<NephdevdDeltaMoveArgs, 'store' | 'claims'>,
  cutover: NephdevdMigrationSourceCutover,
  changedAt: string
): Promise<void> {
  args.store.updateSshTarget(cutover.sshTargetId, {
    nephdevdFence: { environmentId: cutover.destinationEnvironmentId, sourceChangedAt: changedAt }
  })
  await args.claims.flush()
}

/** Keep older-build changes only in retained profile rows. */
export async function keepNephdevdServerVersion(args: {
  userDataPath: string
  store: Store
  claims: SshTargetNephdevdClaims
  target: SshTarget
}): Promise<void> {
  const environmentId = args.target.nephdevdFence?.environmentId
  const chain = listNephdevdMigrationCutoverChainForTarget(args.userDataPath, args.target.id)
  if (unfinishedNephdevdDelta(chain)) {
    // Unfinished moves may already have copied rows; only commit/abort can decide.
    throw new Error('nephdevd_delta_move_unfinished')
  }
  const head = committedNephdevdMigrationChain(chain).at(-1)
  if (!environmentId || !args.target.nephdevdFence?.sourceChangedAt || !head) {
    throw new Error('nephdevd_delta_not_changed')
  }
  const current = collectNephdevdMigrationSourceCatalog(args.store, args.target)
  const unmoved = unmovedNephdevdSourceRows(current, committedNephdevdMigrationChain(chain))
  writeNephdevdMigrationSourceCutover(args.userDataPath, {
    ...withKeptNephdevdSourceRows(head, unmoved),
    // Explicit reconcile accepts the current retained source as the new baseline.
    sourceBaselineFingerprint: nephdevdCatalogFingerprint(current)
  })
  args.store.updateSshTarget(args.target.id, { nephdevdFence: { environmentId } })
  await args.claims.flush()
}

function refuse(
  code: string,
  reason: string
): Extract<NephdevdDeltaMoveResult, { outcome: 'refused' }> {
  return { outcome: 'refused', code, reason }
}
