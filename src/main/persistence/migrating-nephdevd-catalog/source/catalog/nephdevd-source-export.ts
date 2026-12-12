// Export copies of relay-hosted SSH state without mutating source rows.
import {
  NEPHDEVD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
  type NephdevdMigrationTerminalScrollbackSnapshot
} from '../../../../../shared/nephdevd-migration/nephdevd-migration-scrollback'
import type {
  NephdevdMigrationCatalogPayload,
  NephdevdMigrationDormantStatePayload,
  NephdevdMigrationManifest,
  NephdevdMigrationManifestSource
} from '../../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import { assertNephdevdMigrationManifestDigest } from '../../../../nephdevd/migration/nephdevd-migration-manifest-digest'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  collectNephdevdMigrationUntransferredDependencyCensus,
  type NephdevdMigrationSourceDependencyCensus
} from '../sessions/nephdevd-source-dependency-census'
import {
  collectNephdevdMigrationSourceDormantState,
  type NephdevdMigrationSourceDormantInspection
} from '../dormancy/nephdevd-source-dormant-state'
import { readNephdevdMigrationSourceScrollbackChunk } from '../scrollback/nephdevd-source-scrollback-state'
import {
  createNephdevdMigrationDeltaView,
  type NephdevdMigrationDeltaView
} from './nephdevd-source-delta-view'
import { syncNephdevdMigrationScrollbackRetention } from '../scrollback/nephdevd-source-scrollback-retention'
import { createNephdevdMigrationLeaveBehindView } from './nephdevd-source-leave-behind-view'
import {
  collectNephdevdMigrationSourceDrafts,
  type NephdevdMigrationSourceDrafts
} from '../worktrees/nephdevd-source-draft-rename'

type NephdevdSourceExportRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'retainedScrollbackRefsByMigrationId'
>

const nephdevdSourceExportContext = Symbol('NephdevdSourceExportPersistence')

export class NephdevdSourceExportPersistence {
  readonly [nephdevdSourceExportContext]: NephdevdSourceExportRuntime

  constructor(runtime: NephdevdSourceExportRuntime) {
    this[nephdevdSourceExportContext] = runtime
  }

  collectNephdevdMigrationSourceDormantState(
    source: NephdevdMigrationManifestSource,
    catalog: NephdevdMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ): NephdevdMigrationDormantStatePayload {
    const runtime = this[nephdevdSourceExportContext]
    return collectNephdevdMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId
    ).payload
  }

  /** The export plus what it could not carry, for a move that must refuse rather than drop rows. */
  inspectNephdevdMigrationSourceDormantState(
    source: NephdevdMigrationManifestSource,
    catalog: NephdevdMigrationCatalogPayload,
    destinationEnvironmentId?: string,
    daemonHistoryLeaf?: (tabId: string, leafId: string) => boolean
  ): NephdevdMigrationSourceDormantInspection {
    const runtime = this[nephdevdSourceExportContext]
    return collectNephdevdMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId,
      daemonHistoryLeaf
    )
  }

  collectNephdevdMigrationSourceDrafts(manifest: NephdevdMigrationManifest): NephdevdMigrationSourceDrafts {
    return collectNephdevdMigrationSourceDrafts(this[nephdevdSourceExportContext].state, manifest)
  }

  createNephdevdMigrationDeltaView(moved: NephdevdMigrationManifest): NephdevdMigrationDeltaView {
    return createNephdevdMigrationDeltaView(this[nephdevdSourceExportContext], moved)
  }

  /** Preview "Move anyway" without recording consent. */
  createNephdevdMigrationLeaveBehindView(targetId: string): NephdevdMigrationDeltaView {
    return createNephdevdMigrationLeaveBehindView(this[nephdevdSourceExportContext], targetId)
  }

  inspectNephdevdMigrationUntransferredDependencies(
    manifest: NephdevdMigrationManifest
  ): NephdevdMigrationSourceDependencyCensus {
    const runtime = this[nephdevdSourceExportContext]
    return collectNephdevdMigrationUntransferredDependencyCensus(
      runtime.state,
      manifest,
      runtime.terminalScrollbackSnapshotStorage
    )
  }

  /** Retain unfinished migrations' snapshots even if their tabs close. */
  syncNephdevdMigrationScrollbackRetention(pending: readonly NephdevdMigrationManifest[]): void {
    syncNephdevdMigrationScrollbackRetention(this[nephdevdSourceExportContext], pending)
  }

  /** Verify snapshot bytes against the signed manifest so changed buffers cannot be transferred. */
  readNephdevdMigrationSourceSnapshotChunk(
    manifest: NephdevdMigrationManifest,
    ref: string,
    offset: number
  ): { bytesBase64: string; totalBytes: number; eof: boolean } {
    assertNephdevdMigrationManifestDigest(manifest)
    const descriptor: NephdevdMigrationTerminalScrollbackSnapshot | undefined =
      manifest.payload.dormantState?.terminalScrollbackSnapshots?.find((entry) => entry.ref === ref)
    if (!descriptor) {
      throw new Error('nephdevd_migration_source_snapshot_unknown')
    }
    const runtime = this[nephdevdSourceExportContext]
    return readNephdevdMigrationSourceScrollbackChunk({
      state: runtime.state,
      descriptor,
      retained: [...runtime.retainedScrollbackRefsByMigrationId.values()].some((refs) =>
        refs.has(ref)
      ),
      offset,
      length: NEPHDEVD_MIGRATION_SCROLLBACK_CHUNK_BYTES,
      storage: runtime.terminalScrollbackSnapshotStorage
    })
  }
}
