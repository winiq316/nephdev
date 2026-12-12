import { once } from 'node:events'
import { spawnProcess } from '@nephdev/process-host'
import type { PipedProcessSpawner } from '@nephdev/process-host/process-spec'
import { buildWslExecArgs } from '../../../shared/shell/wsl/wsl-login-shell-command'
import {
  commandLineLength,
  MAX_COMMAND_LINE_CHARS
} from '../../../shared/shell/launch/windows-command-line-budget'
import type { NephdevdHostTransport } from '../../managed-server/install/nephdevd-host-transport'
import type { RemoteCommandChannel } from '../../managed-server/install/remote-install-transport'
import {
  createSshOperationAbortError,
  type SshExecOptions
} from '../../ssh/connection/ssh-exec-options'
import { writeStringViaExecStdin } from '../../ssh/file-transfer/ssh-exec-stdin-file-transfer'
import { resolveWslInteropSpawnCwd } from '../execution/wsl-interop-spawn-directory'
import { wrapWslCommandProcess } from '../execution/wsl-command-channel'
import { WSL_COMMAND_LOOP_ARGV0, WSL_COMMAND_LOOP_SCRIPT } from '../execution/wsl-command-loop'
import { createWslCommandLoopPool } from '../execution/wsl-command-loop-pool'
import { uploadDirectoryIntoWsl, wslGuestSourcePath } from '../filesystem/wsl-directory-upload'
import { resolveWslExecutablePath } from '../execution/wsl-executable-path'
import { noteWslDistroLaunched } from '../discovery/wsl-background-distro-gate'
import { readWslDistroRegistryIdShared } from '../discovery/wsl-distro-registry-id'
import { NEPHDEVD_WSL_DISTRO_GUID_ENV } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-server-launch-env'
import {
  NEPHDEVD_IDLE_TIMEOUT_ENV,
  WSL_NEPHDEVD_IDLE_EXIT_TIMEOUT_MS
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-idle-exit'
import type { WslNephdevdHostTarget } from './wsl-nephdevd-host-target'
import { pinnedWslHostLinuxUser } from './wsl-nephdevd-host-user'

export type WslNephdevdHostTransport = NephdevdHostTransport & {
  getTarget(): WslNephdevdHostTarget
  /** Ends the idle command loops now instead of after their idle timeout. */
  dispose(): void
}

type WslNephdevdHostTransportOptions = {
  target: WslNephdevdHostTarget
  /** Test seam; production spawns through process-host. */
  spawn?: PipedProcessSpawner
  /** Default tar beat /mnt copy on win-lowspec (0.97s vs 1.6s/20MB); guest-mount opts into direct reads when visible. */
  uploadSource?: 'tar' | 'guest-mount'
  /** Test seam: false runs every command on its own wsl.exe. */
  commandLoops?: boolean
  /** Test seam; production shares the deploy's own registry read (no extra reg.exe). */
  readDistroRegistryId?: (distro: string) => Promise<string | null>
  /** Overrides the host's pinned account; null runs as the distro's default user. */
  user?: string | null
  /** Once aborted, no wsl.exe starts and running ones end, so a late step can't boot a stopped distro. */
  signal?: AbortSignal
}

/** Reuse loops for stdin-free probes; stdin consumers get dedicated wsl.exe children. WSL is a Linux host without SFTP, so transfers use exec. */
export function createWslNephdevdHostTransport(
  options: WslNephdevdHostTransportOptions
): WslNephdevdHostTransport {
  const spawn = options.spawn ?? spawnProcess
  const { target } = options
  const spawnWsl = (shellArgs: string[]) => {
    const program = resolveWslExecutablePath()
    const args = buildWslExecArgs(target.distro, shellArgs, {
      user:
        options.user === null ? undefined : (options.user ?? pinnedWslHostLinuxUser(target.distro))
    })
    if (commandLineLength([program, ...args]) > MAX_COMMAND_LINE_CHARS) {
      throw new Error('WSL command exceeds the Windows command-line limit')
    }
    const child = spawn({
      program,
      args,
      cwd: resolveWslInteropSpawnCwd(),
      // Request UTF-8 for wsl.exe's own errors; default is UTF-16LE.
      env: { ...process.env, WSL_UTF8: '1' }
    })
    // Any launch starts the distro, so an older "stopped" read no longer answers: a user act's
    // connect is never refused its own bridges by the read taken before it booted the distro.
    noteWslDistroLaunched(target.distro)
    return child
  }
  const loops =
    options.commandLoops === false
      ? null
      : createWslCommandLoopPool({
          spawnLoop: (marker) =>
            spawnWsl(['sh', '-c', WSL_COMMAND_LOOP_SCRIPT, WSL_COMMAND_LOOP_ARGV0, marker])
        })
  // A fence runs before every guest command of a derived transport; the loops stay shared.
  const build = (fence: string | null): WslNephdevdHostTransport => {
    const fenced = (command: string): string => (fence ? `${fence} ${command}` : command)
    const transport: WslNephdevdHostTransport = {
      // wrapCommand is SSH-only; WSL starts sh directly without a login shell.
      async exec(command: string, execOptions?: SshExecOptions): Promise<RemoteCommandChannel> {
        if (execOptions?.signal?.aborted || options.signal?.aborted) {
          throw createSshOperationAbortError()
        }
        const child = spawnWsl(['sh', '-c', fenced(command)])
        const channel = wrapWslCommandProcess(child)
        const endOnAbort = (): void => {
          channel.destroy(createSshOperationAbortError())
        }
        options.signal?.addEventListener('abort', endOnAbort, { once: true })
        channel.once('close', () => options.signal?.removeEventListener('abort', endOnAbort))
        // Reject spawn failure while opening the channel, matching SSH, rather than as a later stream error.
        const spawnError = (error: Error): void => {
          channel.destroy(error)
        }
        channel.on('error', spawnError)
        try {
          await once(child, 'spawn')
        } finally {
          channel.off('error', spawnError)
        }
        return channel
      },
      async execWithClosedStdin(command, execOptions) {
        return (
          (await loops?.run(fenced(command), execOptions?.signal)) ??
          transport.exec(command, execOptions)
        )
      },
      // The base transport owns the loops; a fenced one shares them.
      dispose: () => (fence ? undefined : loops?.dispose()),
      withCommandFence: (next) => build(next),
      // Without systemd, nohup children die with wsl.exe; launch nephdevd in a new session.
      nephdevdLaunchDetach: 'setsid',
      // D1b-2: bind launches to the registration the guest cannot read itself.
      // An idle nephdevd alone keeps the distro running, so it exits sooner here than on SSH.
      nephdevdLaunchEnv: async () => {
        const id = await (options.readDistroRegistryId ?? readWslDistroRegistryIdShared)(
          target.distro
        )
        return [
          ...(id ? [[NEPHDEVD_WSL_DISTRO_GUID_ENV, id] as const] : []),
          [NEPHDEVD_IDLE_TIMEOUT_ENV, String(WSL_NEPHDEVD_IDLE_EXIT_TIMEOUT_MS)]
        ]
      },
      usesSystemSshTransport: () => false,
      // One transport, one wsl.exe lane: nothing underneath is ever replaced.
      getConnectGeneration: () => 0,
      getTarget: () => target,
      writeFile: (remotePath, contents, fileOptions) =>
        writeStringViaExecStdin(transport, remotePath, contents, { signal: fileOptions?.signal }),
      uploadDirectory: (localDir, remoteDir, fileOptions) =>
        uploadDirectoryIntoWsl(
          transport,
          localDir,
          options.uploadSource === 'guest-mount'
            ? wslGuestSourcePath(localDir, target.distro)
            : null,
          remoteDir,
          { signal: fileOptions?.signal }
        )
    }
    return transport
  }
  return build(null)
}
