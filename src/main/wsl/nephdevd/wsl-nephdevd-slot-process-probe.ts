/** Whether any process runs from an nephdevd slot: its server, or a terminal daemon a candidate spawned there, which outlives the candidate's stop. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { posixProcessArgsShellFunction } from '../../managed-server/install/nephdevd-remote-host-support'
import { isNephdevdInstallDirLive } from '../../managed-server/install/nephdevd-remote-gc'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import type { NephdevdSlotOptions } from '../../managed-server/activation/nephdevd-recovery-slot'

// Every shell running this probe carries it in argv, so the probe never counts itself.
const PROBE_MARKER = '__NEPHDEV_SLOT_PROCESS_PROBE__'

/** Prints LIVE, DEAD or UNKNOWN; anything unreadable is UNKNOWN. */
export function wslNephdevdSlotProcessProbeCommand(
  host: RemoteHostPlatform,
  slotDir: string,
  userDataDir: string
): string {
  const slot = quotePosixShell(`${slotDir.replace(/\/+$/u, '')}/`)
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  const inSlot =
    'grep -F -e "$nephdevd_slot" -e "$nephdevd_real/" | ' + `grep -vF -- ${PROBE_MARKER} | grep -q .`
  return [
    `nephdevd_slot=${slot}; nephdevd_ddir=${daemonDir}; : ${PROBE_MARKER};`,
    // Node realpaths its entry, so a daemon behind a symlinked home names the resolved slot.
    'nephdevd_real=$(cd "$nephdevd_slot" 2>/dev/null && pwd -P) && [ -n "$nephdevd_real" ] || { echo UNKNOWN; exit 0; };',
    posixProcessArgsShellFunction(),
    // A live daemon whose pid file names it must be identified, not skipped.
    'for nephdevd_df in "$nephdevd_ddir"/daemon-v*.pid; do [ -f "$nephdevd_df" ] || continue;',
    'nephdevd_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$nephdevd_df" | head -n 1);',
    '[ -n "$nephdevd_dp" ] || continue; kill -0 "$nephdevd_dp" 2>/dev/null || continue;',
    'nephdevd_da=$(nephdevd_args "$nephdevd_dp") || { echo UNKNOWN; exit 0; };',
    `printf '%s\\n' "$nephdevd_da" | ${inSlot} && { echo LIVE; exit 0; };`,
    'done;',
    // Capture first so the filters below never list themselves.
    'if nephdevd_all=$(ps -ww -eo args= 2>/dev/null) && [ -n "$nephdevd_all" ]; then :;',
    'elif [ -r /proc/self/cmdline ]; then',
    'nephdevd_all=$(for nephdevd_p in /proc/[0-9]*; do tr "\\000" " " < "$nephdevd_p/cmdline" 2>/dev/null; echo; done);',
    'else echo UNKNOWN; exit 0; fi;',
    `if printf '%s\\n' "$nephdevd_all" | ${inSlot}; then echo LIVE; else echo DEAD; fi`
  ].join(' ')
}

/** True unless both the server's pid file and a process scan prove nothing runs from the slot. */
export async function isWslNephdevdSlotInUse(
  slot: NephdevdSlotOptions,
  slotDir: string
): Promise<boolean> {
  if (await isNephdevdInstallDirLive(slot, slotDir)) {
    return true
  }
  try {
    const answer = await execCommand(
      slot.conn,
      wslNephdevdSlotProcessProbeCommand(slot.host, slotDir, slot.userDataDir),
      { wrapCommand: true, signal: slot.signal }
    )
    return answer.trim().split('\n').at(-1)?.trim() !== 'DEAD'
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return true
  }
}
