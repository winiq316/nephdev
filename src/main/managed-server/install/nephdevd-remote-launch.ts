// Redirect detached candidate stdout to its version directory so readiness does not hold SSH open.
import type { NephdevdLaunchEnvEntry } from './nephdevd-host-transport'
import {
  NEPHDEVD_LAUNCHER_FILENAME,
  NEPHDEVD_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { NEPHDEVD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  remoteBasename,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { NEPHDEVD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-server-launch-env'
import {
  assertPosixNephdevdHost as assertPosixHost,
  NEPHDEVD_LOG_FILENAME,
  NEPHDEVD_PID_FILENAME,
  NEPHDEVD_LAUNCH_MACHINE_COMMAND,
  NEPHDEVD_PID_MACHINE_FILENAME,
  NEPHDEVD_READINESS_FILENAME,
  NEPHDEVD_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './nephdevd-remote-host-support'
import {
  posixSlotProcessScanShellFunction,
  writeNephdevdPidAtomicallyCommand
} from './nephdevd-remote-pid-marker'
import type { ServeReadiness } from '../../server/serve-readiness'
import { selectNephdevdSlotRuntimeCommand } from './nephdevd-remote-runtime'
import { NEPHDEVD_STOP_REQUEST_FILENAME } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import { nephdevdWindowsSlotOpCommand } from './nephdevd-remote-windows-node'
import {
  captureNephdevdLaunchSshSessionCommand,
  recordsNephdevdLaunchSshSession,
  writeNephdevdLaunchSshSessionCommand
} from './nephdevd-launch-ssh-session'
import {
  NEPHDEVD_E2E_IDLE_TIMEOUT_ENV,
  readNephdevdE2EIdleTimeoutMs
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-idle-exit'
import { NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-managed-launch-env'

export type NephdevdLaunchSpec = {
  remoteInstallDir: string
  nodePath: string
  fullVersion: string
  /** Shared across versions; rollback requires a snapshot. */
  userDataDir: string
  bindHost: string
  port: number
  /** Shared activation fence; managed SSH launches may idle out. */
  activationRoot: string
}

/** Older nephdevd versions ignore these launch variables. */
export function nephdevdManagedLaunchEnv(
  spec: NephdevdLaunchSpec,
  env: NodeJS.ProcessEnv = process.env
): [string, string][] {
  const e2eTimeout = readNephdevdE2EIdleTimeoutMs(env)
  return [
    [NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV, spec.activationRoot],
    ...(e2eTimeout === null
      ? []
      : [[NEPHDEVD_E2E_IDLE_TIMEOUT_ENV, String(e2eTimeout)] satisfies [string, string]])
  ]
}

/** WSL without systemd kills nohup children with wsl.exe --exec; use a separate session. */
export type NephdevdLaunchDetach = 'nohup' | 'setsid'

const NEPHDEVD_SETSID_PID_WAIT_TRIES = 100

/** Halving V8's 16 MB semi-spaces saves ~30 MB idle RSS; a CLI flag because the heap cannot be resized later. */
export const NEPHDEVD_RUNTIME_V8_FLAGS = '--max-semi-space-size=8'

/** Pass bind explicitly so launch policy cannot change with installed-version defaults. */
export function nephdevdLaunchCommand(
  host: RemoteHostPlatform,
  spec: NephdevdLaunchSpec,
  detach: NephdevdLaunchDetach = 'nohup',
  hostEnv: readonly NephdevdLaunchEnvEntry[] = []
): string {
  assertPosixHost(host)
  const dir = quotePosixShell(spec.remoteInstallDir)
  // Relative artifact paths reduce command size; every use follows the same-shell cd.
  const readiness = quotePosixShell(NEPHDEVD_READINESS_FILENAME)
  const log = quotePosixShell(NEPHDEVD_LOG_FILENAME)
  // PID writes run outside nohup’s backgrounded cd; reuse one absolute path to stay within command budgets.
  const pidFile = '"$nephdevd_pid"'
  // Liveness matches runtime argv against the absolute entry or standalone binary path.
  const entry = quotePosixShell(
    joinRemotePath(host, spec.remoteInstallDir, NEPHDEVD_LAUNCHER_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, spec.remoteInstallDir, NEPHDEVD_STANDALONE_POSIX_EXECUTABLE)
  )
  const baseDir = remoteDirname(spec.remoteInstallDir, host)
  // Tighten only the managed root, never an unrelated custom-slot parent.
  const privateDirs = [
    ...(remoteBasename(baseDir, host) === RELAY_REMOTE_DIR ? [baseDir] : []),
    spec.remoteInstallDir
  ]
  // Capture in the launching shell; detached subshell variables do not return here.
  const recordSession = detach === 'nohup' && recordsNephdevdLaunchSshSession(host)
  const launchEnv = [
    `NEPHDEV_VERSION=${quotePosixShell(spec.fullVersion)}`,
    `NEPHDEV_USER_DATA=${quotePosixShell(spec.userDataDir)}`,
    ...nephdevdManagedLaunchEnv(spec).map(([name, value]) => `${name}=${quotePosixShell(value)}`)
  ]
  return [
    `nephdevd_pid=${quotePosixShell(joinRemotePath(host, spec.remoteInstallDir, NEPHDEVD_PID_FILENAME))};`,
    // Record the launching machine before detaching; absent boot identity leaves it unverified.
    `{ ${NEPHDEVD_LAUNCH_MACHINE_COMMAND};}>"$nephdevd_pid${NEPHDEVD_PID_MACHINE_FILENAME.slice(NEPHDEVD_PID_FILENAME.length)}" 2>/dev/null;`,
    ...(recordSession ? [captureNephdevdLaunchSshSessionCommand()] : []),
    // Preserve login umask for daemon children creating user files.
    'nephdevd_login_umask=$(umask);',
    // Pairing-token artifacts need umask 077 from creation; semicolon also covers the external PID write.
    'umask 077;',
    // A failed write must not leave the previous run's PID to be judged instead (#51014). Not in the
    // && chain: nohup backgrounds that whole chain, where this would race the PID write below.
    `rm -f ${pidFile};`,
    // Tighten existing artifacts best-effort; umask cannot repair their modes.
    `{ chmod 700 ${privateDirs.map(quotePosixShell).join(' ')} 2>/dev/null || :; } &&`,
    `cd ${dir} &&`,
    `${selectNephdevdSlotRuntimeCommand(host, spec.remoteInstallDir, spec.nodePath)} &&`,
    `if [ -x ${standalone} ]; then nephdevd_launch_entry=; nephdevd_launch_v8_flags=; else nephdevd_launch_entry=${entry}; nephdevd_launch_v8_flags=${quotePosixShell(NEPHDEVD_RUNTIME_V8_FLAGS)}; fi &&`,
    // Truncate so relaunch cannot activate on the previous process’s readiness.
    `: > ${readiness} &&`,
    // Required: truncating redirects retain old file modes.
    `chmod 600 ${readiness} &&`,
    `{ chmod 600 ${pidFile} ${log} 2>/dev/null || :; } &&`,
    `rm -f ${quotePosixShell(NEPHDEVD_STOP_REQUEST_FILENAME)} &&`,
    ...(detach === 'setsid'
      ? setsidLaunchTail(spec, readiness, log, pidFile, launchEnv, hostEnv)
      : [
          // Open redirects under 077 before restoring daemon login umask.
          '{ umask "$nephdevd_login_umask" && unset BUN_BE_BUN BUN_OPTIONS &&',
          ...launchEnv,
          // exec keeps $! equal to runtime PID; in-place launcher loading also preserves older clients’ argv checks.
          'exec nohup "$nephdevd_runtime" $nephdevd_runtime_flags $nephdevd_launch_v8_flags ${nephdevd_launch_entry:+"$nephdevd_launch_entry"}',
          `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)};`,
          `} > ${readiness} 2>> ${log} < /dev/null &`,
          `${writeNephdevdPidAtomicallyCommand('$!', '$nephdevd_pid')} &&`,
          ...(recordSession
            ? [`${writeNephdevdLaunchSshSessionCommand(host, spec.userDataDir)} &&`]
            : []),
          `cat ${pidFile}`
        ])
  ].join(' ')
}

/** setsid -f exits its parent, so the exec child records $$; BusyBox uses background setsid without -f. */
function setsidLaunchTail(
  spec: NephdevdLaunchSpec,
  readiness: string,
  log: string,
  pidFile: string,
  launchEnv: readonly string[],
  hostEnv: readonly NephdevdLaunchEnvEntry[]
): string[] {
  return [
    ...launchEnv,
    // Only WSL setsid launches receive this marker.
    `${NEPHDEVD_WSL_HOST_ENV}=1`,
    ...hostEnv.map(launchEnvAssignment),
    'sh -c \'nephdevd_detach() { if setsid -f true >/dev/null 2>&1; then setsid -f "$@"; ' +
      'else setsid "$@" & fi; }; nephdevd_detach "$@"\' nephdevd-detach',
    `sh -c '${writeNephdevdPidAtomicallyCommand('$$', '$1')} && umask "$2" && shift 2 && unset BUN_BE_BUN BUN_OPTIONS && exec "$@"' nephdevd-launch ${pidFile}`,
    '"$nephdevd_login_umask"',
    '"$nephdevd_runtime" $nephdevd_runtime_flags $nephdevd_launch_v8_flags ${nephdevd_launch_entry:+"$nephdevd_launch_entry"}',
    `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)}`,
    `> ${readiness} 2>> ${log} < /dev/null &&`,
    `nephdevd_wait=0; while [ ! -s ${pidFile} ] && [ "$nephdevd_wait" -lt ${NEPHDEVD_SETSID_PID_WAIT_TRIES} ];`,
    'do sleep 0.05; nephdevd_wait=$((nephdevd_wait + 1)); done;',
    `cat ${pidFile}`
  ]
}

function launchEnvAssignment([name, value, mode]: NephdevdLaunchEnvEntry): string {
  if (mode !== 'keep-existing') {
    return `${assertEnvName(name)}=${quotePosixShell(value)}`
  }
  // Inside "${NAME:-default}" quotes are literal, so only quote-free defaults are expressible.
  if (!/^[A-Za-z0-9._=:,/-]+$/.test(value)) {
    throw new Error(`nephdevd_launch_env_default_invalid:${name}`)
  }
  return `${assertEnvName(name)}="\${${name}:-${value}}"`
}

function assertEnvName(name: string): string {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
    throw new Error(`nephdevd_launch_env_name_invalid:${name}`)
  }
  return name
}

export function readNephdevdReadinessCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  assertPosixHost(host)
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_READINESS_FILENAME)
  )
  return `head -c ${NEPHDEVD_READINESS_MAX_BYTES + 1} ${readiness} 2>/dev/null || true`
}

/** LIVE/DEAD/UNKNOWN distinguish proven state from missing/denied identity probes.
 * No PID or readiness file means NEVER_LAUNCHED, which also proves this slot has no process. */
export function nephdevdLivenessProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return nephdevdWindowsSlotOpCommand(host, remoteInstallDir, 'liveness', [remoteInstallDir])
  }
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, NEPHDEVD_PID_FILENAME))
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_READINESS_FILENAME)
  )
  const launcher = quotePosixShell(joinRemotePath(host, remoteInstallDir, NEPHDEVD_LAUNCHER_FILENAME))
  const server = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, NEPHDEVD_STANDALONE_POSIX_EXECUTABLE)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixProcessArgsShellFunction(),
    // PID reuse needs argv identity; absent ps leaves conservative liveness checks to decide.
    `nephdevd_launcher=${launcher}; nephdevd_server=${server}; nephdevd_standalone=${standalone};`,
    // The probe's own shell, or the shell wrapping it, carries the slot paths in its argv; after a
    // restart either can hold the old PID. A shell elsewhere may be an older launcher's live parent.
    // Match standalone server flag `--json` so BUN_BE_BUN child workers (detached daemon/CLI) never mimic server liveness.
    'nephdevd_reused() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 0; ' +
      'args=$(nephdevd_args "$1") && [ -n "$args" ] && ' +
      'case "$args" in *"$nephdevd_launcher"* | *"$nephdevd_server"* | *"$nephdevd_standalone --json"*) return 1;; *) return 0;; esac; };',
    posixSlotProcessScanShellFunction(),
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in',
    `"" ) if [ -e ${pidFile} ] || [ -e ${readiness} ]; then nephdevd_unnamed; else echo ${NEPHDEVD_NEVER_LAUNCHED}; fi;;`,
    '*[!0-9]* ) nephdevd_unnamed;;',
    '* ) if nephdevd_reused "$pid"; then echo DEAD; elif nephdevd_alive "$pid"; then echo LIVE; else echo DEAD; fi;;',
    'esac'
  ].join(' ')
}

export const NEPHDEVD_NEVER_LAUNCHED = 'NEVER_LAUNCHED'

export type NephdevdLiveness = 'LIVE' | 'DEAD' | 'UNKNOWN' | typeof NEPHDEVD_NEVER_LAUNCHED

export function parseNephdevdLiveness(output: string): NephdevdLiveness {
  const value = output.trim().split('\n').pop()?.trim()
  return value === 'LIVE' || value === 'DEAD' || value === NEPHDEVD_NEVER_LAUNCHED ? value : 'UNKNOWN'
}

/** Only DEAD/NEVER_LAUNCHED permit lifecycle changes; UNKNOWN proves nothing. */
export function nephdevdLivenessProvenExited(liveness: NephdevdLiveness): boolean {
  return liveness === 'DEAD' || liveness === NEPHDEVD_NEVER_LAUNCHED
}

export function nephdevdLivenessAnswerBlocksGc(output: string): boolean {
  return nephdevdLivenessBlocksGc(parseNephdevdLiveness(output))
}

export function nephdevdLivenessBlocksGc(liveness: NephdevdLiveness): boolean {
  return !nephdevdLivenessProvenExited(liveness)
}

export type NephdevdReadinessParse =
  | { state: 'ready'; readiness: ServeReadiness }
  | { state: 'pending' }
  | { state: 'malformed'; reason: string }

/** Treat an unfinished last line as pending; polling can race a candidate stdout append. */
export function parseNephdevdReadinessOutput(raw: string): NephdevdReadinessParse {
  if (Buffer.byteLength(raw, 'utf8') > NEPHDEVD_READINESS_MAX_BYTES) {
    return { state: 'malformed', reason: 'readiness payload exceeds the 256 KiB limit' }
  }
  const lines = raw.split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      // Only an unterminated last line can recover from a partial write.
      return index === lines.length - 1
        ? { state: 'pending' }
        : { state: 'malformed', reason: 'readiness line is not valid JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue
    }
    const payload = parsed as { type?: unknown }
    if (payload.type !== 'nephdev_server_ready') {
      return {
        state: 'malformed',
        reason: `expected an nephdev_server_ready line, got type=${JSON.stringify(payload.type)}`
      }
    }
    return { state: 'ready', readiness: toServeReadiness(payload as Record<string, unknown>) }
  }
  return { state: 'pending' }
}

function toServeReadiness(payload: Record<string, unknown>): ServeReadiness {
  return {
    runtimeId: typeof payload.runtimeId === 'string' ? payload.runtimeId : '',
    boundEndpoint: typeof payload.boundEndpoint === 'string' ? payload.boundEndpoint : null,
    advertisedEndpoint:
      typeof payload.advertisedEndpoint === 'string' ? payload.advertisedEndpoint : null,
    managedWslCliReconciliation:
      payload.managedWslCliReconciliation === 'pending' ||
      payload.managedWslCliReconciliation === 'failed'
        ? payload.managedWslCliReconciliation
        : 'settled',
    pairing: payload.pairing as ServeReadiness['pairing'],
    ...(payload.health ? { health: payload.health as ServeReadiness['health'] } : {})
  }
}
