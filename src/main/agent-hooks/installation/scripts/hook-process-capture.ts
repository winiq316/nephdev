/** Capture before NephDev inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE = 'NEPHDEV_HOOK_AGENT_PID="${PPID:-}"; export NEPHDEV_HOOK_AGENT_PID; '

const DARWIN_PS_CAPTURE = [
  '    nephdev_agent_cmdline=$(exec /bin/ps -p "$nephdev_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    nephdev_agent_cmdline=${nephdev_agent_cmdline#"${nephdev_agent_cmdline%%[! ]*}"}',
  '    nephdev_agent_ppid=${nephdev_agent_cmdline%% *}',
  '    nephdev_agent_cmdline=${nephdev_agent_cmdline#* }',
  '    nephdev_agent_cmdline=${nephdev_agent_cmdline#"${nephdev_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${nephdev_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$nephdev_agent_cmdline" in *NEPHDEV_HOOK_AGENT_PID=*)',
  '        case "$nephdev_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) nephdev_agent_pid=$nephdev_agent_ppid ;; esac ;; esac ;; esac',
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    nephdev_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$nephdev_agent_pid" -o lstart= 2>/dev/null)',
  '    nephdev_agent_start=${nephdev_agent_start#"${nephdev_agent_start%%[! ]*}"}',
  '    nephdev_agent_start=${nephdev_agent_start%"${nephdev_agent_start##*[! ]}"}',
  '    [ -z "$nephdev_agent_start" ] || nephdev_agent_process="{\\"pid\\":$nephdev_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$nephdev_agent_start\\"}"'
]

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`nephdev_hook_tool_event`, set by
 *  the hook script) takes the pane's last ps answer for the same PID and launch; every other event asks ps
 *  again (Claude sends SessionStart first and Antigravity sends PreInvocation first), so a reused PID never
 *  inherits an old answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(
  options: { reuseOnToolEvents?: boolean; createCacheFile?: boolean } = {}
): string[] {
  const writeGuard = options.createCacheFile
    ? '[ -z "$nephdev_agent_cache" ] || { [ ! -f "$nephdev_agent_cache" ] && [ -z "$nephdev_agent_record" ]; }'
    : '[ ! -f "$nephdev_agent_cache" ]'
  const darwin = options.reuseOnToolEvents
    ? [
        '    nephdev_agent_cache= nephdev_agent_cached= nephdev_agent_header= nephdev_agent_key="$nephdev_agent_pid ${#NEPHDEV_AGENT_LAUNCH_TOKEN}:${NEPHDEV_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if nephdev_hook_cache_file; then',
        '      nephdev_agent_cache=$nephdev_hook_cache_path',
        '      nephdev_hook_cache_read',
        '      nephdev_agent_header=$nephdev_hook_cache_line nephdev_agent_cached=$nephdev_hook_cache_agent',
        '    fi',
        `    case "\${nephdev_hook_tool_event:-}:$nephdev_agent_cached" in "1:$nephdev_agent_key {\\"pid\\":$nephdev_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') nephdev_agent_process=\${nephdev_agent_cached#"$nephdev_agent_key "} ;; esac`,
        '    if [ -z "$nephdev_agent_process" ]; then',
        ...DARWIN_PS_CAPTURE.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), and never over another
        // live agent sharing the pane, which would evict it on every switch.
        '      nephdev_agent_owner=${nephdev_agent_cached%% *}',
        '      case "$nephdev_agent_owner" in ""|*[!0-9]*|"$nephdev_agent_pid") ;; *) ! kill -0 "$nephdev_agent_owner" 2>/dev/null || nephdev_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      nephdev_agent_record=${nephdev_agent_process:+"$nephdev_agent_key $nephdev_agent_process"}',
        `      ${writeGuard} || [ "$nephdev_agent_pid" != "\${NEPHDEV_HOOK_AGENT_PID:-}" ] || [ "$nephdev_agent_cached" = "$nephdev_agent_record" ] || nephdev_hook_cache_write "$nephdev_agent_cache" "$nephdev_agent_header" "$nephdev_agent_record"`,
        '    fi'
      ]
    : DARWIN_PS_CAPTURE
  return [
    'nephdev_agent_process= nephdev_agent_pid="${NEPHDEV_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'nephdev_agent_stat_fields() { nephdev_agent_ppid=${2-}; nephdev_agent_start=${20-}; }',
    '[ -z "${NEPHDEV_PANE_KEY:-}" ] || case "$nephdev_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$nephdev_agent_pid/stat" ]; then',
    '    nephdev_agent_stat= nephdev_agent_line= nephdev_agent_boot= nephdev_agent_start= nephdev_agent_ppid= nephdev_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r nephdev_agent_line || [ -n "$nephdev_agent_line" ]; do nephdev_agent_stat="$nephdev_agent_stat$nephdev_agent_line "; nephdev_agent_line=; done 2>/dev/null < "/proc/$nephdev_agent_pid/stat"',
    '    nephdev_agent_stat_fields ${nephdev_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${nephdev_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r nephdev_agent_line || [ -n "$nephdev_agent_line" ]; do nephdev_agent_cmdline="$nephdev_agent_cmdline$nephdev_agent_line "; nephdev_agent_line=; done 2>/dev/null < "/proc/$nephdev_agent_pid/cmdline"',
    '      case "$nephdev_agent_cmdline" in *NEPHDEV_HOOK_AGENT_PID=*)',
    '        case "$nephdev_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$nephdev_agent_ppid/stat" ]; then',
    '            nephdev_agent_pid=$nephdev_agent_ppid nephdev_agent_stat= nephdev_agent_line= nephdev_agent_start=',
    '            while IFS= read -r nephdev_agent_line || [ -n "$nephdev_agent_line" ]; do nephdev_agent_stat="$nephdev_agent_stat$nephdev_agent_line "; nephdev_agent_line=; done 2>/dev/null < "/proc/$nephdev_agent_pid/stat"',
    '            nephdev_agent_stat_fields ${nephdev_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r nephdev_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    '    case "$nephdev_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$nephdev_agent_boot" ] || nephdev_agent_process="{\\"pid\\":$nephdev_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$nephdev_agent_boot:$nephdev_agent_start\\"}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the NephDev pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'nephdev_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || nephdev_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$nephdev_tmux_pane" != "${NEPHDEV_INHERITED_TMUX:-}" ] || nephdev_tmux_pane='
  ]
}
