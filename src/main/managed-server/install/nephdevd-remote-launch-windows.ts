// Win32-OpenSSH kills session jobs; require native breakaway without WMI/PowerShell, then record PID plus creation time.
import {
  NEPHDEVD_WINDOWS_BREAKAWAY_CONTRACT,
  parseWindowsBreakawayLaunchReport,
  WINDOWS_BREAKAWAY_ENV_FLAG,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG,
  WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
  WINDOWS_BREAKAWAY_STDERR_FLAG,
  WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
  WINDOWS_BREAKAWAY_STDOUT_FLAG
} from '../../../shared/remote-runtime/nephdevd-lifecycle/windows-breakaway-launch'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  nephdevdWindowsNodeCommandLine,
  nephdevdWindowsSlotOpCommand,
  readNephdevdWindowsEncodedAnswer
} from './nephdevd-remote-windows-node'
import {
  NEPHDEVD_WINDOWS_ENTRY_MARKER,
  NEPHDEVD_WINDOWS_RUNTIME_MARKER
} from '../host-state/nephdevd-windows-host-script'
import {
  NEPHDEVD_LOG_FILENAME,
  NEPHDEVD_READINESS_FILENAME,
  NEPHDEVD_WINDOWS_PROCESS_FILENAME
} from './nephdevd-remote-host-support'
import { nephdevdManagedLaunchEnv, type NephdevdLaunchSpec } from './nephdevd-remote-launch'
import { NEPHDEVD_WINDOWS_LAUNCH_REFUSED_CODE } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'

export class NephdevdWindowsLaunchRefusedError extends Error {
  readonly code = NEPHDEVD_WINDOWS_LAUNCH_REFUSED_CODE
  constructor(reason: string) {
    super(
      `The Windows host refused to start nephdevd outside the SSH session (${reason}). nephdevd needs ` +
        'a job that allows breakaway and a slot with the process-tree launcher; it never falls ' +
        'back to WMI.'
    )
    this.name = 'NephdevdWindowsLaunchRefusedError'
  }
}

/** The launcher reported that it could not start nephdevd. */
export class NephdevdWindowsLaunchFailedError extends Error {
  constructor(detail: string) {
    super(`nephdevd's Windows launcher did not start the candidate: ${detail}.`)
    this.name = 'NephdevdWindowsLaunchFailedError'
  }
}

/** Resolve pinned slot runtime and remove stale instance-stop intent before launch. */
export function windowsNephdevdLaunchRuntimeCommand(
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return nephdevdWindowsSlotOpCommand(host, slotDir, 'slot-runtime', [slotDir, 'clear-stop-request'])
}

export function readWindowsNephdevdSlotRuntime(output: string): string {
  const runtime = readNephdevdWindowsEncodedAnswer(output, NEPHDEVD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this nephdevd slot needs.')
  }
  return runtime
}

/** Older host scripts omit entry, implying the legacy single-file launcher. */
export function readWindowsNephdevdSlotEntry(
  output: string,
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return (
    readNephdevdWindowsEncodedAnswer(output, NEPHDEVD_WINDOWS_ENTRY_MARKER) ??
    joinRemotePath(host, slotDir, 'nephdevd.js')
  )
}

export function windowsNephdevdLaunchCommand(
  host: RemoteHostPlatform,
  spec: NephdevdLaunchSpec,
  slotRuntime: string,
  slotEntry = joinRemotePath(host, spec.remoteInstallDir, 'nephdevd.js')
): string {
  const dir = spec.remoteInstallDir
  return nephdevdWindowsNodeCommandLine(slotRuntime, [
    ...(slotEntry ? [slotEntry] : []),
    WINDOWS_BREAKAWAY_LAUNCH_FLAG,
    // CREATE_ALWAYS removes stale readiness before the launcher returns.
    WINDOWS_BREAKAWAY_STDOUT_FLAG,
    joinRemotePath(host, dir, NEPHDEVD_READINESS_FILENAME),
    WINDOWS_BREAKAWAY_STDERR_FLAG,
    joinRemotePath(host, dir, NEPHDEVD_LOG_FILENAME),
    // Preserve previous stderr for crash diagnosis across restart.
    WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
    WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
    joinRemotePath(host, dir, NEPHDEVD_WINDOWS_PROCESS_FILENAME),
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `NEPHDEV_VERSION=${spec.fullVersion}`,
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `NEPHDEV_USER_DATA=${spec.userDataDir}`,
    ...nephdevdManagedLaunchEnv(spec).flatMap(([name, value]) => [
      WINDOWS_BREAKAWAY_ENV_FLAG,
      `${name}=${value}`
    ]),
    NEPHDEVD_WINDOWS_BREAKAWAY_CONTRACT.argsFlag,
    '--json',
    '--bind',
    spec.bindHost,
    '--port',
    String(spec.port)
  ])
}

export function hasWindowsNephdevdLaunchReport(output: string): boolean {
  return parseWindowsBreakawayLaunchReport(NEPHDEVD_WINDOWS_BREAKAWAY_CONTRACT, output) !== null
}

/** Return launched PID or surface native-breakaway refusal/failure. */
export function readWindowsNephdevdLaunchReport(output: string): number {
  const report = parseWindowsBreakawayLaunchReport(NEPHDEVD_WINDOWS_BREAKAWAY_CONTRACT, output)
  if (report?.method === 'breakaway') {
    return report.pid
  }
  if (report?.method === 'unavailable') {
    throw new NephdevdWindowsLaunchRefusedError(
      report.step ? `${report.reason} at ${report.step}` : report.reason
    )
  }
  if (report?.method === 'failed') {
    throw new NephdevdWindowsLaunchFailedError(
      `${report.reason}${report.step ? ` at ${report.step}` : ''} (code ${String(report.code ?? 0)})`
    )
  }
  throw new Error("nephdevd's Windows launcher did not start the candidate: no launch report.")
}
