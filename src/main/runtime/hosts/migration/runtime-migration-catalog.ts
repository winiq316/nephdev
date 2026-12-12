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
  NephdevdMigrationBlobChunkResult,
  NephdevdMigrationBlobDescriptor
} from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import {
  abortStagedNephdevdMigrationCatalogByReferenceDurably,
  abortStagedNephdevdMigrationCatalogDurably,
  commitStagedNephdevdMigrationCatalogDurably,
  getNephdevdMigrationCatalogState,
  stageNephdevdMigrationCatalogDurably
} from './nephdevd-migration-catalog-import'
import { NephdevRuntimeWithTerminalTurnStops } from '../../terminal/stop/terminal-turn-stop-request'
import type { RuntimeStore } from '../../construction/runtime-store-contract'

type MigrationStoreKey =
  | 'stageNephdevdMigrationCatalog'
  | 'commitStagedNephdevdMigrationCatalog'
  | 'stageNephdevdMigrationSnapshotChunk'
  | 'stageNephdevdMigrationBlobChunk'
  | 'abortStagedNephdevdMigrationCatalog'
  | 'abortStagedNephdevdMigrationCatalogByReference'
  | 'getNephdevdMigrationCatalogState'
  | 'flushPendingOrThrowAsync'

export abstract class NephdevRuntimeWithMigrationCatalog extends NephdevRuntimeWithTerminalTurnStops {
  async stageNephdevdMigrationCatalog(
    manifest: NephdevdMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<NephdevdMigrationCatalogState> {
    return stageNephdevdMigrationCatalogDurably({
      store: this.requireMigrationStore('stageNephdevdMigrationCatalog', 'flushPendingOrThrowAsync'),
      manifest,
      signal: options.signal
    })
  }

  async commitStagedNephdevdMigrationCatalog(
    manifest: NephdevdMigrationManifest,
    options: {
      signal?: AbortSignal
      expectedBlobs?: readonly NephdevdMigrationBlobDescriptor[]
    } = {}
  ): Promise<NephdevdMigrationCatalogState> {
    return commitStagedNephdevdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'commitStagedNephdevdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal,
      expectedBlobs: options.expectedBlobs,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells,
      onDurableCommit: () => {
        this.invalidateResolvedWorktreeCache()
        this.notifyReposChanged()
      }
    })
  }

  stageNephdevdMigrationSnapshotChunk(
    request: NephdevdMigrationSnapshotChunkRequest
  ): NephdevdMigrationSnapshotChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageNephdevdMigrationSnapshotChunk')
      .stageNephdevdMigrationSnapshotChunk!(request)
  }

  stageNephdevdMigrationBlobChunk(
    request: NephdevdMigrationBlobChunkRequest
  ): NephdevdMigrationBlobChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageNephdevdMigrationBlobChunk').stageNephdevdMigrationBlobChunk!(
      request
    )
  }

  async abortStagedNephdevdMigrationCatalog(
    manifest: NephdevdMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<NephdevdMigrationCatalogAbortResult> {
    return abortStagedNephdevdMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'abortStagedNephdevdMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal
    })
  }

  async abortStagedNephdevdMigrationCatalogByReference(
    reference: NephdevdMigrationCatalogReference,
    options: { signal?: AbortSignal } = {}
  ): Promise<NephdevdMigrationCatalogReferenceAbortResult> {
    return abortStagedNephdevdMigrationCatalogByReferenceDurably({
      store: this.requireMigrationStore(
        'abortStagedNephdevdMigrationCatalogByReference',
        'flushPendingOrThrowAsync'
      ),
      reference,
      signal: options.signal
    })
  }

  getNephdevdMigrationCatalogState(manifest: NephdevdMigrationManifest): NephdevdMigrationCatalogState {
    return getNephdevdMigrationCatalogState({
      store: this.requireMigrationStore('getNephdevdMigrationCatalogState'),
      manifest,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  /** Install deferred migrated history after host-shell discovery; unanswered inventory retries on the next catalog query. */
  async installPendingNephdevdMigrationShellHistory(): Promise<void> {
    const store = this.store
    // Every daemon start calls this; no pending blobs must cost no inventory.
    if (
      !store?.installPendingNephdevdMigrationReceivedBlobs ||
      !store.hasPendingNephdevdMigrationShellHistory?.()
    ) {
      return
    }
    // Inventory first to find restart-surviving shells; real worktrees preserve their restored orchestration receipts.
    if (
      this.ptyController?.listProcesses &&
      !(await this.refreshPtyWorktreeRecordsWithControllerInventory([
        ...(await this.getResolvedWorktreeMap()).values()
      ]))
    ) {
      console.warn('[nephdevd-migration] shell history waits: the terminal inventory did not answer')
      return
    }
    store.installPendingNephdevdMigrationReceivedBlobs({
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  override onPtyExit(
    ...args: Parameters<NephdevRuntimeWithTerminalTurnStops['onPtyExit']>
  ): ReturnType<NephdevRuntimeWithTerminalTurnStops['onPtyExit']> {
    const worktreeId = this.ptysById.get(args[0])?.worktreeId
    const result = super.onPtyExit(...args)
    if (worktreeId) {
      try {
        this.store?.installDeferredNephdevdMigrationShellHistory?.(worktreeId, {
          worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
        })
      } catch (error) {
        console.error('[nephdevd-migration] installing deferred shell history failed:', error)
      }
    }
    return result
  }

  // Migrated history belongs here; same-id SSH twins never write it.
  private readonly migrationWorktreeHasLiveShells = (worktreeId: string): boolean =>
    this.getLivePtyIdsForWorktree(worktreeId, 'every', undefined, { resolvedConnectionId: null })
      .size > 0

  // Check the captured Store, not a potentially different virtual return.
  private requireMigrationStore(...methods: MigrationStoreKey[]): RuntimeStore {
    const store = this.store
    if (!store || methods.some((method) => typeof store[method] !== 'function')) {
      throw new Error('runtime_unavailable')
    }
    return this.requireStore()
  }
}
