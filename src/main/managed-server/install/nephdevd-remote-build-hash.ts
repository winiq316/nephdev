import { NEPHDEVD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { NEPHDEVD_BUILD_HASH_FILENAME } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-build-identity'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { execNephdevdRemote, type NephdevdRemoteExecTarget } from './nephdevd-remote-runtime-control'
import { nephdevdWindowsSlotOpCommand } from './nephdevd-remote-windows-node'
import { NEPHDEVD_BUILD_HASH_MARKER as BUILD_HASH_MARKER } from '../host-state/nephdevd-windows-host-script'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export async function readRemoteNephdevdBuildHash(
  target: NephdevdRemoteExecTarget,
  remoteInstallDir: string
): Promise<string> {
  const output = await execNephdevdRemote(
    target,
    remoteNephdevdBuildHashCommand(target.host, remoteInstallDir)
  )
  const match = output.match(new RegExp(`${BUILD_HASH_MARKER}\\s+([a-fA-F0-9]{16})`, 'u'))
  if (!match?.[1]) {
    throw new Error('Could not verify the installed nephdevd build hash.')
  }
  return match[1].toLowerCase()
}

export function remoteNephdevdBuildHashCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return nephdevdWindowsSlotOpCommand(host, remoteInstallDir, 'build-hash', [
      joinRemotePath(host, remoteInstallDir, NEPHDEVD_LAUNCHER_FILENAME)
    ])
  }
  const buildHashPath = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_BUILD_HASH_FILENAME)
  )
  const standalonePath = quotePosixShell(joinRemotePath(host, remoteInstallDir, 'nephdevd'))
  const path = quotePosixShell(joinRemotePath(host, remoteInstallDir, NEPHDEVD_LAUNCHER_FILENAME))
  // Prefer precomputed `.build-hash` for standalone Bun slots (avoids hashing a ~95 MB binary over SSH);
  // fall back to sha256sum/shasum on the launcher or standalone executable.
  return [
    `if [ -f ${standalonePath} ] && [ -r ${buildHashPath} ]; then`,
    `nephdev_hash=$(tr -d '\\r\\n' < ${buildHashPath});`,
    `case "$nephdev_hash" in [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) printf '%s %s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$nephdev_hash"; exit 0;; esac; fi;`,
    `if [ -f ${standalonePath} ] && [ -r ${standalonePath} ]; then nephdev_target=${standalonePath};`,
    `elif [ -f ${path} ] && [ -r ${path} ]; then nephdev_target=${path}; else exit 1; fi;`,
    `nephdev_hash=$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$nephdev_target" | awk '{print $1}';`,
    `elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$nephdev_target" | awk '{print $1}'; fi);`,
    `case "$nephdev_hash" in [0-9a-fA-F][0-9a-fA-F]*) printf '%s %.16s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$nephdev_hash";; esac`
  ].join(' ')
}
