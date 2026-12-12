import { once } from 'node:events'
import { homedir } from 'node:os'
import { app, ipcMain, shell } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { spawnDetachedWithoutInheritance } from '@nephdev/process-host/isolated-detached-spawn'
import {
  NEPHDEV_UNINSTALL_STEPS,
  type NephdevUninstallFinishAction,
  type NephdevUninstallPlan,
  type NephdevUninstallRunStepArgs
} from '../../shared/uninstall/nephdev-uninstall-types'
import { getClaudeAgentViewService } from '../claude/agent-view/agent-view-service'
import type { Store } from '../persistence/loading-store/store'
import { getLinuxRootPackageType } from '../updater/linux-package/linux-update-package-type'
import {
  findWindowsUninstaller,
  resolveNephdevInstallIdentity
} from '../uninstall/nephdev-install-identity'
import {
  buildNephdevUninstallPlan,
  runNephdevUninstallStep,
  type NephdevUninstallHost
} from '../uninstall/nephdev-uninstall-cleanup'
import {
  listNephdevUninstallSshHosts,
  removeNephdevUninstallSshHostHooks
} from '../uninstall/nephdev-uninstall-ssh-hosts'
import { stopTerminalDaemonsForUninstall } from '../daemon/providers/lifecycle/daemon-uninstall-shutdown'
import { isLocalTerminalDaemonLive } from '../daemon/launch/local-terminal-daemon-stop'
import { readLocalCliInstallStatus, removeLocalCliRegistration } from './cli'

async function createHost(store: Store): Promise<NephdevUninstallHost> {
  const userDataPath = app.getPath('userData')
  return {
    platform: process.platform,
    homeDir: homedir(),
    userDataPath,
    uid: process.getuid?.() ?? 0,
    identity: await resolveNephdevInstallIdentity({
      platform: process.platform,
      isPackaged: app.isPackaged,
      exePath: app.getPath('exe'),
      homeDir: homedir(),
      env: process.env,
      linuxPackageType: process.platform === 'linux' ? getLinuxRootPackageType() : null
    }),
    disableAgentStatusHooks: async () => {
      await store.updateSettingsAndFlush(
        { agentStatusHooksEnabled: false },
        { notifyListeners: true }
      )
      // Settle the agent-view disable so it can't rewrite the marker after cleanup deletes it.
      await getClaudeAgentViewService().reconcile(store.getSettings())
    },
    launchSettings: store.getSettings(),
    getCliStatus: readLocalCliInstallStatus,
    removeCli: removeLocalCliRegistration,
    listHosts: () => listNephdevUninstallSshHosts(userDataPath),
    removeHostHooks: (hostId) => removeNephdevUninstallSshHostHooks(userDataPath, hostId),
    isTerminalDaemonLive: () => isLocalTerminalDaemonLive(userDataPath),
    stopTerminalDaemon: () => stopTerminalDaemonsForUninstall(userDataPath)
  }
}

async function openWindowsUninstaller(appPath: string | null): Promise<void> {
  const uninstaller =
    process.platform === 'win32' && appPath ? await findWindowsUninstaller(appPath) : null
  if (!appPath || !uninstaller) {
    throw new Error('The NephDev uninstaller was not found.')
  }
  const child = spawnDetachedWithoutInheritance({ program: uninstaller, args: [], cwd: appPath })
  child.unref()
  // Quit only once it starts; a refused launch rejects to Settings' error toast.
  await once(child, 'spawn')
}

export function registerNephdevUninstallHandlers(
  store: Store,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  // Steps update the plan the renderer last read, so retries keep earlier results.
  let current: NephdevUninstallPlan | null = null

  ipc.handle('nephdevUninstall:getPlan', async (): Promise<NephdevUninstallPlan> => {
    current = await buildNephdevUninstallPlan(await createHost(store))
    return current
  })

  ipc.handle(
    'nephdevUninstall:runStep',
    async (_event, args: NephdevUninstallRunStepArgs): Promise<NephdevUninstallPlan> => {
      if (!NEPHDEV_UNINSTALL_STEPS.includes(args?.step)) {
        throw new Error(`Unknown uninstall step: ${String(args?.step)}`)
      }
      const only = Array.isArray(args.only)
        ? args.only.filter((id): id is string => typeof id === 'string')
        : undefined
      const host = await createHost(store)
      current = await runNephdevUninstallStep(
        current ?? (await buildNephdevUninstallPlan(host)),
        args.step,
        host,
        only
      )
      return current
    }
  )

  ipc.handle(
    'nephdevUninstall:finish',
    async (_event, action: NephdevUninstallFinishAction): Promise<void> => {
      const appPath = current?.appPath ?? (await createHost(store)).identity.appPath
      if (action === 'reveal-app') {
        if (appPath) {
          shell.showItemInFolder(appPath)
        }
        return
      }
      if (action === 'open-windows-uninstaller') {
        await openWindowsUninstaller(appPath)
        app.quit()
        return
      }
      if (action === 'quit') {
        app.quit()
      }
    }
  )
}
