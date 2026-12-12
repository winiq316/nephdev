/** macOS pins Local Network attribution at spawn: SSH-launched terminals can lose LAN access after sshd-session exits (#25934; Apple TN3179). Record the nearest session plus start time and matching slot PID; preserve earlier attribution while a live terminal daemon survives nephdevd restarts. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { NEPHDEVD_PID_FILENAME } from './nephdevd-remote-host-support'

export const NEPHDEVD_LAUNCH_SSH_SESSION_FILENAME = '.nephdevd-launch-ssh-session'

const LOCAL_NETWORK_PRIVACY_MAJOR = 15
// Bounds the ancestor walk; real chains are a few processes deep.
const MAX_ANCESTOR_DEPTH = 32

export function recordsNephdevdLaunchSshSession(host: RemoteHostPlatform): boolean {
  return host.os === 'darwin'
}

/** Choose the nearest sshd ancestor, which exits with this session; a listener farther up would remain alive. */
export function nephdevdSshSessionAncestorShellFunction(): string {
  return (
    'nephdevd_ssh_session() { nephdevd_sp=$1; nephdevd_si=0; ' +
    `while [ "$nephdevd_si" -lt ${MAX_ANCESTOR_DEPTH} ]; do ` +
    'case "$nephdevd_sp" in "" | *[!0-9]* | 0 | 1) return 1;; esac; ' +
    'nephdevd_sc=$(ps -o comm= -p "$nephdevd_sp" 2>/dev/null) || return 1; ' +
    'case "${nephdevd_sc##*/}" in sshd*) ' +
    'nephdevd_ss=$(ps -o lstart= -p "$nephdevd_sp" 2>/dev/null) || return 1; ' +
    // Why unquoted: normalizes lstart's padding so a later read compares equal.
    'echo "$nephdevd_sp" $nephdevd_ss; return 0;; esac; ' +
    'nephdevd_sp=$(ps -o ppid= -p "$nephdevd_sp" 2>/dev/null | tr -d " "); ' +
    'nephdevd_si=$((nephdevd_si + 1)); done; return 1; };'
  )
}

/** Capture before detach without failing launch. */
export function captureNephdevdLaunchSshSessionCommand(): string {
  return (
    `${nephdevdSshSessionAncestorShellFunction()} ` +
    'nephdevd_session=$(nephdevd_ssh_session "$$" 2>/dev/null) || nephdevd_session=;'
  )
}

function recordPath(host: RemoteHostPlatform, userDataDir: string): string {
  return quotePosixShell(joinRemotePath(host, userDataDir, NEPHDEVD_LAUNCH_SSH_SESSION_FILENAME))
}

/** Return 0 for this root's live daemon, 1 for absence, 2 for unreadable argv; PID files alone may name recycled processes. */
function liveDaemonShellFunction(host: RemoteHostPlatform, userDataDir: string): string {
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  return (
    `nephdevd_daemon_live() { nephdevd_ddir=${daemonDir}; for nephdevd_df in "$nephdevd_ddir"/daemon-v*.pid; do ` +
    '[ -f "$nephdevd_df" ] || continue; ' +
    'nephdevd_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$nephdevd_df" | head -n 1); ' +
    '[ -n "$nephdevd_dp" ] || continue; ' +
    'kill -0 "$nephdevd_dp" 2>/dev/null || continue; ' +
    'nephdevd_da=$(ps -o args= -p "$nephdevd_dp" 2>/dev/null); [ -n "$nephdevd_da" ] || return 2; ' +
    'case "$nephdevd_da" in *daemon-entry*"$nephdevd_ddir"* | *"$nephdevd_ddir"*daemon-entry*) return 0;; esac; ' +
    'done; return 1; };'
  )
}

/** After recording $!, preserve the live daemon's earlier session; otherwise record this launch's session. */
export function writeNephdevdLaunchSshSessionCommand(
  host: RemoteHostPlatform,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  return (
    // First-deploy detach may run before nephdevd creates its data root.
    `{ nephdevd_bg=$!; ( umask 077; mkdir -p ${quotePosixShell(userDataDir)} ); ` +
    `${liveDaemonShellFunction(host, userDataDir)} ` +
    'nephdevd_daemon_live; nephdevd_dl=$?; ' +
    'if [ "$nephdevd_dl" = 0 ]; then ' +
    `nephdevd_prev=$(cat ${file}); rm -f ${file}; set -- $nephdevd_prev; ` +
    `[ "$#" -lt 3 ] || { shift; ( umask 077; echo "$nephdevd_bg" "$@" > ${file} ); }; ` +
    // Unreadable daemon identity leaves attribution unknown, never assigned to this launch.
    `elif [ "$nephdevd_dl" = 2 ]; then rm -f ${file}; ` +
    `else rm -f ${file}; [ -z "$nephdevd_session" ] || ` +
    `( umask 077; echo "$nephdevd_bg" $nephdevd_session > ${file} ); fi; :; } 2>/dev/null`
  )
}

export function nephdevdLaunchSshSessionProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, NEPHDEVD_PID_FILENAME))
  return [
    'nephdevd_mac=$(sw_vers -productVersion 2>/dev/null) || { echo NOT_APPLICABLE; exit 0; };',
    'nephdevd_major=${nephdevd_mac%%.*};',
    'case "$nephdevd_major" in "" | *[!0-9]*) echo UNVERIFIABLE; exit 0;; esac;',
    `[ "$nephdevd_major" -ge ${LOCAL_NETWORK_PRIVACY_MAJOR} ] || { echo NOT_APPLICABLE; exit 0; };`,
    `nephdevd_rec=$(cat ${file} 2>/dev/null) || { echo NOT_RECORDED; exit 0; };`,
    `nephdevd_pid=$(cat ${pidFile} 2>/dev/null);`,
    'set -- $nephdevd_rec;',
    'case "$1:$2" in *[!0-9:]* | :* | *:) echo NOT_RECORDED; exit 0;; esac;',
    '[ "$1" = "$nephdevd_pid" ] || { echo NOT_RECORDED; exit 0; };',
    'nephdevd_sshd=$2; shift 2; nephdevd_want=$*;',
    // A ps that can't list this shell can't prove another process absent.
    'ps -o pid= -p "$$" >/dev/null 2>&1 || { echo UNVERIFIABLE; exit 0; };',
    'nephdevd_now=$(ps -o lstart= -p "$nephdevd_sshd" 2>/dev/null); nephdevd_now=$(echo $nephdevd_now);',
    // A reused PID with another start time is a different process: the session is gone.
    'if [ -z "$nephdevd_now" ] || [ "$nephdevd_now" != "$nephdevd_want" ]; then echo EXITED; else echo LIVE; fi'
  ].join(' ')
}

/** `not-recorded` covers older launches and clients: the condition is unknown, never assumed. */
export type NephdevdLaunchSshSession =
  | 'live'
  | 'exited'
  | 'unverifiable'
  | 'not-recorded'
  | 'not-applicable'

export function parseNephdevdLaunchSshSession(output: string): NephdevdLaunchSshSession {
  switch (output.trim().split('\n').pop()?.trim() ?? '') {
    case 'LIVE':
      return 'live'
    case 'EXITED':
      return 'exited'
    case 'NOT_RECORDED':
      return 'not-recorded'
    case 'NOT_APPLICABLE':
      return 'not-applicable'
    default:
      return 'unverifiable'
  }
}
