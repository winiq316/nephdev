import { startNephdevd } from '../host-runtime/nephdevd-entry'
import process from 'node:process'
import { resolveNephdevdInstallRoot } from '../host-runtime/nephdevd-app-paths'
import { NEPHDEVD_USAGE, parseArgs } from './nephdevd-command-arguments'
import {
  installNephdevdShutdownSignals,
  type NephdevdShutdownTrigger
} from '../host-lifecycle/nephdevd-lifecycle'
import { installNephdevdProcessErrorGuards } from '../host-lifecycle/nephdevd-process-error-guards'
import { installNephdevdStopRequestListeners } from '../host-lifecycle/managed-stop/nephdevd-stop-request-listener'
import { prepareNephdevdManagedStop } from '../host-lifecycle/managed-stop/nephdevd-managed-stop-admission'
import { NEPHDEVD_MANAGED_STOP_PREPARE_DEADLINE_MS } from '../host-lifecycle/managed-stop/nephdevd-stop-deadlines'
import { stopNephdevdAfterStartup } from '../host-lifecycle/nephdevd-stop-after-startup'
import { takeNephdevdSupervisorChannel } from '../host-lifecycle/nephdevd-supervisor-channel'
import { bindNephdevdIdleShutdown } from '../host-lifecycle/idle-exit/nephdevd-managed-idle-exit-host'

export type NephdevdLaunch = {
  /** A supervisor that performs cutovers holds this server's IPC channel. */
  supervisorOwned: boolean
  installRoot: string
  getShutdownTrigger: () => NephdevdShutdownTrigger | null
}

let beforeStart: ((launch: NephdevdLaunch) => Promise<unknown>) | null = null

/**
 * Runs once before the runtime starts, so RPC never serves without it. Nothing registers one in
 * production: the server entry must not reach the updater's code until it is enabled.
 */
export function setNephdevdBeforeStartHook(hook: typeof beforeStart): void {
  beforeStart = hook
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const options = parseArgs(argv)
  if (options.help) {
    console.log(NEPHDEVD_USAGE)
    return
  }
  // A supervised child must be stoppable by its supervisor before it can take the profile.
  const supervisor = takeNephdevdSupervisorChannel()
  if (supervisor.owned && !process.connected) {
    console.error('nephdevd: the supervisor is already gone; not starting')
    process.exit(1)
  }
  await supervisor.armed().catch((error: unknown) => {
    console.error(`nephdevd: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
  const installRoot = resolveNephdevdInstallRoot()
  let shutdownTrigger: NephdevdShutdownTrigger | null = null
  await beforeStart?.({
    supervisorOwned: supervisor.owned,
    installRoot,
    getShutdownTrigger: () => shutdownTrigger
  }).catch((error: unknown) => {
    console.warn('[nephdevd] A launch hook failed; starting without it', error)
  })
  // Fire-and-forget startup work can reject before its first await completes.
  installNephdevdProcessErrorGuards(() => shutdownTrigger)
  const startup = startNephdevd(options)
  const requestShutdown = installNephdevdShutdownSignals(() => stopNephdevdAfterStartup(startup))
  shutdownTrigger = requestShutdown
  const handle = await startup
  // Stop requests must name the runtime/instance established by startup.
  installNephdevdStopRequestListeners(
    (managedStop) =>
      requestShutdown(
        'stop request',
        undefined,
        0,
        managedStop
          ? {
              run: (signal) =>
                prepareNephdevdManagedStop(managedStop, undefined, undefined, undefined, signal),
              deadlineMs: NEPHDEVD_MANAGED_STOP_PREPARE_DEADLINE_MS
            }
          : undefined
      ),
    {
      installRoot,
      managedStop: handle.managedStop
    }
  )
  bindNephdevdIdleShutdown(requestShutdown)
}
