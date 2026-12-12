import { BASH_CWD_REPORT_BLOCK } from '../../pty/shell-startup/shell-cwd-report'
import { getPosixOmpShellWrapper } from '../../pty/shell-startup/omp-shell-wrapper'
import { NEPHDEV_CLI_POSIX_PATH_RESTORE } from '../../../shared/shell/launch/nephdev-cli-shell-path'
import { MANAGED_DATA_ACCOUNT_POSIX_RESTORE } from '../../../shared/shell/launch/agents/managed-data-account-shell'
import { getPosixCodexShellLaunchPreflight } from '../../../shared/shell/launch/agents/codex-shell-function'
import { getPosixClaudeShellFunction } from '../../../shared/shell/launch/agents/claude-shell-function'
import { BASH_PROMPT_COMMAND_COMPOSITION_BLOCK } from '../../pty/shell-startup/bash-prompt-command-composition'
import {
  BASH_FEATURE_CHANNEL_BLOCK,
  SHELL_STARTUP_IDENTITY_MARKER_BLOCK
} from '../../pty/shell-startup/shell-templates'

export function getDaemonBashShellReadyRcfileContent(): string {
  return `# NephDev daemon bash shell-ready wrapper
${BASH_FEATURE_CHANNEL_BLOCK}
${SHELL_STARTUP_IDENTITY_MARKER_BLOCK}
# Consume the feature channel before profiles so child processes cannot inherit the selection.
__nephdev_ready_marker=""
__nephdev_want_markers=""
__nephdev_has_feature ready && __nephdev_ready_marker=1
__nephdev_has_feature markers && __nephdev_want_markers=1
unset _nephdev_shell_features
unset -f __nephdev_has_feature
# A system bashrc may already run ble.sh; it never exports this state, so exported copies are inherited.
for __nephdev_ble_var in _ble_attached _ble_decode_bind_state; do
  [[ -n "\${!__nephdev_ble_var+set}" ]] || continue
  case "$(declare -p "$__nephdev_ble_var" 2>/dev/null)" in "declare -x"*) unset "$__nephdev_ble_var" ;; esac
done
unset __nephdev_ble_var
[[ -f /etc/profile ]] && source /etc/profile
if [[ -f "$HOME/.bash_profile" ]]; then
  source "$HOME/.bash_profile"
elif [[ -f "$HOME/.bash_login" ]]; then
  source "$HOME/.bash_login"
elif [[ -f "$HOME/.profile" ]]; then
  source "$HOME/.profile"
fi
# Force bracketed paste on older readline so multiline startup prompts remain one literal paste.
[[ $- == *i* ]] && bind 'set enable-bracketed-paste on' 2>/dev/null
__nephdev_restore_agent_teams_path() {
  [[ -n "\${NEPHDEV_AGENT_TEAMS_SHIM_DIR:-}" ]] || return 0
  case "$PATH" in
    "\${NEPHDEV_AGENT_TEAMS_SHIM_DIR}"|"\${NEPHDEV_AGENT_TEAMS_SHIM_DIR}:"*) return 0 ;;
  esac
  export PATH="\${NEPHDEV_AGENT_TEAMS_SHIM_DIR}:$PATH"
}
__nephdev_restore_agent_teams_path
${NEPHDEV_CLI_POSIX_PATH_RESTORE}
# Restore the managed OpenCode config after user profiles may have replaced it.
[[ -n "\${NEPHDEV_OPENCODE_CONFIG_DIR:-}" ]] && export OPENCODE_CONFIG_DIR="\${NEPHDEV_OPENCODE_CONFIG_DIR}"
${MANAGED_DATA_ACCOUNT_POSIX_RESTORE}
[[ -n "\${NEPHDEV_MIMOCODE_CONFIG_DIR:-}" ]] && export MIMOCODE_CONFIG_DIR="\${NEPHDEV_MIMOCODE_CONFIG_DIR}"
${getPosixOmpShellWrapper()}
# Preserve the managed CODEX_HOME after user profiles.
[[ -n "\${NEPHDEV_CODEX_HOME:-}" ]] && export CODEX_HOME="\${NEPHDEV_CODEX_HOME}"
${getPosixCodexShellLaunchPreflight() + getPosixClaudeShellFunction()}
if [[ -n "$__nephdev_want_markers" || -n "$__nephdev_ready_marker" ]]; then
${BASH_CWD_REPORT_BLOCK}
# OSC 133 C/D clears stale agent status when a CLI exits without a stop hook.
__nephdev_initializing_wrapper=1
__nephdev_osc133_precmd() {
  local exit_code=$?
  __nephdev_in_prompt_command=1
  if [[ -n "\${__nephdev_restore_ready_ps1:-}" ]]; then
    PS1="\${PS1%'\\[\\e]777;nephdev-shell-ready\\a\\]'}"
    unset __nephdev_restore_ready_ps1
  fi
  __nephdev_osc133_cwd_report
  if [[ -n "\${__nephdev_in_command:-}" ]]; then
    printf "\\033]133;D;%s\\007" "$exit_code"
    unset __nephdev_in_command
  fi
  printf "\\033]133;A\\007"
  return "$exit_code"
}
__nephdev_osc133_preexec() {
  if [[ -n "\${__nephdev_prompt_status_capture_command:-}" && "$BASH_COMMAND" == "$__nephdev_prompt_status_capture_command" ]]; then
    unset __nephdev_initial_prompt
    __nephdev_in_legacy_prompt_wrapper=1
    return 0
  fi
  if [[ -n "\${__nephdev_initializing_wrapper:-}\${__nephdev_in_debug_capture:-}\${__nephdev_initial_prompt:-}\${__nephdev_in_prompt_dispatch:-}\${__nephdev_in_legacy_prompt_wrapper:-}\${__nephdev_in_prompt_command:-}" ]]; then
    [[ -z "\${__nephdev_initializing_wrapper:-}\${__nephdev_in_debug_capture:-}" ]] || return 0
    if [[ -n "\${__nephdev_initial_prompt:-}" && "$BASH_COMMAND" == "__nephdev_osc133_precmd" ]]; then
      unset __nephdev_initial_prompt; return 0
    fi
    if [[ -n "\${__nephdev_in_prompt_dispatch:-}" ]]; then
      [[ -n "\${__nephdev_dispatching_user_prompt_command:-}" ]] || return 0
      if [[ "\${FUNCNAME[1]:-}" == "__nephdev_run_prompt_command_array" ]]; then
        case "$BASH_COMMAND" in
          '(( __nephdev_exit_code == 0 ))'|'__nephdev_restore_prompt_status "$__nephdev_exit_code"'|'eval "$__nephdev_prompt_part"'|'eval "$__nephdev_final_prompt_command"'|__nephdev_dispatching_user_prompt_command=*|__nephdev_osc133_precmd|__nephdev_osc133_epilogue) return 0 ;;
        esac
      fi
    elif [[ "\${FUNCNAME[1]:-}" == "__nephdev_run_prompt_command_array" || "$BASH_COMMAND" == "__nephdev_run_prompt_command_array" ]]; then
      return 0
    fi
    [[ -z "\${__nephdev_in_legacy_prompt_wrapper:-}" || -n "\${__nephdev_dispatching_user_prompt_command:-}" ]] || return 0
    if [[ -n "\${__nephdev_in_prompt_command:-}" && "$BASH_COMMAND" == "__nephdev_in_debug_capture=1" ]]; then
      return 0
    fi
  fi
  case "\${FUNCNAME[1]:-}" in
    __nephdev_osc133_*|__nephdev_restore_prompt_status|__bp_*) return 0 ;;
  esac
  case "$BASH_COMMAND" in
    __nephdev_osc133_precmd|__nephdev_osc133_epilogue) return 0 ;;
    # The prefix is only special while bash-preexec prompt hooks run.
    __bp_*) [[ -n "\${__nephdev_in_prompt_command:-}" ]] && return 0 ;;
  esac
  __nephdev_run_user_debug_trap
  # Chain the framework trap captured before each prompt's lifecycle re-arm.
  if [[ -n "\${__nephdev_chained_debug_trap:-}" ]]; then
    eval "$__nephdev_chained_debug_trap" || true
  fi
  [[ -z "\${__nephdev_in_prompt_command:-}" ]] || return 0
  # Emit C once per foreground command, excluding prompt hooks and repeated chained-trap calls.
  [[ -z "\${__nephdev_in_command:-}" ]] || return 0
  # functrace subshells (e.g. PS0 $(...)) inherit this trap but cannot set __nephdev_in_command here.
  (( BASH_SUBSHELL == 0 )) || return 0
  printf "\\033]133;C\\007"
  __nephdev_in_command=1
}
# Adopt the latest user trap before reclaiming lifecycle ownership.
__nephdev_osc133_epilogue() {
  # functrace runs DEBUG inside the adoption helpers; keep the prompt flag set so they cannot emit C.
  __nephdev_adopt_outer_debug_trap
  unset __nephdev_in_prompt_command
  trap '__nephdev_osc133_preexec' DEBUG
  # Readline renders PS1 after entering raw mode; prompt hooks still run in cooked mode.
  if [[ -n "$__nephdev_ready_marker" ]]; then
    # Attached ble.sh (0.3+) discards Bash's own prompt output and owns the TTY, so print directly.
    if [[ -n "\${_ble_attached-}" ]]; then
      # Its first render runs this before the key decoder attaches; wait for a later prompt.
      if [[ "\${_ble_decode_bind_state:-none}" != none ]]; then
        printf "\\033]777;nephdev-shell-ready\\007"
        __nephdev_ready_marker=""
      fi
    else
      PS1="\${PS1-}"'\\[\\e]777;nephdev-shell-ready\\a\\]'
      __nephdev_restore_ready_ps1=1
      __nephdev_ready_marker=""
    fi
  fi
}
${BASH_PROMPT_COMMAND_COMPOSITION_BLOCK}
__nephdev_prepend_prompt_command "__nephdev_osc133_precmd"
__nephdev_append_prompt_command '__nephdev_in_debug_capture=1; __nephdev_prompt_had_functrace=""; if [[ -o functrace ]]; then __nephdev_prompt_had_functrace=1; set +T; fi; __nephdev_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__nephdev_prompt_had_functrace" ]] || set -T; unset __nephdev_prompt_had_functrace __nephdev_in_debug_capture'
__nephdev_append_prompt_command "__nephdev_osc133_epilogue"
__nephdev_had_functrace=""
[[ -o functrace ]] && __nephdev_had_functrace=1
set +T
__nephdev_debug_trap_spec="$(trap -p DEBUG)"
[[ -z "$__nephdev_had_functrace" ]] || set -T
if [[ -n "$__nephdev_debug_trap_spec" && "$__nephdev_debug_trap_spec" != "trap -- '__nephdev_osc133_preexec' DEBUG" ]]; then
  __nephdev_debug_trap_command="\${__nephdev_debug_trap_spec#trap -- }"
  __nephdev_debug_trap_command="\${__nephdev_debug_trap_command% DEBUG}"
  eval "__nephdev_user_debug_trap=$__nephdev_debug_trap_command"
fi
unset __nephdev_debug_trap_spec __nephdev_debug_trap_command __nephdev_had_functrace
unset -f __nephdev_normalize_prompt_command_part __nephdev_normalize_prompt_command __nephdev_prepend_prompt_command __nephdev_append_prompt_command
unset __nephdev_prompt_command_normalized
# Arm DEBUG after setup so rcfile commands cannot emit a fake lifecycle before the first prompt.
unset __nephdev_want_markers
__nephdev_initial_prompt=1
trap '__nephdev_osc133_preexec' DEBUG
unset __nephdev_initializing_wrapper
else
unset __nephdev_want_markers
fi
`
}
