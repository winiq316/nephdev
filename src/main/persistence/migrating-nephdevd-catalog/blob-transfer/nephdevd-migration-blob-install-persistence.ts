import { NEPHDEVD_MIGRATION_BLOB_KIND_CONTRACTS } from '../../../../shared/nephdevd-migration/nephdevd-migration-blob-transfer'
import type { NephdevdMigrationManifest } from '../../../../shared/nephdevd-migration/nephdevd-migration-manifest'
import type { PersistedState } from '../../../../shared/nephdev-profiles/persisted-state-types'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { getDaemonHistoryDir } from '../../../daemon/launch/daemon-launch-paths'
import { getHistoryRoot } from '../../../pty/history/terminal-history-paths'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  findNephdevdMigrationImportReceipt,
  isNephdevdMigrationCommitDurable
} from '../catalog-commit/nephdevd-catalog-receipt-ledger'
import { installNephdevdMigrationReceivedBlobs } from './nephdevd-migration-blob-installers'
import { listNephdevdMigrationReceivedBlobNames } from './nephdevd-migration-blob-staging'
import type { NephdevdMigrationRequestIdentity } from './nephdevd-migration-staged-file'

type NephdevdMigrationBlobInstallRuntime = Pick<
  StoreRuntimeState,
  | 'state'
  | 'nephdevdMigrationBlobRoot'
  | 'nephdevdTerminalRestoreHints'
  | 'paneShellPath'
  | 'deferredShellHistoryWorktreeIds'
  | 'writeGeneration'
  | 'lastDurableWriteGeneration'
  | 'nephdevdMigrationCommitWriteGenerations'
>

type ClockOptions = { now?: () => Date }
type InstallOptions = ClockOptions & {
  /** Defer history installation while shells run in its worktree. */
  worktreeHasLiveShells?: (worktreeId: string) => boolean
}

const nephdevdMigrationBlobInstallContext = Symbol('NephdevdMigrationBlobInstallPersistence')
type NephdevdMigrationBlobInstallContext = {
  runtime: NephdevdMigrationBlobInstallRuntime
}

export class NephdevdMigrationBlobInstallPersistence {
  readonly [nephdevdMigrationBlobInstallContext]: NephdevdMigrationBlobInstallContext

  constructor(runtime: NephdevdMigrationBlobInstallRuntime) {
    this[nephdevdMigrationBlobInstallContext] = { runtime }
  }

  /** Wait for durable commit or a restart could lose both the catalog and its consumed blobs. */
  installNephdevdMigrationReceivedBlobs(
    manifest: NephdevdMigrationManifest,
    options: InstallOptions = {}
  ): void {
    const receipt = findNephdevdMigrationImportReceipt(
      this[nephdevdMigrationBlobInstallContext].runtime.state,
      manifest
    )
    if (receipt?.manifestSha256 !== manifest.manifestSha256) {
      return
    }
    installCommitted(this[nephdevdMigrationBlobInstallContext].runtime, manifest, options)
  }

  /** Recover interrupted installs; disk-loaded receipts already prove durability. */
  installPendingNephdevdMigrationReceivedBlobs(options: InstallOptions = {}): void {
    const { runtime } = this[nephdevdMigrationBlobInstallContext]
    for (const receipt of [
      ...(runtime.state.nephdevdMigrationImportReceipts ?? []),
      ...(runtime.state.nephdevdMigrationEvictedReceipts ?? [])
    ]) {
      try {
        installCommitted(runtime, receipt, options)
      } catch (error) {
        console.error(
          `[nephdevd-migration] installing received blobs for ${receipt.migrationId} failed:`,
          error
        )
      }
    }
  }

  /** Only the runtime installs pending shell history. */
  hasPendingNephdevdMigrationShellHistory(): boolean {
    const { runtime } = this[nephdevdMigrationBlobInstallContext]
    return [
      ...(runtime.state.nephdevdMigrationImportReceipts ?? []),
      ...(runtime.state.nephdevdMigrationEvictedReceipts ?? [])
    ].some((receipt) =>
      listNephdevdMigrationReceivedBlobNames(
        runtime.nephdevdMigrationBlobRoot,
        receipt,
        'shell-history'
      ).some((key) => NEPHDEVD_MIGRATION_BLOB_KIND_CONTRACTS['shell-history'].key.test(key))
    )
  }

  installDeferredNephdevdMigrationShellHistory(
    worktreeId: string,
    options: InstallOptions = {}
  ): void {
    const { runtime } = this[nephdevdMigrationBlobInstallContext]
    if (runtime.deferredShellHistoryWorktreeIds.has(worktreeId)) {
      this.installPendingNephdevdMigrationReceivedBlobs(options)
    }
  }

  /** Read without consuming. */
  peekNephdevdMigrationTerminalRestoreHint(
    paneKey: string,
    worktreeId: string,
    options: ClockOptions = {}
  ): string | null {
    return this[nephdevdMigrationBlobInstallContext].runtime.nephdevdTerminalRestoreHints.peek(
      paneKey,
      worktreeId,
      clock(options)
    )
  }

  /** Consume after spawn, even if it used a different cwd. */
  consumeNephdevdMigrationTerminalRestoreHint(paneKey: string, options: ClockOptions = {}): void {
    this[nephdevdMigrationBlobInstallContext].runtime.nephdevdTerminalRestoreHints.consume(
      paneKey,
      clock(options)
    )
  }
}

function installCommitted(
  runtime: NephdevdMigrationBlobInstallRuntime,
  migration: NephdevdMigrationRequestIdentity,
  options: InstallOptions
): void {
  if (!isNephdevdMigrationCommitDurable(runtime, migration)) {
    return
  }
  installNephdevdMigrationReceivedBlobs({
    migration,
    root: runtime.nephdevdMigrationBlobRoot,
    terminalRestoreHints: runtime.nephdevdTerminalRestoreHints,
    shellHistoryRoot: getHistoryRoot(),
    terminalHistoryRoot: getDaemonHistoryDir(),
    paneShellPath: () => runtime.paneShellPath(runtime.state.settings?.terminalDefaultShell),
    worktreeHasLiveShells: options.worktreeHasLiveShells,
    deferredShellHistoryWorktreeIds: runtime.deferredShellHistoryWorktreeIds,
    paneWorktreeId: (paneKey) => findPaneWorktreeId(runtime.state, paneKey),
    workspacePath: (worktreeId) => findWorkspacePath(runtime.state, worktreeId),
    now: clock(options)
  })
}

function clock(options: ClockOptions): number {
  return (options.now ?? (() => new Date()))().getTime()
}

// A git worktree id carries its path; a folder workspace's is on its record.
function findWorkspacePath(state: PersistedState, worktreeId: string): string | null {
  const separator = worktreeId.indexOf('::')
  if (separator > 0) {
    return worktreeId.slice(separator + 2) || null
  }
  return state.folderWorkspaces.find((folder) => folder.id === worktreeId)?.folderPath ?? null
}

// The commit merged the moved session in with its worktree ids unchanged.
function findPaneWorktreeId(state: PersistedState, paneKey: string): string | null {
  const tabId = parsePaneKey(paneKey)?.tabId
  if (!tabId) {
    return null
  }
  const sessions = [state.workspaceSession, ...Object.values(state.workspaceSessionsByHostId ?? {})]
  for (const session of sessions) {
    for (const [worktreeId, tabs] of Object.entries(session?.tabsByWorktree ?? {})) {
      if (tabs.some((tab) => tab.id === tabId)) {
        return worktreeId
      }
    }
  }
  return null
}
