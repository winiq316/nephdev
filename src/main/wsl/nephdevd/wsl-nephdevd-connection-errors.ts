import type { WslRunningDistrosRead } from '../discovery/wsl-background-distro-gate'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslNephdevdLaunch } from './wsl-nephdevd-launch-contract'
import { confirmsRunning } from './wsl-nephdevd-liveness-evidence'

type WslNephdevdDeferredLaunch = Extract<WslNephdevdLaunch, { outcome: 'deferred' }>

/** nephdevd installed an update it may not activate yet (live terminals); nothing is listening. */
export class WslNephdevdLaunchDeferredError extends Error {
  constructor(readonly launch: WslNephdevdDeferredLaunch) {
    super(launch.reason)
    this.name = 'WslNephdevdLaunchDeferredError'
  }
}

/** A no-boot reconnect found the distro not confirmed running, so nothing was started. */
export class WslDistroNotRunningError extends Error {
  constructor(distro: string) {
    super(
      `The WSL distro ${distro} isn’t running, so NephDev didn’t start it for a background request.`
    )
    this.name = 'WslDistroNotRunningError'
  }
}

/** A no-boot gate couldn't read WSL's running list: nothing was started, and the verdict is open. */
export class WslDistroUnverifiableConnectError extends Error {
  constructor(distro: string) {
    super(
      `WSL didn’t answer whether ${distro} is running, so NephDev didn’t start anything there yet.`
    )
    this.name = 'WslDistroUnverifiableConnectError'
  }
}

/** True only for a confirmed running read; an unreadable list throws, never reading as "not running". */
export function requireConfirmedRunning(running: WslRunningDistrosRead, distro: string): boolean {
  if (running.status !== 'confirmed') {
    throw new WslDistroUnverifiableConnectError(distro)
  }
  return confirmsRunning(running, wslDistroHolderKey(distro))
}

export class WslNephdevdConnectionSupersededError extends Error {
  constructor(distro: string) {
    super(`The connection to the WSL distro ${distro} was closed while it was being opened.`)
    this.name = 'WslNephdevdConnectionSupersededError'
  }
}

/** A no-boot connect re-reads the running list just before anything spawns in the distro. */
export async function assertWslDistroMayStart(
  distro: string,
  requireRunning: ((distro: string) => Promise<boolean>) | undefined,
  isCurrent: () => boolean
): Promise<void> {
  if (!requireRunning) {
    return
  }
  const running = await requireRunning(distro)
  // A close during the read supersedes this connect before it deploys anything.
  if (!isCurrent()) {
    throw new WslNephdevdConnectionSupersededError(distro)
  }
  if (!running) {
    throw new WslDistroNotRunningError(distro)
  }
}

/** A launch connect (#49559) found no server installed: only the user's own Connect installs one. */
export class WslNephdevdNotInstalledError extends Error {
  constructor(distro: string) {
    super(`NephDev's server isn't installed in ${distro}; connect it to install it.`)
    this.name = 'WslNephdevdNotInstalledError'
  }
}

/**
 * Joins a connect already in flight. A joiner that may install must not inherit the launch
 * connect's install refusal: once that refusal lands, it runs its own connect instead.
 */
export function joinUnlessRefused<T>(
  pending: Promise<T>,
  { requireInstalled }: { requireInstalled?: boolean },
  connectOwn: () => Promise<T>
): Promise<T> {
  return requireInstalled
    ? pending
    : pending.catch((error: unknown) => {
        if (error instanceof WslNephdevdNotInstalledError) {
          return connectOwn()
        }
        throw error
      })
}

/** A no-boot gate refused before anything spawned: stopped, or the running list was unreadable. */
export function isNoBootRefusal(error: unknown): boolean {
  return (
    error instanceof WslDistroNotRunningError || error instanceof WslDistroUnverifiableConnectError
  )
}

/** Failures the connection's status must not report as `failed`: liveness owns those verdicts. */
export function isQuietConnectFailure(error: unknown): boolean {
  return (
    error instanceof WslNephdevdConnectionSupersededError ||
    error instanceof WslNephdevdNotInstalledError ||
    isNoBootRefusal(error)
  )
}
