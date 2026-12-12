import { randomUUID } from 'node:crypto'
import { NEPHDEVD_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-node-runtime-identity'
import { NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { NEPHDEVD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-executable'
import {
  NEPHDEVD_PROFILE_PREFLIGHT_FLAG,
  NEPHDEVD_PROFILE_PREFLIGHT_TIMEOUT_MS,
  NEPHDEVD_RECORD_STARTUP_QUALIFICATION_ENV,
  parseNephdevdProfilePreflight,
  type NephdevdPreflightRuntimeIdentity,
  type NephdevdProfilePreflightResponse
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-profile-preflight'
import { assertPosixNephdevdHost } from './nephdevd-remote-host-support'
import {
  nephdevdWindowsNodeCommandLine,
  nephdevdWindowsSlotOpCommand,
  readNephdevdWindowsEncodedAnswer
} from './nephdevd-remote-windows-node'
import { readWindowsNephdevdSlotEntry } from './nephdevd-remote-launch-windows'
import { NEPHDEVD_WINDOWS_RUNTIME_MARKER } from '../host-state/nephdevd-windows-host-script'
import { nephdevdNodeSlotRuntimeCommand, selectNephdevdSlotEntryCommand } from './nephdevd-remote-runtime'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from '../../ssh/system-transport/system-ssh-operation-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import type { NephdevdHostTransport } from './nephdevd-host-transport'

/** The preflight timed out or lost its channel before the host answered, so it proves nothing about the host. */
export class NephdevdPreflightUnansweredError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause })
    this.name = 'NephdevdPreflightUnansweredError'
  }
}

export function nephdevdProfilePreflightCommand(
  host: RemoteHostPlatform,
  directory: string,
  nonce: string,
  probeDaemonsUnder?: string,
  recordStartupQualification = false
): string {
  assertPosixNephdevdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, NEPHDEVD_STANDALONE_POSIX_EXECUTABLE)
  )
  // New candidates use either a standalone binary or pinned Node; host Node fallback could mask an incomplete slot.
  const marker = quotePosixShell(
    joinRemotePath(host, directory, NEPHDEVD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const launch = [
    'NEPHDEV_BACKGROUND_LAUNCH=1',
    ...(recordStartupQualification ? [`${NEPHDEVD_RECORD_STARTUP_QUALIFICATION_ENV}=1`] : []),
    '"$nephdevd_runtime"',
    '${nephdevd_entry:+"$nephdevd_entry"}',
    NEPHDEVD_PROFILE_PREFLIGHT_FLAG,
    quotePosixShell(nonce),
    ...(probeDaemonsUnder === undefined ? [] : [quotePosixShell(probeDaemonsUnder)])
  ].join(' ')
  return (
    `if [ -x ${standalone} ]; then nephdevd_runtime=${standalone}; nephdevd_entry=; ` +
    `elif [ -e ${marker} ]; then ${nephdevdNodeSlotRuntimeCommand(host, directory)}${selectNephdevdSlotEntryCommand(host, directory)}; ` +
    `else exit 78; fi; unset BUN_BE_BUN BUN_OPTIONS; ${launch}`
  )
}

/** Qualify the candidate; given the served data root, it also names the daemon generations alive there. */
export async function preflightInstalledNephdevd(options: {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  remoteInstallDir: string
  probeDaemonsUnder?: string
  /** POSIX only: the candidate records its startup qualification once its full check passes. */
  recordStartupQualification?: boolean
  fullVersion: string
  /** Override for cross-version updates whose bundled Node differs from the running build's pin. */
  expectedRuntimeIdentity?: NephdevdPreflightRuntimeIdentity
  signal?: AbortSignal
}): Promise<NephdevdProfilePreflightResponse> {
  const nonce = randomUUID()
  const command = isWindowsRemoteHost(options.host)
    ? await windowsNephdevdProfilePreflightCommand(options, nonce)
    : nephdevdProfilePreflightCommand(
        options.host,
        options.remoteInstallDir,
        nonce,
        options.probeDaemonsUnder,
        options.recordStartupQualification
      )
  const output = await execPreflightCommand(options.conn, command, {
    signal: options.signal,
    timeoutMs: NEPHDEVD_PROFILE_PREFLIGHT_TIMEOUT_MS,
    wrapCommand: !isWindowsRemoteHost(options.host)
  })
  return parseNephdevdProfilePreflight(
    output,
    nonce,
    options.expectedRuntimeIdentity ?? [
      NEPHDEVD_NODE_RUNTIME_IDENTITY,
      { runtime: 'bun', runtimeVersion: '*' }
    ],
    options.fullVersion
  )
}

async function execPreflightCommand(
  conn: NephdevdHostTransport,
  command: string,
  options: NonNullable<Parameters<typeof execCommand>[2]>
): Promise<string> {
  const systemSsh = conn.usesSystemSshTransport?.() === true
  try {
    return await execCommand(conn, command, options)
  } catch (error) {
    // Only the remote command's own exit is the host's answer; OpenSSH exits 255 for itself.
    const hostExited =
      isSshCommandExitError(error) &&
      !(systemSsh && error.exitCode === SYSTEM_SSH_TRANSPORT_EXIT_CODE)
    if (hostExited || options.signal?.aborted) {
      throw error
    }
    throw new NephdevdPreflightUnansweredError(error)
  }
}

// Windows uses plain argv; nephdevd opens no window and needs no background-launch environment.
async function windowsNephdevdProfilePreflightCommand(
  options: {
    conn: NephdevdHostTransport
    host: RemoteHostPlatform
    remoteInstallDir: string
    probeDaemonsUnder?: string
    signal?: AbortSignal
  },
  nonce: string
): Promise<string> {
  const { host, remoteInstallDir } = options
  const slotAnswer = await execPreflightCommand(
    options.conn,
    nephdevdWindowsSlotOpCommand(host, remoteInstallDir, 'slot-runtime', [remoteInstallDir]),
    { signal: options.signal, wrapCommand: false }
  )
  const runtime = readNephdevdWindowsEncodedAnswer(slotAnswer, NEPHDEVD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this nephdevd slot needs.')
  }
  const slotEntry = readWindowsNephdevdSlotEntry(slotAnswer, host, remoteInstallDir)
  return nephdevdWindowsNodeCommandLine(runtime, [
    ...(slotEntry ? [slotEntry] : []),
    NEPHDEVD_PROFILE_PREFLIGHT_FLAG,
    nonce,
    ...(options.probeDaemonsUnder === undefined ? [] : [options.probeDaemonsUnder])
  ])
}
