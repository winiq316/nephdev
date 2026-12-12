// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__nephdev_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__nephdev_cwd_reported-}" ]]; then
    __nephdev_cwd_reported=$PWD
    local LC_ALL=C __nephdev_e= __nephdev_c __nephdev_i
    for (( __nephdev_i = 0; __nephdev_i < \${#PWD}; __nephdev_i++ )); do
      __nephdev_c=\${PWD:__nephdev_i:1}
      case $__nephdev_c in
        [A-Za-z0-9/._~-]) __nephdev_e+=$__nephdev_c ;;
        *) builtin printf -v __nephdev_c '%d' "'$__nephdev_c"; builtin printf -v __nephdev_c '%%%02X' $(( __nephdev_c & 255 )); __nephdev_e+=$__nephdev_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__nephdev_e" != //* ]]; then
      __nephdev_e="/\${__nephdev_e:1:1}:/\${__nephdev_e:3}"
    fi
    __nephdev_cwd_encoded=$__nephdev_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__nephdev_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__nephdev_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__nephdev_cwd_reported-} ]]; then
    builtin typeset -g __nephdev_cwd_reported=$PWD
    local __nephdev_e= __nephdev_c __nephdev_i
    for (( __nephdev_i = 1; __nephdev_i <= $#PWD; __nephdev_i++ )); do
      __nephdev_c=$PWD[__nephdev_i]
      case $__nephdev_c in
        ([A-Za-z0-9/._~-]) __nephdev_e+=$__nephdev_c ;;
        (*) builtin printf -v __nephdev_c '%d' "'$__nephdev_c"; builtin printf -v __nephdev_c '%%%02X' $(( __nephdev_c & 255 )); __nephdev_e+=$__nephdev_c ;;
      esac
    done
    builtin typeset -g __nephdev_cwd_encoded=$__nephdev_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__nephdev_cwd_encoded-}"
}`
