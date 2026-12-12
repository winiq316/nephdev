import { POSIX_WSL_SHELL_EXIT_FUNCTION } from '../../../shared/shell/wsl/wsl-shell-exit-marker'
/**
 * A WSL bridge sh/dash/ash pane's ENV file (read once, by interactive shells only, after the login
 * profile). It first hands ENV back to the user's own value, so children see theirs, and sources it.
 * Then, inside WSL, it prefixes PS1 with the folder report; dash has no prompt hook, so the report
 * runs in a command substitution and re-encodes $PWD byte by byte every prompt. bash and busybox
 * ash (fancy prompt, on in Alpine's and Debian's builds) get it inside \\[ \\] so the invisible bytes
 * do not count toward the prompt's width; dash has no line editor to miscount, and would print \\[.
 */
export const SH_WSL_ENV_FILE = `# NephDev WSL bridge sh ENV: restore the user's ENV, then report the folder (OSC 7) at each prompt.
if [ -n "\${NEPHDEV_WSL_USER_ENV:-}" ]; then
  ENV=$NEPHDEV_WSL_USER_ENV
  unset NEPHDEV_WSL_USER_ENV
  # The shell expands ENV's value before reading it; a here-document does the same without
  # parsing the user's quotes as shell syntax.
  eval "IFS= read -r __nephdev_user_env <<__NEPHDEV_USER_ENV_EOF
$ENV
__NEPHDEV_USER_ENV_EOF
"
  if [ -r "$__nephdev_user_env" ]; then
    . "$__nephdev_user_env"
  fi
  unset __nephdev_user_env
else
  unset ENV NEPHDEV_WSL_USER_ENV
fi
if [ -n "\${WSL_DISTRO_NAME:-}" ]; then
  __nephdev_wsl_cwd_report() {
    LC_ALL=C
    __nephdev_p=$PWD
    __nephdev_e=
    while [ -n "$__nephdev_p" ]; do
      __nephdev_r=\${__nephdev_p#?}
      __nephdev_c=\${__nephdev_p%"$__nephdev_r"}
      __nephdev_p=$__nephdev_r
      case $__nephdev_c in
        [A-Za-z0-9/._~-]) __nephdev_e=$__nephdev_e$__nephdev_c ;;
        *) __nephdev_e=$__nephdev_e$(printf '%%%02X' $(( $(printf '%d' "'$__nephdev_c") & 255 ))) ;;
      esac
    done
    printf '\\033]7;file://%s\\007' "$__nephdev_e"
  }
  case $PS1 in
    *__nephdev_wsl_cwd_report*) ;;
    *)
      if [ -n "\${BASH_VERSION:-}" ] || [ -n "\${BB_ASH_VERSION:-}" ]; then
        PS1='\\[$(__nephdev_wsl_cwd_report)\\]'"$PS1"
      else
        PS1='$(__nephdev_wsl_cwd_report)'"$PS1"
      fi
      ;;
  esac
  # \`exit\` reports its status (see the bash rcfile). Only bash has $BASHPID to skip a subshell's
  # exit; as sh it is in POSIX mode, where \`exit\` can't be a function, so an alias calls it.
  if [ -n "\${BASH_VERSION:-}" ] && ! alias exit >/dev/null 2>&1; then
${POSIX_WSL_SHELL_EXIT_FUNCTION.replace(/^/gm, '  ')}
    alias exit=__nephdev_wsl_exit
  fi
fi
`
