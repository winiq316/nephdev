export const BASH_PROMPT_COMMAND_COMPOSITION_BLOCK = `# Finish bash-preexec's deferred install now; composing PROMPT_COMMAND would strand its install string.
# Not under function tracing: there NephDev's chained DEBUG trap fires preexec during prompt hooks, pairing the wrong command.
# Not for a multi-element PROMPT_COMMAND before bash 5.1: the install rewrites only element 0, so preexec reports the later elements.
if [[ -n "\${__bp_install_string:-}" && -z "\${__bp_enable_subshells:-}" && ! -o functrace && "\${PROMPT_COMMAND[*]:-}" == *"$__bp_install_string"* ]] &&
  ! shopt -q extdebug &&
  { [[ "\${!PROMPT_COMMAND[*]}" == 0 ]] || (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); }; then
  # Its recursion guards skip the install's precmd run (the first prompt runs it) and keep this rcfile out of preexec.
  __bp_inside_precmd=1 __bp_inside_preexec=1
  eval "$__bp_install_string"
  __bp_preexec_interactive_mode=""
  __bp_inside_precmd=0 __bp_inside_preexec=0
fi
__nephdev_normalize_prompt_command_part() {
  local __nephdev_value="$1" __nephdev_output_name="$2" __nephdev_character __nephdev_chunk
  local __nephdev_value_length=\${#1} __nephdev_suffix_length=0 __nephdev_backslash_length=0
  local __nephdev_output_length __nephdev_scan_start
  while (( __nephdev_value_length - __nephdev_suffix_length >= 1024 )); do
    __nephdev_scan_start=$(( __nephdev_value_length - __nephdev_suffix_length - 1024 ))
    __nephdev_chunk="\${__nephdev_value:__nephdev_scan_start:1024}"
    case "$__nephdev_chunk" in
      *[!$' \\t\\n;']*) break ;;
      *) __nephdev_suffix_length=$(( __nephdev_suffix_length + 1024 )) ;;
    esac
  done
  while (( __nephdev_suffix_length < __nephdev_value_length )); do
    __nephdev_character="\${__nephdev_value: -__nephdev_suffix_length - 1:1}"
    case "$__nephdev_character" in
      ' '|$'\\t'|$'\\n'|';') __nephdev_suffix_length=$(( __nephdev_suffix_length + 1 )) ;;
      *) break ;;
    esac
  done
  __nephdev_output_length=$(( \${#__nephdev_value} - __nephdev_suffix_length ))
  while (( __nephdev_output_length - __nephdev_backslash_length >= 1024 )); do
    __nephdev_scan_start=$(( __nephdev_output_length - __nephdev_backslash_length - 1024 ))
    __nephdev_chunk="\${__nephdev_value:__nephdev_scan_start:1024}"
    case "$__nephdev_chunk" in
      *[!\\\\]*) break ;;
      *) __nephdev_backslash_length=$(( __nephdev_backslash_length + 1024 )) ;;
    esac
  done
  while (( __nephdev_backslash_length < __nephdev_output_length )); do
    __nephdev_character="\${__nephdev_value:__nephdev_output_length - __nephdev_backslash_length - 1:1}"
    [[ "$__nephdev_character" == '\\' ]] || break
    __nephdev_backslash_length=$(( __nephdev_backslash_length + 1 ))
  done
  # Preserve the first separator when an odd backslash run escapes it.
  if (( __nephdev_suffix_length > 0 && __nephdev_backslash_length % 2 == 1 )); then
    __nephdev_suffix_length=$(( __nephdev_suffix_length - 1 ))
    __nephdev_backslash_length=0
  fi
  __nephdev_output_length=$(( \${#__nephdev_value} - __nephdev_suffix_length ))
  __nephdev_value="\${__nephdev_value:0:__nephdev_output_length}"
  # Bash 4.4-5.0 scalar prompt evaluation preserves an odd terminal backslash.
  if (( __nephdev_suffix_length == 0 && ((BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] == 0)) && __nephdev_backslash_length % 2 == 1 )); then
    __nephdev_value="$__nephdev_value\\\\"
  fi
  printf -v "$__nephdev_output_name" '%s' "$__nephdev_value"
}
__nephdev_restore_prompt_status() {
  return "$1"
}
__nephdev_update_user_debug_trap() {
  local __nephdev_debug_trap_spec="$1" __nephdev_unchanged_debug_trap_spec="$2"
  local __nephdev_debug_trap_command
  [[ "$__nephdev_debug_trap_spec" != "$__nephdev_unchanged_debug_trap_spec" ]] || return 0
  [[ "$__nephdev_debug_trap_spec" != "trap -- '__nephdev_osc133_preexec' DEBUG" ]] || return 0
  if [[ -z "$__nephdev_debug_trap_spec" ]]; then
    __nephdev_user_debug_trap=""
    unset __nephdev_chained_debug_trap
    return 0
  fi
  __nephdev_debug_trap_command="\${__nephdev_debug_trap_spec#trap -- }"
  __nephdev_debug_trap_command="\${__nephdev_debug_trap_command% DEBUG}"
  eval "__nephdev_user_debug_trap=$__nephdev_debug_trap_command"
  unset __nephdev_chained_debug_trap
}
__nephdev_run_user_debug_trap() {
  if [[ -n "\${__nephdev_user_debug_trap:-}" ]]; then
    eval "$__nephdev_user_debug_trap" || true
  fi
}
__nephdev_adopt_outer_debug_trap() {
  local __nephdev_debug_trap_spec="\${__nephdev_outer_debug_trap_spec:-}"
  unset __nephdev_outer_debug_trap_spec
  __nephdev_update_user_debug_trap "$__nephdev_debug_trap_spec" "trap -- '__nephdev_osc133_preexec' DEBUG"
}
__nephdev_run_prompt_command_array() {
  local __nephdev_exit_code="\${__nephdev_prompt_status:-$?}" __nephdev_prompt_part __nephdev_prompt_index __nephdev_user_count
  local __nephdev_suffix_part
  local __nephdev_final_prompt_command
  local __nephdev_in_prompt_dispatch=1 __nephdev_dispatching_user_prompt_command=""
  unset __nephdev_prompt_status
  __nephdev_adopt_outer_debug_trap
  trap '__nephdev_osc133_preexec' DEBUG
  for __nephdev_prompt_part in "\${__nephdev_prompt_command_prefix[@]+"\${__nephdev_prompt_command_prefix[@]}"}"; do
    if (( __nephdev_exit_code == 0 )); then
      eval "$__nephdev_prompt_part"
    else
      __nephdev_restore_prompt_status "$__nephdev_exit_code" || eval "$__nephdev_prompt_part"
    fi
  done
  __nephdev_user_count=0
  for __nephdev_prompt_part in "\${__nephdev_prompt_command_array[@]+"\${__nephdev_prompt_command_array[@]}"}"; do
    __nephdev_user_count=$(( __nephdev_user_count + 1 ))
  done
  for (( __nephdev_prompt_index = 0; __nephdev_prompt_index + 1 < __nephdev_user_count; __nephdev_prompt_index++ )); do
    __nephdev_prompt_part="\${__nephdev_prompt_command_array[__nephdev_prompt_index]}"
    __nephdev_dispatching_user_prompt_command=1
    if (( __nephdev_exit_code == 0 )); then
      eval "$__nephdev_prompt_part"
    else
      __nephdev_restore_prompt_status "$__nephdev_exit_code" || eval "$__nephdev_prompt_part"
    fi
    __nephdev_dispatching_user_prompt_command=""
  done
  if (( __nephdev_user_count > 0 )); then
    __nephdev_prompt_part="\${__nephdev_prompt_command_array[__nephdev_user_count - 1]}"
    # Why: keep the final user hook and NephDev suffixes in one status-preserving eval.
    __nephdev_final_prompt_command='eval "$__nephdev_prompt_part"'
    for __nephdev_suffix_part in "\${__nephdev_prompt_command_suffix[@]+"\${__nephdev_prompt_command_suffix[@]}"}"; do
      __nephdev_final_prompt_command+=$'\\n'"$__nephdev_suffix_part"
    done
    __nephdev_dispatching_user_prompt_command=1
    if (( __nephdev_exit_code == 0 )); then
      eval "$__nephdev_final_prompt_command"
    else
      __nephdev_restore_prompt_status "$__nephdev_exit_code" || eval "$__nephdev_final_prompt_command"
    fi
    __nephdev_dispatching_user_prompt_command=""
  else
    for __nephdev_prompt_part in "\${__nephdev_prompt_command_suffix[@]+"\${__nephdev_prompt_command_suffix[@]}"}"; do
      if (( __nephdev_exit_code == 0 )); then
        eval "$__nephdev_prompt_part"
      else
        __nephdev_restore_prompt_status "$__nephdev_exit_code" || eval "$__nephdev_prompt_part"
      fi
    done
  fi
  return "$__nephdev_exit_code"
}
__nephdev_finish_legacy_prompt_dispatch() {
  local __nephdev_suffix_part
  if [[ -n "\${__nephdev_in_prompt_command:-}" ]]; then
    for __nephdev_suffix_part in "\${__nephdev_prompt_command_suffix[@]+"\${__nephdev_prompt_command_suffix[@]}"}"; do
      eval "$__nephdev_suffix_part"
    done
  fi
}
__nephdev_normalize_prompt_command() {
  [[ -z "\${__nephdev_prompt_command_normalized:-}" ]] || return 0
  local __nephdev_prompt_part
  local -a __nephdev_normalized=()
  for __nephdev_prompt_part in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
    __nephdev_normalize_prompt_command_part "$__nephdev_prompt_part" __nephdev_prompt_part
    [[ -n "$__nephdev_prompt_part" ]] && __nephdev_normalized+=("$__nephdev_prompt_part")
  done
  __nephdev_prompt_command_normalized=1
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("\${__nephdev_normalized[@]+"\${__nephdev_normalized[@]}"}")
  else
    __nephdev_prompt_command_array=("\${__nephdev_normalized[@]+"\${__nephdev_normalized[@]}"}")
    __nephdev_prompt_command_prefix=()
    __nephdev_prompt_command_suffix=()
    unset PROMPT_COMMAND
    # Why: PID scope distinguishes legacy prompt dispatch from ordinary user command text.
    __nephdev_prompt_status_variable="__nephdev_prompt_status_$$"
    __nephdev_prompt_status_capture_command="$__nephdev_prompt_status_variable=\\$?"
    __nephdev_prompt_status_value="\\\${$__nephdev_prompt_status_variable}"
    # Why: a changed DEBUG trap misses the capture command, and bash <= 4.3 reverts traps set in functions.
    PROMPT_COMMAND="$__nephdev_prompt_status_capture_command; __nephdev_in_legacy_prompt_wrapper=1; __nephdev_prompt_status=$__nephdev_prompt_status_value"'; __nephdev_prompt_had_functrace=""; if [[ -o functrace ]]; then __nephdev_prompt_had_functrace=1; set +T; fi; __nephdev_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__nephdev_prompt_had_functrace" ]] || set -T; unset __nephdev_prompt_had_functrace; __nephdev_run_prompt_command_array; __nephdev_finish_legacy_prompt_dispatch; trap __nephdev_osc133_preexec DEBUG; unset __nephdev_in_legacy_prompt_wrapper'
  fi
}
__nephdev_prepend_prompt_command() {
  local command="$1"
  __nephdev_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("$command" "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}")
  else
    __nephdev_prompt_command_prefix=("$command" "\${__nephdev_prompt_command_prefix[@]+"\${__nephdev_prompt_command_prefix[@]}"}")
  fi
}
__nephdev_append_prompt_command() {
  local command="$1"
  __nephdev_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND+=("$command")
  else
    __nephdev_prompt_command_suffix+=("$command")
  fi
}`
