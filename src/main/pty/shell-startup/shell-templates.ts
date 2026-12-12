import { FISH_CWD_REPORT_BLOCK } from '../../../shared/shell/fish-cwd-report'
import { NEPHDEV_CLI_FISH_PATH_RESTORE } from '../../../shared/shell/launch/nephdev-cli-shell-path'
import { SHELL_STARTUP_FEATURE_ENV } from './shell-startup-features'
import { POSIX_SHELL_STARTUP_COMMAND_ENV } from './posix-shell-startup-command'

export const ZSH_WRAPPER_DIR_MARKER_FILE = '.nephdev-shell-wrapper'

export const ZSH_WRAPPER_DIR_MARKER_CONTENT = `# NephDev-generated zsh startup wrapper directory.
# Its presence is how NephDev recognises its own wrapper dir instead of treating it
# as the user's ZDOTDIR. Do not edit; the whole directory is regenerated.
`

// Consume feature env before user config so children cannot inherit the selection.
export const ZSH_FEATURE_CHANNEL_BLOCK = `builtin typeset -ga _nephdev_shell_features
_nephdev_shell_features=(\${(s:,:)\${${SHELL_STARTUP_FEATURE_ENV}:-}})
builtin unset ${SHELL_STARTUP_FEATURE_ENV}
# Consume now: user config can drop the deferred hook, leaving exported history state to leak into children.
builtin typeset -g _nephdev_histfile="\${NEPHDEV_HISTFILE:-}"
builtin unset NEPHDEV_HISTFILE
__nephdev_has_feature() { (( \${_nephdev_shell_features[(Ie)$1]} )) }`

export const BASH_FEATURE_CHANNEL_BLOCK = `_nephdev_shell_features=",\${${SHELL_STARTUP_FEATURE_ENV}:-},"
builtin unset ${SHELL_STARTUP_FEATURE_ENV}
__nephdev_has_feature() { [[ "$_nephdev_shell_features" == *",$1,"* ]]; }`

export const SHELL_STARTUP_IDENTITY_MARKER_BLOCK = `__nephdev_has_feature identity && printf "\\033]777;nephdev-shell-start:%s\\007" "$$"`

// Restore and consume ZDOTDIR before user startup files; reject stale NephDev wrapper paths.
export const ZSH_ZDOTDIR_HANDBACK_BLOCK = `__nephdev_usable_zdotdir() {
  [[ -n "\${1:-}" ]] || return 1
  [[ "$1" != */shell-ready/zsh ]] || return 1
  [[ ! -f "$1/${ZSH_WRAPPER_DIR_MARKER_FILE}" ]] || return 1
  [[ -d "$1" ]]
}
if __nephdev_usable_zdotdir "\${NEPHDEV_ORIG_ZDOTDIR:-}"; then
  builtin export ZDOTDIR="$NEPHDEV_ORIG_ZDOTDIR"
else
  builtin unset ZDOTDIR
fi
builtin unset NEPHDEV_ORIG_ZDOTDIR NEPHDEV_ZSHENV_SOURCE_DIR
builtin unfunction __nephdev_usable_zdotdir`

// Parse registration before user code can switch emulation; source at top level to preserve scope.
export const ZSH_USER_ZSHENV_SOURCE_BLOCK = `{
  builtin typeset _nephdev_user_zshenv="\${ZDOTDIR-$HOME}/.zshenv"
  [[ ! -r "$_nephdev_user_zshenv" ]] || builtin source -- "$_nephdev_user_zshenv"
} always {
  builtin unset _nephdev_user_zshenv
  if (( ! $+_nephdev_deferred_init_done )); then
    builtin typeset -ag precmd_functions
    (( \${precmd_functions[(Ie)__nephdev_deferred_init]} )) || precmd_functions+=(__nephdev_deferred_init)
    __nephdev_arm_deferred_line_init
  fi
}`

// zle-line-init runs after line editing starts; emit before user hooks can fail and suppress readiness.
export function getZshShellReadyMarkerRegistrationBlock(
  escapedMarker: string,
  supportsStartupCommand = false
): string {
  // Emit the shell-ready marker once on the first prompt so subsequent redraws stay clean.
  const markerBlock = `  if [[ "\${__nephdev_emit_ready_marker-1}" == 1 ]]; then
    builtin typeset -g __nephdev_emit_ready_marker=0
    printf "${escapedMarker}"
  fi`
  const startupCommandBlock = supportsStartupCommand
    ? `
  if (( \${+${POSIX_SHELL_STARTUP_COMMAND_ENV}} )); then
    BUFFER="\$${POSIX_SHELL_STARTUP_COMMAND_ENV}"
    CURSOR=\${#BUFFER}
    builtin unset ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    zle accept-line
  fi`
    : ''
  return `# Preserve the original user widget across re-sourcing; builtin/completion widgets cannot chain as plain functions.
if [[ "\${widgets[zle-line-init]:-}" == "user:__nephdev_prompt_mark" ]]; then
  :
elif (( \${+widgets[zle-line-init]} )) && [[ "\${widgets[zle-line-init]}" == user:* ]]; then
  __nephdev_prev_line_init_fn="\${widgets[zle-line-init]#user:}"
else
  __nephdev_prev_line_init_fn=""
fi
__nephdev_prompt_mark() {
${markerBlock}
  # Call as a function so $WIDGET remains zle-line-init for add-zle-hook-widget dispatchers.
  if [[ -n "\${__nephdev_prev_line_init_fn:-}" ]]; then
    "\${__nephdev_prev_line_init_fn}" "$@"
  fi${startupCommandBlock}
}
zle -N zle-line-init __nephdev_prompt_mark`.replace(/\n\n}\n$/, '\n}\n')
}

// fish_prompt runs after config but before bracketed-paste mode; PostReadyFlushGate covers that gap.
export function getFishShellReadyInitCommand(
  escapedMarker: string,
  emitReadyMarker = true,
  supportsStartupCommand = false
): string {
  const readyMarkerBlock = emitReadyMarker ? `  builtin printf "${escapedMarker}"\n` : ''
  const startupCommandBlock = supportsStartupCommand
    ? `  if set -q ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    set -l __nephdev_command "\$${POSIX_SHELL_STARTUP_COMMAND_ENV}"
    set -e ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    builtin printf '%s\\n' "$__nephdev_command"
    eval "$__nephdev_command"
    return $status
  end\n`
    : ''
  const pathRestoreBlock = NEPHDEV_CLI_FISH_PATH_RESTORE.split('\n')
    .map((line) => (line ? `  ${line}` : line))
    .join('\n')
  return `${FISH_CWD_REPORT_BLOCK}
function __nephdev_shell_ready_marker --on-event fish_prompt
  functions -e __nephdev_shell_ready_marker
${pathRestoreBlock}
${readyMarkerBlock}${startupCommandBlock}end`
}
