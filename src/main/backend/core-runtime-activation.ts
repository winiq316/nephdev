import type { BackendCoreHost } from './core-runtime'
import type { NephdevdHandle } from '../nephdevd/serve-startup/nephdevd-start-contract'
import type { BackendCoreProfileShutdown } from './core-profile-shutdown'
import { prepareBackendDaemon } from './core-daemon-startup'
import { prepareWorktreeRemovalsForStore } from '../workspaces/removal/worktree-removal-records-load'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  describeNephdevdBindExposure,
  resolveNephdevdBindHost
} from '../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-bind-address'
import {
  startNephdevdAgentSessionRecordStoreOpen,
  stopNephdevdStructuredAgentSessions
} from '../nephdevd/host-lifecycle/nephdevd-lifecycle'
import type { BackendServiceCleanup } from './service-composition'
import { closeRemoteServerUpdater } from '../runtime/hosts/management/remote-server-updater'
import { bindNephdevdStopTerminalAdmission } from '../nephdevd/host-lifecycle/managed-stop/nephdevd-stop-terminal-admission'
import { beginNephdevdIdleExit } from '../nephdevd/host-lifecycle/idle-exit/nephdevd-managed-idle-exit-host'
import {
  nephdevdSchedulersKeepHostBusy,
  startNephdevdSchedulers
} from '../nephdevd/host-runtime/nephdevd-schedulers'
import {
  changedAiVaultSearchSettings,
  type AiVaultSearchSettings
} from '../../shared/ai-vault/search/ai-vault-search-settings'
import { adoptWslHostLoginEnvironmentLogged } from '../nephdevd/host-runtime/nephdevd-wsl-host-login-environment'
import { createNephdevdStartupTimingForHost } from '../nephdevd/diagnostics/nephdevd-startup-timing'
import { restoreNephdevdTerminalAuthority } from '../nephdevd/host-runtime/nephdevd-restored-terminal-authority'
import { installNephdevdFeatureReadiness } from '../runtime/rpc/startup/nephdevd-readiness'
import { isAgentStatusHooksEnabled } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  commitNephdevdCandidateWithHealth,
  nephdevdCandidateUncommitted
} from '../nephdevd/host-lifecycle/nephdevd-supervisor-channel'
import { installNephdevdConnectorHost } from '../nephdevd/nephdevd-nephdev-account'
import {
  attachNephdevdRuntimeServices,
  installNephdevdDaemonProviderRelayRoute,
  publishNephdevdRuntimeGraph,
  registerNephdevdRuntimeShutdownSteps,
  repairNephdevdDuplicatePtyPanes,
  startNephdevdHostSearchAndModels,
  startNephdevdManagedRuntimeReleases
} from '../nephdevd/host-runtime/nephdevd-runtime-attachments'

export async function activateBackendRuntime(
  host: BackendCoreHost,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  profileShutdown: BackendCoreProfileShutdown,
  setObservabilityCleanup: (close: () => Promise<void>) => void
): Promise<Pick<NephdevdHandle, 'readiness'>> {
  const { time: timed, report } = createNephdevdStartupTimingForHost(host.onProgress)
  // Overlap login-shell probing with imports and store startup.
  const loginEnvironment = adoptWslHostLoginEnvironmentLogged()
  const { ready: daemonStartup } = await prepareBackendDaemon(
    loginEnvironment,
    timed,
    registerCleanup
  )
  const { attachSharedRuntimeHostPorts, bindSharedRuntimeAgentHooks, createSharedNephdevRuntime } =
    await import('./shared-runtime-construction')
  const { createNephdevdRuntimeRpcServer } = await import('../nephdevd/host-runtime/nephdevd-runtime-rpc')
  const { registerHeadlessPtyRuntime } = await import('../ipc/pty/register-headless-runtime')
  const { getLocalPtyProvider } = await import('../ipc/pty/provider/registry')
  const { installNephdevdObservability } = await import('../nephdevd/diagnostics/nephdevd-observability')
  setObservabilityCleanup(installNephdevdObservability())
  const { ServeReadinessPublisher } = await import('../server/serve-readiness')
  const { servePublishMode } = await import('../server/serve-pairing-readiness')
  const { buildNephdevdServeReadiness } = await import('../nephdevd/serve-startup/nephdevd-serve-readiness')
  const { createNephdevdProfileStateStartup } =
    await import('../nephdevd/profile-state/nephdevd-profile-state-startup')
  const { daemonOwnsFreshPersistentPtys } =
    await import('../daemon/providers/lifecycle/daemon-provider-state')
  const { resolveDaemonSessionScrollbackRows } =
    await import('../daemon/sessions/daemon-session-scrollback-window')
  const { collectNephdevdHealth } = await import('../nephdevd/diagnostics/nephdevd-health')
  const { agentHookServer } = await import('../agent-hooks/server/agent-hook-server')
  await import('../agent-hooks/installation/managed-agent-hook-controls')
  const { installHookStatusSessionTabsRepublish } =
    await import('../agent-hooks/runtime/hook-status-session-tabs-republish')
  const { startNephdevdAgentHookServer, startNephdevdManagedAgentHooks, stopNephdevdAgentListeners } =
    await import('../nephdevd/host-runtime/nephdevd-managed-agent-hooks')
  const { AgentStatusObservedPaneIdentities, AgentStatusObservedPaneIdentityCapture } =
    await import('../runtime/terminal/identity/agent-status-observed-pane-identity')

  const { disposeWatcherProcessAndWait } =
    await import('../ipc/filesystem/watcher-process/parcel-watcher-process')

  let uninstallHookStatusRepublish = (): void => {}
  let uninstallObservedStatusIdentity = (): void => {}
  // Cleanups run in reverse: RPC, then recovery and watchers, then the final flush; the daemon
  // disconnect, registered above, runs last.
  // Registered first so it runs after every consumer of the orchestration database has stopped: a reclaim
  // commit while one still reads would rebuild its history caches on this thread.
  let returnFreePagesAtStop: (() => Promise<void>) | undefined
  registerCleanup(({ failed }) => (failed ? undefined : returnFreePagesAtStop?.()))
  registerCleanup(() => stopNephdevdAgentListeners(agentHookServer))
  registerCleanup(() => uninstallHookStatusRepublish())
  registerCleanup(() => uninstallObservedStatusIdentity())
  registerCleanup(profileShutdown.finalize)
  registerCleanup(stopNephdevdStructuredAgentSessions)
  registerCleanup(() => disposeWatcherProcessAndWait())
  // An update's download, staging and collection must not outlive the host that started them.
  registerCleanup(closeRemoteServerUpdater)
  const { startNephdevdDesktopPushService } = await import('../nephdevd/host-runtime/nephdevd-desktop-push')

  const runtimeUserDataPath = getAppEnvironment().getPath('userData')
  const { startEventLoopDelayProbe } = await import('../diagnostics/event-loop-delay-probe')
  startEventLoopDelayProbe('nephdevd', runtimeUserDataPath)
  await timed('cli-launcher', () => host.prepareCliLauncher()).catch((error: unknown) => {
    console.warn('[nephdevd] Could not prepare the profile CLI launcher', error)
  })
  const idleExitStartup = beginNephdevdIdleExit(runtimeUserDataPath)
  const { applyNephdevdSessionScannerIdleTimeout } =
    await import('../nephdevd/host-runtime/nephdevd-session-scanner-idle')
  await applyNephdevdSessionScannerIdleTimeout()
  // Initialize sealing before Store load unseals protected settings.
  await timed('secret-store', () => host.prepareSecrets(runtimeUserDataPath))
  const { store: profileStore, authority: profileStateAuthority } = await timed('profile', () =>
    createNephdevdProfileStateStartup(runtimeUserDataPath)
  )
  profileShutdown.store = profileStore
  installNephdevdDaemonProviderRelayRoute(daemonStartup, profileStore)
  const { installNephdevdUsageService } = await import('../nephdevd/host-runtime/nephdevd-usage-service')
  const usageClients = installNephdevdUsageService(profileStore, runtimeUserDataPath, registerCleanup)
  registerCleanup(() => worktreeRemovalLifetime.close())
  await timed('worktree-removals', () => prepareWorktreeRemovalsForStore(profileStore))
  const observedPaneIdentities = new AgentStatusObservedPaneIdentities()
  const observedStatusCapture = new AgentStatusObservedPaneIdentityCapture(observedPaneIdentities)
  uninstallObservedStatusIdentity = agentHookServer.subscribeEnrichedStatus((enriched) =>
    observedStatusCapture.observe(enriched)
  )
  // Subscribe before hooks start so early turns are counted.
  const { startNephdevdStats } = await import('../nephdevd/host-runtime/nephdevd-stats')
  const stats = startNephdevdStats(runtimeUserDataPath, agentHookServer, registerCleanup, profileStore)
  await startNephdevdAgentHookServer(agentHookServer, {
    env: 'production',
    userDataPath: runtimeUserDataPath,
    statusHooksEnabled: isAgentStatusHooksEnabled(profileStore.getSettings()),
    // A candidate that is rejected is restored from a snapshot, so it must accept no agent's work until it commits.
    holdIngress: nephdevdCandidateUncommitted()
  })

  // Reconcile, daemon and runtime all consume this environment.
  await timed('login-env-wait', () => loginEnvironment)
  const managedAgentHooks = startNephdevdManagedAgentHooks(
    profileStore,
    (enabled) => agentHookServer.setStatusHooksEnabled(enabled),
    registerCleanup
  )

  // Boots the chat writer during the daemon wait, after login env; restoration consumes this attempt.
  const { installLegacyJournalRetirementRelay } =
    await import('../native-chat/agent-session-journal/journal-legacy-retirement-relay')
  registerCleanup(installLegacyJournalRetirementRelay())
  const chatJournal = await startNephdevdAgentSessionRecordStoreOpen(profileStore)

  // Install the daemon provider before PTY handlers can route their first call.
  await daemonStartup

  // Runtime constructor callbacks use this index only after it is installed.
  let sessionSearch: { apply(settings: AiVaultSearchSettings): void; dispose(): void } | null = null
  const { nephdevdCodexAccountHomes } =
    await import('../nephdevd/account-launch/nephdevd-codex-account-homes')
  const getSettings = () => profileStore.getSettings()
  const codexAccountHomes = nephdevdCodexAccountHomes(getSettings, registerCleanup)

  // Gates open where each phase finishes today; RPC starts after all of them.
  const featureReadiness = installNephdevdFeatureReadiness()
  const { createNephdevdAccountServices } =
    await import('../nephdevd/account-launch/nephdevd-account-services')
  const accountLaunch = createNephdevdAccountServices({
    store: profileStore,
    setClaudeStatusLineListener: (listener) =>
      agentHookServer.setClaudeStatusLineListener(listener),
    registerCleanup,
    clientCodexHomes: codexAccountHomes
  })
  const { loadAgentSessionClaimSigner } =
    await import('../runtime/agent-session/ownership/agent-session-claim-identity')
  const { createNephdevdPairedEnvironmentOptions } =
    await import('../nephdevd/host-runtime/nephdevd-paired-environment-options')
  const pairedEnvironments = createNephdevdPairedEnvironmentOptions()
  const getAdditionalCodexHomePaths = (): readonly string[] => [
    ...codexAccountHomes.listSessionHomes(),
    ...(accountLaunch?.listCodexSessionHomes() ?? [])
  ]
  const { runtime } = createSharedNephdevRuntime({
    store: profileStore,
    stats,
    agentSessionClaimSigner: loadAgentSessionClaimSigner(runtimeUserDataPath, runtimeUserDataPath),
    agentHookServer,
    observedPaneIdentities,
    legacyStructuredSessionTabIds: chatJournal.open.legacySessionTabIds,
    accounts: {
      getAdditionalAiVaultCodexHomePaths: getAdditionalCodexHomePaths,
      ...accountLaunch?.runtimeDeps
    },
    pairedEnvironments: pairedEnvironments.runtimeOptions,
    ptyHost: {
      canRecoverPersistentLocalPtys: () => daemonOwnsFreshPersistentPtys(),
      headlessTerminalScrollbackRows: resolveDaemonSessionScrollbackRows()
    },
    applySessionSearchSettings: (before, after) => {
      const next = changedAiVaultSearchSettings(before, after)
      if (next) {
        sessionSearch?.apply(next)
      }
    }
  })
  bindNephdevdStopTerminalAdmission(runtime.terminalUpdateAdmission)
  profileShutdown.paneGrids = profileShutdown.paintLedger = runtime
  runtime.beginStructuredAgentSessionStartupOpen(chatJournal.maintenanceAfter, chatJournal.open)
  const relay = await attachNephdevdRuntimeServices({
    runtime,
    store: profileStore,
    registerCleanup,
    attachAccounts: () => accountLaunch?.attachToRuntime(runtime)
  })
  // A headless host dials its own paired servers; one removed by `nephdev environment rm` must stop.
  const { watchRemovedRuntimeEnvironmentTransports } =
    await import('../ipc/runtime-environments/catalog/runtime-environment-removed-transports')
  registerCleanup(watchRemovedRuntimeEnvironmentTransports(runtimeUserDataPath))
  // Restore prior desktop-pushed account selection before automations or CLI launches.
  const { restoreNephdevdHostAccountLaunchEnv } =
    await import('../nephdevd/account-launch/nephdevd-host-account-launch-env-store')
  restoreNephdevdHostAccountLaunchEnv(runtime, runtimeUserDataPath)
  featureReadiness.open('accounts')
  sessionSearch = await startNephdevdHostSearchAndModels(profileStore, runtimeUserDataPath)
  featureReadiness.open('sessionSearch')
  await repairNephdevdDuplicatePtyPanes(profileStore, runtime)

  // Status changes must republish session.tabs to paired clients.
  uninstallHookStatusRepublish = installHookStatusSessionTabsRepublish(
    agentHookServer,
    () => runtime
  )
  registerCleanup(runtime.attachAgentStatusStore(agentHookServer))

  // Headless registration threads Store into persistence; account homes prefer client then host selection.
  // WSL has no host selection and keeps the desktop-prepared environment.
  await registerHeadlessPtyRuntime(
    runtime,
    async (target, launchEnv, context) =>
      (await codexAccountHomes.selectLaunchHome(target, launchEnv, context)) ??
      (accountLaunch ? accountLaunch.prepareCodexHome(target, launchEnv, context) : null),
    () => profileStore.getSettings(),
    accountLaunch?.prepareClaudeAuth,
    profileStore,
    accountLaunch?.prepareCodexSessionResume
  )

  // Recover browser/orchestration authority before clients attach to the runtime graph.
  attachSharedRuntimeHostPorts(runtime, {})

  await restoreNephdevdTerminalAuthority(runtime, timed, featureReadiness)
  runtime.agentTransitions.seedRestoredRows()
  void runtime.sidebarFacts?.reconcileSortStampTiers(getLocalPtyProvider())

  registerNephdevdRuntimeShutdownSteps(runtime, registerCleanup)
  returnFreePagesAtStop = async () => {
    const { maintainOrchestrationDbAtQuit } =
      await import('../runtime/orchestration/db/maintenance/orchestration-db-incremental-conversion')
    await maintainOrchestrationDbAtQuit(runtime, { convert: false })
  }

  // Recovery establishes terminal/dispatch identities before fencing observations.
  observedStatusCapture.attach(runtime)
  bindSharedRuntimeAgentHooks(runtime, agentHookServer, observedPaneIdentities)
  await publishNephdevdRuntimeGraph(runtime)

  const connector = await installNephdevdConnectorHost(runtime, profileStore, registerCleanup)

  const bindHost = resolveNephdevdBindHost(host.options.bind)
  const rpc = createNephdevdRuntimeRpcServer(runtime, runtimeUserDataPath, host.options, bindHost)
  pairedEnvironments.bindRpc(rpc)
  runtime.setAgentSenderPeerKey(() => rpc.getE2EEPublicKey())
  // Stop RPC before cleanup can tear down writers and runtime state.
  registerCleanup(() => rpc.stop())
  await timed('rpc', () => rpc.start())
  // Nothing below may reach a client until a candidate's supervisor has durably committed it.
  const collectHealth = await commitNephdevdCandidateWithHealth(
    () =>
      collectNephdevdHealth(
        getAppEnvironment().getVersion(),
        profileStateAuthority,
        idleExitStartup.previousIdleStop
      ),
    () => ({
      pid: process.pid,
      runtimeId: runtime.getRuntimeId(),
      boundEndpoint: rpc.getWebSocketEndpoint()
    })
  )
  rpc.openCommittedAdmission()
  await agentHookServer.openHeldIngress()
  worktreeRemovalLifetime.resume(() => runtime.finishInterruptedWorktreeRemovals())
  void import('../workspaces/removal/worktree-trash')
    .then(async ({ collectWorktreeTrashSweepRoots, sweepStaleWorktreeTrash }) =>
      sweepStaleWorktreeTrash(
        await collectWorktreeTrashSweepRoots(profileStore.getRepos(), profileStore.getSettings(), {
          signal: worktreeRemovalLifetime.signal
        }),
        { signal: worktreeRemovalLifetime.signal }
      )
    )
    .catch((error) => {
      console.warn('[worktrees] Failed to sweep leftover worktree directories:', error)
    })
  const { automations } = startNephdevdSchedulers(runtime, profileStore, usageClients, registerCleanup)
  connector.connect()
  relay.start(rpc)
  startNephdevdDesktopPushService(runtime, rpc)
  console.error(`[nephdevd] ${describeNephdevdBindExposure(bindHost)}`)

  const readiness = await buildNephdevdServeReadiness({
    options: host.options,
    runtimeId: runtime.getRuntimeId(),
    rpc,
    collectHealth
  })

  await new ServeReadinessPublisher().publish(readiness, servePublishMode(host.options))
  // Background chat-journal maintenance, CI-line watches and runtime release reclaim start once this host is serving.
  chatJournal.serving(runtime)
  await startNephdevdManagedRuntimeReleases(runtime)
  report()
  managedAgentHooks.readinessPublished()

  await idleExitStartup.start({
    rpc,
    agentStates: () => agentHookServer.getStatusSnapshot(),
    hasStagedMigration: () => profileStore.hasStagedNephdevdMigrationCatalog(),
    automationsBusy: () => nephdevdSchedulersKeepHostBusy(runtime, profileStore),
    emulatorsBusy: async () =>
      (await runtime.getEmulatorBridge()?.hasLiveManagedSessions()) ?? false,
    registerCleanup
  })
  host.exposeRuntime?.(runtime, profileStore, { stats, automations, getAdditionalCodexHomePaths })
  return { readiness }
}
