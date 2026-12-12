import type { NephdevRuntimeService } from '../../runtime/nephdev-runtime'
import type { BackendServiceCleanup } from '../../backend/service-composition'
import type { Store } from '../../persistence/loading-store/store'
import type { NephdevdRelay } from '../nephdevd-relay'
import type { AiVaultSearchSettings } from '../../../shared/ai-vault/search/ai-vault-search-settings'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { NEPHDEV_LAYOUT_OWNER_IS_MAIN } from '../../../shared/workspace-layout/layout-owner-switch'
import { installNephdevdRelayAndAccount } from '../nephdevd-nephdev-account'
import { installHostDaemonProviderRelayRoute } from '../../provider-relay/host-daemon-provider-relay-route'
import { admitNephdevdProviderRelaySpawn } from '../host-lifecycle/managed-stop/nephdevd-stop-terminal-admission'

/** Before the chat journal opens, so chats kept by the daemon across an nephdevd restart reattach. */
export function installNephdevdDaemonProviderRelayRoute(
  daemonStartup: Promise<unknown>,
  store: Pick<Store, 'getSettings' | 'getBots'>
): boolean {
  return installHostDaemonProviderRelayRoute({
    daemonReady: () => daemonStartup,
    appVersion: getAppEnvironment().getVersion(),
    settings: () => store.getSettings(),
    bots: () => store.getBots(),
    admitSpawn: admitNephdevdProviderRelaySpawn
  })
}

/** Wires store-backed runtime services that nephdevd owns once the runtime is constructed. */
export async function attachNephdevdRuntimeServices(args: {
  runtime: NephdevRuntimeService
  store: Store
  registerCleanup: (cleanup: BackendServiceCleanup) => void
  attachAccounts: () => void
}): Promise<NephdevdRelay> {
  const { runtime, store, registerCleanup } = args
  // Agent detection answers RPC before release reclaim, and must count NephDev's copies then too.
  const { provideManagedAgentDetection } =
    await import('../../runtime/rpc/methods/host-management/managed-copy-detection')
  provideManagedAgentDetection()

  const { installFirstWorkRenameHookSubscription } =
    await import('../../agent-hooks/first-work/first-work-rename-hook-subscription')
  const { firstWorkRenameDeps } =
    await import('../../agent-hooks/first-work/first-work-rename-runtime')
  registerCleanup(installFirstWorkRenameHookSubscription(firstWorkRenameDeps(store, runtime)))
  const { installAgentTurnWorktreeActivity } =
    await import('../../agent-hooks/runtime/agent-turn-worktree-activity')
  registerCleanup(installAgentTurnWorktreeActivity())

  args.attachAccounts()
  // Desktop starts these with its window; without them Folder projects with a .git never upgrade here (#59360).
  const { setRepoRemoteClientNotifier } = await import('../../ipc/repos/repos-changed-notification')
  setRepoRemoteClientNotifier(runtime)
  const { startLazyFolderRepoGitUpgradeWatch, stopLazyFolderRepoGitUpgradeWatch } =
    await import('../../ipc/worktrees/listing/lazy-folder-repo-git-upgrade')
  startLazyFolderRepoGitUpgradeWatch(store, null)
  registerCleanup(stopLazyFolderRepoGitUpgradeWatch)
  const { wireGitHubIssueLinkTitleFill } =
    await import('../../github/workspace-links/github-issue-link-title-wiring')
  registerCleanup(wireGitHubIssueLinkTitleFill(store, runtime))
  // No renderer writes this host's PR cache; served reads fill it for worktree.ps and cleanup (#50758).
  const { installHostPRCache } =
    await import('../../github/pull-requests/refresh/host-pr-cache-backfill')
  installHostPRCache(store, runtime)
  const { installNephdevdEmulatorBridge } = await import('./nephdevd-emulator-bridge')
  installNephdevdEmulatorBridge(runtime, registerCleanup)
  const relay = await installNephdevdRelayAndAccount(runtime, registerCleanup)
  const { configureSharedBotShareClient } =
    await import('../../backend/shared-runtime-construction')
  const appEnv = getAppEnvironment()
  configureSharedBotShareClient(runtime, {
    userDataPath: appEnv.getPath('userData'),
    isPackaged: appEnv.isPackaged()
  })
  // Agents here set Google up through a paired desktop's browser; their key and secret stay here.
  const { installGoogleSetupHostWatch } = await import('../../google/google-setup-host-watch')
  registerCleanup(installGoogleSetupHostWatch(runtime))
  return relay
}

/** Starts session search plus the rule and speech services paired clients read through this host. */
export async function startNephdevdHostSearchAndModels(
  store: Store,
  userDataPath: string
): Promise<{ apply(settings: AiVaultSearchSettings): void; dispose(): void } | null> {
  const { installNephdevdSessionSearchService } = await import('./nephdevd-session-search')
  const { sessionSearchScopeCatalogFromStore } =
    await import('../../ai-vault-search/scope/session-search-store-scope-catalog')
  const sessionSearch = await installNephdevdSessionSearchService({
    userDataPath,
    getSettings: () => store.getSettings(),
    // Workspace/Project scopes resolve through this host's own registrations, read per search.
    getScopeCatalog: () => sessionSearchScopeCatalogFromStore(store, LOCAL_EXECUTION_HOST_ID)
  })
  getAppEnvironment().onWillQuit(() => sessionSearch?.dispose())

  const { startAgentStateRulesLiveUpdates } =
    await import('../../runtime/agent-state-rules/agent-state-rules-live-update')
  startAgentStateRulesLiveUpdates(store, (rules) =>
    console.info(`[nephdevd] agent state rules ${rules.version} (${rules.source})`)
  )
  // Paired phones dictate through this host; keep its model loaded the same way the desktop does.
  const { startSpeechModelWarmup } = await import('../../speech/speech-model-warmup')
  startSpeechModelWarmup(store)
  return sessionSearch
}

export async function repairNephdevdDuplicatePtyPanes(
  store: Store,
  runtime: NephdevRuntimeService
): Promise<void> {
  if (!NEPHDEV_LAYOUT_OWNER_IS_MAIN) {
    return
  }
  const { repairDuplicatePtyPanesOnStart } =
    await import('../../runtime/terminal/identity/moved-pane-owner-rekey')
  // Wait behind earlier writes and persist repair before reconciliation/RPC admission.
  await repairDuplicatePtyPanesOnStart(store, runtime)
}

/** First RPC clients must see a fully published graph. */
export async function publishNephdevdRuntimeGraph(runtime: NephdevRuntimeService): Promise<void> {
  const { publishHeadlessRuntimeGraph } =
    await import('../../runtime/session-graph/headless-runtime-graph')
  publishHeadlessRuntimeGraph(runtime)
  // Only the runtime can identify running shells and install deferred migrated history.
  void runtime.installPendingNephdevdMigrationShellHistory().catch((error: unknown) => {
    console.error('[nephdevd-migration] installing pending shell history failed:', error)
  })
}

export async function startNephdevdManagedRuntimeReleases(runtime: NephdevRuntimeService): Promise<void> {
  const { reclaimManagedRuntimeReleasesAtLaunch, startManagedRuntimeAutoUpdates } =
    await import('../../runtime/rpc/methods/host-management/managed-runtime-install')
  reclaimManagedRuntimeReleasesAtLaunch(runtime)
  startManagedRuntimeAutoUpdates()
}

export function registerNephdevdRuntimeShutdownSteps(
  runtime: NephdevRuntimeService,
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): void {
  // Run after RPC stops; later dismissal records save synchronously until exit.
  registerCleanup(() => runtime.closeNotificationDismissals())
  // Stop recovery retries before final profile flush.
  registerCleanup(() => runtime.stopRestoredMailRedrive())
  registerCleanup(() => runtime.stopLegacyWorkerTerminalRecovery())
}
