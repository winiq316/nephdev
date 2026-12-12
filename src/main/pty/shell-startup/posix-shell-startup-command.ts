import { basename, win32 as pathWin32 } from 'node:path'

export const POSIX_SHELL_STARTUP_COMMAND_ENV = 'NEPHDEV_POSIX_SHELL_STARTUP_COMMAND'

export function supportsPosixShellStartupCommand(shellPath: string): boolean {
  const shellName = pathWin32.basename(basename(shellPath)).toLowerCase()
  return shellName === 'bash' || shellName === 'zsh' || shellName === 'fish'
}

export function getBashStartupCommandPromptBlock(): string {
  return `if [[ \${${POSIX_SHELL_STARTUP_COMMAND_ENV}+present} == present ]]; then
  __nephdev_remove_startup_command_prompt_hook() {
    local __nephdev_item
    local -a __nephdev_remaining=()
    if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
      for __nephdev_item in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
        [[ "$__nephdev_item" == "__nephdev_run_startup_command" ]] || __nephdev_remaining+=("$__nephdev_item")
      done
      PROMPT_COMMAND=("\${__nephdev_remaining[@]+"\${__nephdev_remaining[@]}"}")
    else
      for __nephdev_item in "\${__nephdev_prompt_command_suffix[@]+"\${__nephdev_prompt_command_suffix[@]}"}"; do
        [[ "$__nephdev_item" == "__nephdev_run_startup_command" ]] || __nephdev_remaining+=("$__nephdev_item")
      done
      __nephdev_prompt_command_suffix=("\${__nephdev_remaining[@]+"\${__nephdev_remaining[@]}"}")
    fi
  }
  __nephdev_run_startup_command() {
    __nephdev_in_startup_command=1
    local __nephdev_command="$${POSIX_SHELL_STARTUP_COMMAND_ENV}" __nephdev_status
    unset ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    __nephdev_remove_startup_command_prompt_hook
    unset -f __nephdev_remove_startup_command_prompt_hook
    builtin history -s "$__nephdev_command" 2>/dev/null || true
    builtin printf '%s\n' "$__nephdev_command"
    __nephdev_in_command=1
    builtin printf "\\033]133;C\\007"
    eval "$__nephdev_command"
    __nephdev_status=$?
    builtin printf "\\033]133;D;%s\\007" "$__nephdev_status"
    unset -f __nephdev_run_startup_command
    # Why last: functrace runs DEBUG before every statement here, and only the flag keeps it from emitting C.
    unset __nephdev_in_command __nephdev_in_startup_command
  }
  __nephdev_append_prompt_command "__nephdev_run_startup_command"
fi`
}
