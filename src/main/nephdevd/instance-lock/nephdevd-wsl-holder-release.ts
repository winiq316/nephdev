/**
 * Lets a WSL distro stop once its nephdevd idle-stops with nothing left to keep (R40). The desktop's
 * holder keeps the distro up; it reads this request and ends after nephdevd's pid exits.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { NEPHDEVD_WSL_HOLDER_RELEASE_FILENAME } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-idle-exit'
import { writeSecureFile } from '../../../shared/secure-storage/secure-file'
import { NEPHDEVD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-server-launch-env'
import type { NephdevdDaemonRetirement } from '../daemon/nephdevd-daemon-retirement'

export function nephdevdWslHolderReleasePath(userDataPath: string): string {
  return join(userDataPath, NEPHDEVD_WSL_HOLDER_RELEASE_FILENAME)
}

/**
 * Only a WSL-host launch has a holder, and only a daemon that proved itself empty and left shows
 * no terminal would die with the distro. Why the launch marker: a setsid'd nephdevd may lack WSL_DISTRO_NAME.
 */
export function idleStopMayReleaseWslHolder(
  env: NodeJS.ProcessEnv,
  daemon: NephdevdDaemonRetirement
): boolean {
  return env[NEPHDEVD_WSL_HOST_ENV] === '1' && daemon.retirement === 'retired'
}

export function requestNephdevdWslHolderRelease(userDataPath: string, pid = process.pid): void {
  writeSecureFile(nephdevdWslHolderReleasePath(userDataPath), `${pid}\n`)
}

/**
 * A starting nephdevd may be given work, so any earlier request no longer stands. WSL-host launches
 * only; never throws, so a locked or unwritable data root cannot fail a start or a stop.
 */
export function withdrawNephdevdWslHolderRelease(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): void {
  if (env[NEPHDEVD_WSL_HOST_ENV] !== '1') {
    return
  }
  try {
    rmSync(nephdevdWslHolderReleasePath(userDataPath), { force: true })
  } catch (error) {
    console.error('[nephdevd] could not withdraw the WSL holder release request:', error)
  }
}
