/** Keep source authority until durable destination commit. Verify the fenced export before stage/commit; resolve lost replies by catalog reads and persist journal transitions before returning. Never release a committed destination. */
import type {
  NephdevdMigrationCatalogAbortResult,
  NephdevdMigrationCatalogReference,
  NephdevdMigrationCatalogReferenceAbortResult,
  NephdevdMigrationCatalogState,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type {
  NephdevdMigrationSnapshotChunkRequest,
  NephdevdMigrationSnapshotChunkResult
} from '../../../../shared/nephdevd-migration/nephdevd-migration-scrollback'
import type {
  NephdevdMigrationBlobChunkRequest,
  NephdevdMigrationBlobChunkResult
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import type {
  NephdevdMigrationSourceCutover,
  NephdevdMigrationSourceCutoverPhase
} from '../../../../shared/nephdevd-migration/nephdevd-migration-source-cutover'
import { resolveDurableNephdevdCatalogMutation } from './nephdevd-catalog-durable-mutation'
import { NEPHDEVD_MIGRATION_DESTINATION_UNSUPPORTED } from '../catalog/nephdevd-migration-request'
import { nephdevdMigrationRequestFits } from '../catalog/nephdevd-migration-request-budget'
import { computeNephdevdMigrationManifestSha256 } from '../../../nephdevd/migration/nephdevd-migration-manifest-digest'
import {
  listNephdevdMigrationSourceCutovers,
  writeNephdevdMigrationSourceCutover
} from '../../../persistence/migrating-nephdevd-catalog/cutover-journals/nephdevd-migration-cutover-journal'
import type { NephdevdMigrationSourceCutoverPort } from './nephdevd-migration-source'
import {
  transferNephdevdMigrationSnapshots,
  type NephdevdMigrationSnapshotSource
} from '../transfers/nephdevd-migration-snapshot-coordinator'
import {
  exportedNephdevdMigrationBlobSource,
  transferNephdevdMigrationBlobs
} from '../transfers/nephdevd-migration-blob-coordinator'
import type { NephdevdMigrationExportedBlob } from '../../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-migration-manifest-export'
import type { NephdevdMigrationPreflightStore } from '../../../ssh/targets/ssh-target-nephdevd-preflight'
import { sshRelayMigrationCutoverPort } from '../../../ssh/migration-source/nephdevd-migration-ssh-relay-source'
import type { SshTargetNephdevdClaims } from '../../../ssh/targets/ssh-target-nephdevd-claims'

export type NephdevdMigrationDestinationCatalog = {
  readState: (manifest: NephdevdMigrationManifest) => Promise<NephdevdMigrationCatalogState>
  stage: (manifest: NephdevdMigrationManifest) => Promise<NephdevdMigrationCatalogState>
  commit: (manifest: NephdevdMigrationManifest) => Promise<NephdevdMigrationCatalogState>
  abort: (manifest: NephdevdMigrationManifest) => Promise<NephdevdMigrationCatalogAbortResult>
  /** Use identity-only abort when the journal's full manifest cannot fit a request. */
  abortByReference: (
    manifest: NephdevdMigrationCatalogReference
  ) => Promise<NephdevdMigrationCatalogReferenceAbortResult>
  stageChunk: (
    request: NephdevdMigrationSnapshotChunkRequest
  ) => Promise<NephdevdMigrationSnapshotChunkResult>
  /** Read fresh before blobs are sent: each blob kind needs its own capability. */
  readCapabilities: () => Promise<readonly string[]>
  stageBlobChunk: (
    request: NephdevdMigrationBlobChunkRequest
  ) => Promise<NephdevdMigrationBlobChunkResult>
}

export type NephdevdMigrationCutoverContext = {
  userDataPath: string
  store: NephdevdMigrationPreflightStore & NephdevdMigrationSnapshotSource
  claims: SshTargetNephdevdClaims
  destination: NephdevdMigrationDestinationCatalog
  /** Rebuild copied stores for each check so concurrent edits remain visible. */
  freshSource?: () => NephdevdMigrationPreflightStore
  /** The fenced source; defaults to the relay-era SSH target the journal names. */
  source?: NephdevdMigrationSourceCutoverPort
  now?: () => Date
}

function cutoverSource(context: NephdevdMigrationCutoverContext): NephdevdMigrationSourceCutoverPort {
  return context.source ?? sshRelayMigrationCutoverPort(context)
}

export async function stageNephdevdMigrationDestination(
  context: NephdevdMigrationCutoverContext,
  migrationId: string
): Promise<NephdevdMigrationSourceCutover> {
  let cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return cutover
  }
  const blobs = assertSourceUnchanged(context, cutover)
  const { destination } = context
  const read = await destination.readState(cutover.manifest)
  const state =
    read.state === 'committed'
      ? await confirmDurableCommit(destination, cutover.manifest)
      : await resolveDurableNephdevdCatalogMutation(
          () => destination.stage(cutover.manifest),
          () => destination.readState(cutover.manifest),
          (observed) => observed.state !== 'absent'
        )
  cutover = recordObservedState(context, cutover, state)
  if (state.state === 'staged') {
    await transferNephdevdMigrationSnapshots({
      source: context.store,
      manifest: cutover.manifest,
      state,
      destination: { readState: destination.readState, stageChunk: destination.stageChunk }
    })
    await transferNephdevdMigrationBlobs({
      source: exportedNephdevdMigrationBlobSource(blobs),
      manifest: cutover.manifest,
      blobs: blobs.map((blob) => blob.descriptor),
      destination: {
        readCapabilities: destination.readCapabilities,
        readState: destination.readState,
        stageChunk: destination.stageBlobChunk
      }
    })
  }
  return cutover
}

export async function commitNephdevdMigrationDestination(
  context: NephdevdMigrationCutoverContext,
  migrationId: string
): Promise<NephdevdMigrationSourceCutover> {
  const staged = await stageNephdevdMigrationDestination(context, migrationId)
  if (staged.phase !== 'destination-staged') {
    return staged
  }
  assertSourceUnchanged(context, staged)
  const { destination } = context
  // A lost commit reply may hide success; catalog read decides the next step.
  const state = await resolveDurableNephdevdCatalogMutation(
    () => destination.commit(staged.manifest),
    () => destination.readState(staged.manifest),
    (observed) => observed.state === 'committed'
  )
  if (state.state !== 'committed') {
    throw new Error(`nephdevd_migration_commit_not_committed:${state.state}`)
  }
  return recordObservedState(context, staged, state)
}

export type NephdevdMigrationAbortResult =
  | { outcome: 'released'; evidence: 'catalog-absent' | 'destination-unsupported' }
  | { outcome: 'refused'; code: string; reason: string }

/** Release only on proven destination absence; default drops journal/fence, while delta moves retain the fence. */
export async function abortNephdevdMigrationCutover(
  context: NephdevdMigrationCutoverContext,
  migrationId: string,
  release: (cutover: NephdevdMigrationSourceCutover) => Promise<void> = (cutover) =>
    cutoverSource(context).releaseFence(cutover)
): Promise<NephdevdMigrationAbortResult> {
  const cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return committedRefusal()
  }
  const { destination } = context
  // Older journals can hold oversized manifests, and rolled-back builds drop unknown fields from newer manifests;
  // identity-only abort must still release them.
  if (
    !nephdevdMigrationRequestFits({ manifest: cutover.manifest }) ||
    !manifestDigestMatches(cutover.manifest)
  ) {
    const aborted = await destination.abortByReference(cutover.manifest)
    if (aborted.state === 'committed') {
      return committedRefusal()
    }
    await release(cutover)
    return { outcome: 'released', evidence: 'catalog-absent' }
  }
  let state: NephdevdMigrationCatalogState
  try {
    state = await destination.readState(cutover.manifest)
  } catch (error) {
    // Unsupported proves absence only before any stage could have landed.
    if (isDestinationUnsupported(error) && cutover.phase === 'source-fenced') {
      await release(cutover)
      return { outcome: 'released', evidence: 'destination-unsupported' }
    }
    throw error
  }
  if (state.state !== 'committed') {
    state = await abortWithRecovery(destination, cutover.manifest)
  }
  if (state.state === 'committed') {
    recordObservedState(context, cutover, await confirmDurableCommit(destination, cutover.manifest))
    return committedRefusal()
  }
  if (state.state !== 'absent') {
    throw new Error(`nephdevd_migration_abort_not_absent:${state.state}`)
  }
  await release(cutover)
  return { outcome: 'released', evidence: 'catalog-absent' }
}

/** Committed reads may be unflushed memory; require the idempotent commit acknowledgement to prove durability. */
export async function confirmDurableCommit(
  destination: NephdevdMigrationDestinationCatalog,
  manifest: NephdevdMigrationManifest
): Promise<NephdevdMigrationCatalogState> {
  const state = await destination.commit(manifest)
  if (state.state !== 'committed') {
    throw new Error(`nephdevd_migration_commit_not_committed:${state.state}`)
  }
  return state
}

function assertSourceUnchanged(
  context: NephdevdMigrationCutoverContext,
  cutover: NephdevdMigrationSourceCutover
): NephdevdMigrationExportedBlob[] {
  return cutoverSource(context).verifyFence(cutover)
}

/** Persist observed state before returning. */
function recordObservedState(
  context: NephdevdMigrationCutoverContext,
  cutover: NephdevdMigrationSourceCutover,
  state: NephdevdMigrationCatalogState
): NephdevdMigrationSourceCutover {
  if (state.state === 'absent') {
    throw new Error('nephdevd_migration_destination_catalog_absent')
  }
  if (
    state.migrationId !== cutover.migrationId ||
    state.manifestSha256 !== cutover.manifestSha256
  ) {
    throw new Error('nephdevd_migration_destination_state_mismatch')
  }
  if (
    state.state === 'committed' &&
    (state.receipt.migrationId !== cutover.migrationId ||
      state.receipt.manifestSha256 !== cutover.manifestSha256)
  ) {
    throw new Error('nephdevd_migration_destination_receipt_mismatch')
  }
  const phase: NephdevdMigrationSourceCutoverPhase =
    state.state === 'committed' ? 'destination-committed' : 'destination-staged'
  if (phase === cutover.phase) {
    return cutover
  }
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    // Never regress a proven commit.
    return cutover
  }
  const next: NephdevdMigrationSourceCutover = {
    ...cutover,
    phase,
    updatedAt: (context.now ?? (() => new Date()))().toISOString()
  }
  writeNephdevdMigrationSourceCutover(context.userDataPath, next)
  return next
}

/** Aborts staging; a failed abort is decided by a re-read, never assumed. */
export async function abortWithRecovery(
  destination: NephdevdMigrationDestinationCatalog,
  manifest: NephdevdMigrationManifest
): Promise<NephdevdMigrationCatalogState> {
  try {
    return await destination.abort(manifest)
  } catch (abortError) {
    try {
      const observed = await destination.readState(manifest)
      if (observed.state === 'committed') {
        return observed
      }
      if (observed.state === 'absent') {
        // Absent reads may predate flush; repeat abort to prove durable absence.
        return await destination.abort(manifest)
      }
    } catch {
      // Keep the original failure and fence while abort remains unverifiable.
    }
    throw abortError
  }
}

function requireCutover(userDataPath: string, migrationId: string): NephdevdMigrationSourceCutover {
  const cutover = listNephdevdMigrationSourceCutovers(userDataPath).find(
    (entry) => entry.migrationId === migrationId
  )
  if (!cutover) {
    throw new Error('nephdevd_migration_source_cutover_not_found')
  }
  return cutover
}

function committedRefusal(): NephdevdMigrationAbortResult {
  return {
    outcome: 'refused',
    code: 'nephdevd_migration_committed_source_cannot_be_released',
    reason: 'This host’s NephDev server already holds this migration; it can only move forward.'
  }
}

function manifestDigestMatches(manifest: NephdevdMigrationManifest): boolean {
  const { manifestSha256, ...unsigned } = manifest
  return computeNephdevdMigrationManifestSha256(unsigned) === manifestSha256
}

function isDestinationUnsupported(error: unknown): boolean {
  return error instanceof Error && error.message === NEPHDEVD_MIGRATION_DESTINATION_UNSUPPORTED
}
