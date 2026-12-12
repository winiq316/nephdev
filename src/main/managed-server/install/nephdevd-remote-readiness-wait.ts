// Wait on-host in one bounded exec; repeated SSH polling spawned process bursts and triggered Windows EDR.
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  NEPHDEVD_PID_FILENAME,
  NEPHDEVD_PID_MACHINE_FILENAME,
  NEPHDEVD_READINESS_FILENAME,
  NEPHDEVD_READINESS_MAX_BYTES,
  NEPHDEVD_LAUNCH_MACHINE_COMMAND,
  POSIX_NO_SUCH_PROCESS_CASE
} from './nephdevd-remote-host-support'
import {
  parseNephdevdReadinessOutput,
  readNephdevdReadinessCommand,
  type NephdevdReadinessParse
} from './nephdevd-remote-launch'
import {
  nephdevdWindowsSlotOpCommand,
  readNephdevdWindowsEncodedAnswer
} from './nephdevd-remote-windows-node'
import { NEPHDEVD_WINDOWS_READINESS_MARKER } from '../host-state/nephdevd-windows-host-script'

// Stay below the 30-second exec timeout so waits can answer before channel expiry.
export const NEPHDEVD_READINESS_WAIT_MAX_SECONDS = 20

const NEPHDEVD_LAUNCH_EXITED_MARKER = 'NEPHDEVD_LAUNCH_EXITED'

function posixReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const file = quotePosixShell(joinRemotePath(host, remoteInstallDir, NEPHDEVD_READINESS_FILENAME))
  const read = `head -c ${NEPHDEVD_READINESS_MAX_BYTES + 1} ${file} 2>/dev/null`
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, NEPHDEVD_PID_FILENAME))
  const pidMachine = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_PID_MACHINE_FILENAME)
  )
  return [
    // Fail early only on proven exit from the launching machine; shared homes and unverified PIDs must keep waiting.
    `nephdevd_launch_here() { nephdevd_recorded=$(cat ${pidMachine} 2>/dev/null) && [ -n "$nephdevd_recorded" ] && [ "$nephdevd_recorded" = "$(${NEPHDEVD_LAUNCH_MACHINE_COMMAND} 2>/dev/null)" ]; };`,
    `nephdevd_launch_exited() { nephdevd_launch_here || return 1; pid=$(cat ${pidFile} 2>/dev/null); case "$pid" in "" | *[!0-9]*) return 1;; esac;`,
    `probe_error=$(LC_ALL=C kill -0 "$pid" 2>&1) || { case "$probe_error" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 0;; esac; return 1; };`,
    'case "$(ps -o stat= -p "$pid" 2>/dev/null)" in Z*) return 0;; esac; return 1; };',
    // Probe fractional sleep once; POSIX hosts may support only integer seconds.
    'if sleep 0.05 2>/dev/null; then nephdevd_readiness_wait_step=0.05; nephdevd_readiness_full_every=5;',
    'else nephdevd_readiness_wait_step=1; nephdevd_readiness_full_every=1; fi;',
    // Bound elapsed time, not iterations: slow filesystem reads otherwise overrun the client exec deadline.
    `nephdevd_readiness_wait_end=$(($(date +%s) + ${waitSeconds})); nephdevd_readiness_polls=0;`,
    // Between full checks (every 0.25 s) only a builtin test watches for the file, so polling spawns nothing.
    `while :; do if [ -s ${file} ] || [ $((nephdevd_readiness_polls % nephdevd_readiness_full_every)) -eq 0 ]; then`,
    '[ "$(date +%s)" -lt "$nephdevd_readiness_wait_end" ] || break;',
    `[ "$(${read} | wc -l)" -gt 0 ] && break;`,
    `[ "$(${read} | wc -c)" -gt ${NEPHDEVD_READINESS_MAX_BYTES} ] && break;`,
    `nephdevd_launch_exited && { echo ${NEPHDEVD_LAUNCH_EXITED_MARKER}; break; };`,
    'fi; nephdevd_readiness_polls=$((nephdevd_readiness_polls + 1)); sleep "$nephdevd_readiness_wait_step"; done;',
    `${read} || true`
  ].join(' ')
}

export function nephdevdReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const seconds = Math.max(0, Math.min(NEPHDEVD_READINESS_WAIT_MAX_SECONDS, Math.ceil(waitSeconds)))
  if (!isWindowsRemoteHost(host)) {
    return posixReadinessWaitCommand(host, remoteInstallDir, seconds)
  }
  return nephdevdWindowsSlotOpCommand(host, remoteInstallDir, 'readiness-wait', [
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_READINESS_FILENAME),
    String(NEPHDEVD_READINESS_MAX_BYTES),
    String(seconds)
  ])
}

export function parseNephdevdReadinessWaitOutput(
  host: RemoteHostPlatform,
  output: string
): NephdevdReadinessParse {
  return parseNephdevdReadinessOutput(
    isWindowsRemoteHost(host)
      ? (readNephdevdWindowsEncodedAnswer(output, NEPHDEVD_WINDOWS_READINESS_MARKER) ?? '')
      : withoutLaunchExitedMarker(output)
  )
}

export function nephdevdLaunchExitedDuringWait(host: RemoteHostPlatform, output: string): boolean {
  return !isWindowsRemoteHost(host) && output.startsWith(`${NEPHDEVD_LAUNCH_EXITED_MARKER}\n`)
}

function withoutLaunchExitedMarker(output: string): string {
  return output.startsWith(`${NEPHDEVD_LAUNCH_EXITED_MARKER}\n`)
    ? output.slice(NEPHDEVD_LAUNCH_EXITED_MARKER.length + 1)
    : output
}

export function readNephdevdReadinessNowCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  // Windows host wait with zero delay substitutes for the unavailable head command.
  return isWindowsRemoteHost(host)
    ? nephdevdReadinessWaitCommand(host, remoteInstallDir, 0)
    : readNephdevdReadinessCommand(host, remoteInstallDir)
}
