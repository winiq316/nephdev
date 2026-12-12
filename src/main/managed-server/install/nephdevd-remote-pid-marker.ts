// A slot's PID marker can be empty or garbled after a crash; these shell pieces write it safely and judge it fail-closed (#51014).

/** Shell that records `value` at `path` via temp file and rename, so an interrupted write leaves no empty marker. */
export function writeNephdevdPidAtomicallyCommand(value: string, path: string): string {
  return `echo ${value} > "${path}.tmp" && mv -f "${path}.tmp" "${path}"`
}

/** Defines `nephdevd_slot_busy L S [B]` (0 another process's argv names an entry, 1 none, 2 unprovable) and `nephdevd_unnamed`. */
export function posixSlotProcessScanShellFunction(): string {
  // The glob expands before this shell forks a reader, so only $$ and $PPID can be the probe.
  // A listed process whose argv cannot be read may run the slot, so it is unprovable, not absent.
  const viaProc =
    'for nephdevd_sp in /proc/[0-9]*; do nephdevd_sp=${nephdevd_sp#/proc/}; ' +
    '{ [ "$nephdevd_sp" = "$$" ] || [ "$nephdevd_sp" = "$PPID" ]; } && continue; ' +
    'nephdevd_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$nephdevd_sp/cmdline") || ' +
    '{ [ -e "/proc/$nephdevd_sp" ] && return 2; continue; }; ' +
    'case "$nephdevd_sa" in *"$1"* | *"$2"*) return 0;; esac; ' +
    // Standalone Bun slots also run BUN_BE_BUN children (detached PTY daemon, CLI); match the server flag.
    'if [ -n "$3" ]; then case "$nephdevd_sa" in *"$3 --json"*) return 0;; esac; fi; done; return 1;'
  // A subshell that has not exec'd ps yet carries this shell's argv, so skip this shell's children.
  // The match is printed, not exited on, so no shell's last-pipeline-stage semantics matter.
  const viaPs =
    'nephdevd_sl=$(ps -A -ww -o pid= -o ppid= -o args= 2>/dev/null) && [ -n "$nephdevd_sl" ] || return 2; ' +
    'nephdevd_sm=$(printf "%s\\n" "$nephdevd_sl" | while read -r nephdevd_sp nephdevd_spp nephdevd_sa; do ' +
    '{ [ "$nephdevd_sp" = "$$" ] || [ "$nephdevd_sp" = "$PPID" ] || [ "$nephdevd_spp" = "$$" ]; } && continue; ' +
    // The leading "(" keeps older bash parsers from closing $( at the pattern's ")".
    'case "$nephdevd_sa" in (*"$1"* | *"$2"*) echo busy; break;; esac; ' +
    'if [ -n "$3" ]; then case "$nephdevd_sa" in (*"$3 --json"*) echo busy; break;; esac; fi; done); ' +
    '[ -n "$nephdevd_sm" ] && return 0; return 1;'
  return (
    `nephdevd_slot_busy() { if [ -r /proc/self/cmdline ]; then ${viaProc} fi; ${viaPs} }; ` +
    // A marker naming no PID is stale only when no process runs this slot.
    'nephdevd_unnamed() { nephdevd_slot_busy "$nephdevd_launcher" "$nephdevd_server" "$nephdevd_standalone"; ' +
    'case $? in 1) echo DEAD;; *) echo UNKNOWN;; esac; };'
  )
}
