import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import { readNephdevdActivationRecord } from '../activation/nephdevd-activation-record-store'
import { resolveNephdevdRuntimeTarget } from '../lifecycle/nephdevd-runtime-target'
import { LINUX_LIBC_FIRST_PROBE } from '../../node-runtime/linux-libc-probe'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { prepareWindowsNephdevdHost } from '../host-state/nephdevd-windows-host-preparation'
import {
  isWslNephdevdHostTarget,
  type NephdevdHostTarget,
  type NephdevdHostTransport
} from './nephdevd-host-transport'
import {
  decideNephdevdMachineHome,
  nephdevdMachineDataRoot,
  nephdevdMachineHomeDir,
  nephdevdMachineHomeProbeCommand,
  nephdevdMachineOwnershipUnresolvedMessage,
  parseNephdevdMachineHomeProbe
} from '../host-state/nephdevd-machine-home'
import {
  nephdevdMachineClaimCommand,
  readNephdevdMachineClaimAnswer
} from '../host-state/nephdevd-machine-claim-command'
import { execNephdevdRemote, type NephdevdRemoteExecTarget } from './nephdevd-remote-runtime-control'
import { readRemoteHomeCommand } from '../../ssh/remote-exec/ssh-remote-commands'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  normalizeRemoteHome,
  validateRemoteHome,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { detectRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform-detection'
import { NephdevdHostUnsupportedError } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import { rememberSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'

/** Default SSH generic retains compatibility with lifecycle consumers requiring SSH-only fields. */
export type NephdevdRemoteContext<Target extends NephdevdHostTarget = SshTarget> = {
  activationRecord: NephdevdActivationRecord
  /** Select a compatible runtime when host glibc is below the default pin's floor. */
  serverTarget: NodeRuntimeTarget
  connection: NephdevdHostTransport
  host: RemoteHostPlatform
  /** Login or machine-specific home for shared-home isolation; userDataDir must follow the same owner. */
  remoteHome: string
  target: Target
  userDataDir: string
}

export async function resolveNephdevdRemoteContext<Target extends NephdevdHostTarget = SshTarget>(
  target: Target,
  connection: NephdevdHostTransport,
  signal?: AbortSignal,
  detectedHost?: RemoteHostPlatform,
  /**
   * Facts the caller already read on this host. `loginHome` serves only login-home placement;
   * `firstLibcProbeOutput` answers the libc probe's first command, whose fallbacks still run.
   */
  known: {
    loginHome?: string
    firstLibcProbeOutput?: string
    /** Replaces the plain activation record read; WSL reads its connect snapshot here. */
    readActivationRecord?: (
      target: NephdevdRemoteExecTarget & { remoteHome: string; userDataDir: string }
    ) => Promise<NephdevdActivationRecord>
  } = {}
): Promise<NephdevdRemoteContext<Target>> {
  const host = detectedHost ?? (await detectRemoteHostPlatform(connection, { signal }))
  if (!host) {
    throw new NephdevdHostUnsupportedError(
      isWslNephdevdHostTarget(target)
        ? 'NephDev’s server doesn’t support this WSL distro’s platform. Use an x64 or arm64 Linux distro.'
        : 'NephDev’s server doesn’t support this SSH host’s platform.'
    )
  }
  const remote = { conn: connection, host, signal }
  const { nephdevdHome: remoteHome, userDataDir } = await resolveNephdevdMachineHome(
    remote,
    !isWslNephdevdHostTarget(target),
    known.loginHome
  )
  let firstLibcProbeOutput = known.firstLibcProbeOutput
  const serverTarget = await resolveNephdevdRuntimeTarget({
    conn: connection,
    host,
    signal,
    ...(firstLibcProbeOutput === undefined
      ? {}
      : {
          exec: async (command: string) => {
            if (command === LINUX_LIBC_FIRST_PROBE && firstLibcProbeOutput !== undefined) {
              const output = firstLibcProbeOutput
              firstLibcProbeOutput = undefined
              return output
            }
            // The fallbacks run exactly as the default exec would.
            return execCommand(connection, command, { signal })
          }
        })
  })
  if (!isWslNephdevdHostTarget(target)) {
    rememberSshHostPlatform(target.id, host, serverTarget)
  }
  if (isWindowsRemoteHost(host)) {
    // Prepare pinned Node before even reading activation state on Windows.
    await prepareWindowsNephdevdHost({
      conn: connection,
      host,
      remoteHome,
      serverTarget,
      signal
    })
  }
  const activationRecord = await (known.readActivationRecord ?? readNephdevdActivationRecord)({
    ...remote,
    remoteHome,
    userDataDir
  })
  return {
    activationRecord,
    serverTarget,
    connection,
    host,
    remoteHome,
    target,
    userDataDir
  }
}

/** Resolve per-machine state for shared POSIX homes; Windows and WSL retain login-home placement. */
export async function resolveNephdevdMachineHome(
  remote: NephdevdRemoteExecTarget,
  keyByMachine: boolean,
  knownLoginHome?: string
): Promise<{ loginHome: string; nephdevdHome: string; userDataDir: string }> {
  const { host } = remote
  if (!keyByMachine || isWindowsRemoteHost(host)) {
    const loginHome = normalizeRemoteHome(
      knownLoginHome ?? (await execNephdevdRemote(remote, readRemoteHomeCommand(host))),
      host
    )
    if (!validateRemoteHome(loginHome, host)) {
      throw new Error(`Remote home is not a valid path: ${loginHome.slice(0, 100)}`)
    }
    return {
      loginHome,
      nephdevdHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.nephdev')
    }
  }
  const probe = parseNephdevdMachineHomeProbe(
    await execNephdevdRemote(remote, nephdevdMachineHomeProbeCommand(host)),
    host
  )
  const { loginHome } = probe
  let decision = decideNephdevdMachineHome(probe, host)
  if (decision.kind === 'unresolved') {
    throw new Error(
      nephdevdMachineOwnershipUnresolvedMessage(
        decision.machineKey,
        probe.identity?.hostname ?? null,
        decision.cause
      )
    )
  }
  if (decision.kind === 'claim') {
    const won = readNephdevdMachineClaimAnswer(
      await execNephdevdRemote(remote, nephdevdMachineClaimCommand(host, loginHome, decision.machineKey))
    )
    if (won.state !== 'present') {
      throw new Error(won.message)
    }
    decision =
      won.machineKey === decision.machineKey
        ? { kind: 'login-home' }
        : { kind: 'machine-home', machineKey: decision.machineKey }
  }
  if (decision.kind === 'login-home') {
    return {
      loginHome,
      nephdevdHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.nephdev')
    }
  }
  const nephdevdHome = nephdevdMachineHomeDir(host, loginHome, decision.machineKey)
  await execNephdevdRemote(remote, `umask 077; mkdir -p ${quotePosixShell(nephdevdHome)}`)
  return {
    loginHome,
    nephdevdHome,
    userDataDir: nephdevdMachineDataRoot(host, loginHome, decision.machineKey)
  }
}
