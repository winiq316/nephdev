import type {
  NephdevdMigrationCatalogAbortResult,
  NephdevdMigrationCatalogReference,
  NephdevdMigrationCatalogReferenceAbortResult,
  NephdevdMigrationCatalogState,
  NephdevdMigrationManifest
} from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type { NephdevdMigrationBlobDescriptor } from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import type { Store } from '../../../persistence/loading-store/store'

/** A moved history waits while a shell runs in its worktree: that shell would overwrite it. */
type WorktreeHasLiveShells = (worktreeId: string) => boolean

type NephdevdMigrationCatalogFlushStore = Partial<Pick<Store, 'flushPendingOrThrowAsync'>>
type NephdevdMigrationCatalogStageStore = NephdevdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'stageNephdevdMigrationCatalog'>>
type NephdevdMigrationCatalogCommitStore = NephdevdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'commitStagedNephdevdMigrationCatalog' | 'installNephdevdMigrationReceivedBlobs'>>
type NephdevdMigrationCatalogAbortStore = NephdevdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedNephdevdMigrationCatalog'>>
type NephdevdMigrationCatalogAbortByReferenceStore = NephdevdMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedNephdevdMigrationCatalogByReference'>>

export async function stageNephdevdMigrationCatalogDurably(args: {
  store: NephdevdMigrationCatalogStageStore
  manifest: NephdevdMigrationManifest
  signal?: AbortSignal
}): Promise<NephdevdMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.stageNephdevdMigrationCatalog!(args.manifest)
  await flushMigrationState(args.store, args.signal)
  return result
}

export async function commitStagedNephdevdMigrationCatalogDurably(args: {
  store: NephdevdMigrationCatalogCommitStore
  manifest: NephdevdMigrationManifest
  signal?: AbortSignal
  expectedBlobs?: readonly NephdevdMigrationBlobDescriptor[]
  onDurableCommit: () => void
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): Promise<NephdevdMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.commitStagedNephdevdMigrationCatalog!(
    args.manifest,
    args.expectedBlobs ? { expectedBlobs: args.expectedBlobs } : {}
  )
  await flushMigrationState(args.store, args.signal)
  args.onDurableCommit()
  installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  return result
}

/** After the durable commit, on its retries and state queries; the store load retries too. */
function installReceivedBlobs(
  store: Partial<Pick<Store, 'installNephdevdMigrationReceivedBlobs'>>,
  manifest: NephdevdMigrationManifest,
  worktreeHasLiveShells: WorktreeHasLiveShells | undefined
): void {
  try {
    store.installNephdevdMigrationReceivedBlobs?.(manifest, { worktreeHasLiveShells })
  } catch (error) {
    // The catalog is committed; a failed install keeps its blob for the next retry.
    console.error('[nephdevd-migration] installing received blobs failed:', error)
  }
}

export async function abortStagedNephdevdMigrationCatalogDurably(args: {
  store: NephdevdMigrationCatalogAbortStore
  manifest: NephdevdMigrationManifest
  signal?: AbortSignal
}): Promise<NephdevdMigrationCatalogAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedNephdevdMigrationCatalog!(args.manifest)
  // An already-absent retry may follow an in-memory abort whose flush failed.
  if (result.state === 'absent') {
    await flushMigrationState(args.store, args.signal)
    return { ...result, durableAbsent: true }
  }
  return result
}

export async function abortStagedNephdevdMigrationCatalogByReferenceDurably(args: {
  store: NephdevdMigrationCatalogAbortByReferenceStore
  reference: NephdevdMigrationCatalogReference
  signal?: AbortSignal
}): Promise<NephdevdMigrationCatalogReferenceAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedNephdevdMigrationCatalogByReference!(args.reference)
  await flushMigrationState(args.store, args.signal)
  // Either answer is flushed first, so a source that cannot re-send the manifest may act on it.
  return result.state === 'absent'
    ? { ...result, durableAbsent: true }
    : { ...result, durableCommitted: true }
}

export function getNephdevdMigrationCatalogState(args: {
  store: Partial<
    Pick<Store, 'getNephdevdMigrationCatalogState' | 'installNephdevdMigrationReceivedBlobs'>
  >
  manifest: NephdevdMigrationManifest
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): NephdevdMigrationCatalogState {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.getNephdevdMigrationCatalogState!(args.manifest)
  if (result.state === 'committed') {
    installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  }
  return result
}

function flushMigrationState(
  store: NephdevdMigrationCatalogFlushStore,
  signal?: AbortSignal
): Promise<void> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  return store.flushPendingOrThrowAsync!({
    signal,
    drainToStableGeneration: false
  })
}
