import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoveLocalWorktreeMarkerOptions } from './local-worktree-filesystem'

const PARSE_NEPHDEV_GITDIR_LINE = [
  'nephdev_line=$(LC_ALL=C head -n 1 ./.git)',
  'nephdev_line="${nephdev_line%"${nephdev_line##*[![:space:]]}"}"',
  'case "$nephdev_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) nephdev_gitdir=${nephdev_line#*:}; nephdev_gitdir="${nephdev_gitdir#"${nephdev_gitdir%%[![:space:]]*}"}" ;; *) nephdev_gitdir="" ;; esac'
].join(' && ')

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'nephdev_t=$1; nephdev_rm=$2; nephdev_mid=$3; nephdev_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_t" 2>/dev/null)" = "$nephdev_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$nephdev_rm" ] || exit 4;',
    "if nephdev_m=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$nephdev_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    '[ "${nephdev_m#*#}" = "$nephdev_mid" ] || exit 4;',
    'nephdev_line=$(LC_ALL=C head -n 1 ./.git) || exit 4;',
    'nephdev_line="${nephdev_line%"${nephdev_line##*[![:space:]]}"}";',
    'case "$nephdev_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) nephdev_gd=${nephdev_line#*:}; nephdev_gd="${nephdev_gd#"${nephdev_gd%%[![:space:]]*}"}" ;; *) nephdev_gd="" ;; esac;',
    '[ "$nephdev_gd" = "$nephdev_sgd" ] || exit 4;',
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$nephdev_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$nephdev_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'nephdev_t=$1; nephdev_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_t" 2>/dev/null)" = "$nephdev_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$nephdev_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against nephdev_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$nephdev_gitdir#$nephdev_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${nephdev_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `nephdev_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$nephdev_target" "$nephdev_root_meta" {} + || nephdev_find_status=$?;`,
        'nephdev_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_target") || exit $? &&',
        'case "$nephdev_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$nephdev_cur_root" != "$nephdev_root_meta" ]; then exit 4; fi &&',
        "if nephdev_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$nephdev_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$nephdev_find_status" -ne 0 ]; then exit "$nephdev_find_status"; fi ;; *) printf \'%s\\n\' "$nephdev_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `nephdev_target=${target};`,
    'nephdev_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_target") || exit $?;',
    'case "$nephdev_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$nephdev_target" || exit $?;',
    "nephdev_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$nephdev_pwd_meta" != "$nephdev_root_meta" ]; then exit 4; fi;',
    "if nephdev_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i' -- ./.git 2>&1); then nephdev_has_git=1;",
    "else case \"$nephdev_meta\" in *': No such file or directory'|*': Not a directory') nephdev_has_git=0 ;; *) printf '%s\\n' \"$nephdev_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$nephdev_has_git" = 1 ]; then',
    "case \"$nephdev_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'nephdev_rest=${nephdev_meta#*#} && nephdev_marker_id=${nephdev_rest%#*} && nephdev_marker_ino=${nephdev_rest#*#} &&',
    `${PARSE_NEPHDEV_GITDIR_LINE} &&`,
    `if [ -z "$nephdev_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'nephdev_saved_gitdir=$nephdev_gitdir &&',
    `nephdev_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$nephdev_target" "$nephdev_root_meta" "$nephdev_marker_id" "$nephdev_saved_gitdir" {} + || nephdev_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$nephdev_target" "$nephdev_root_meta" "$nephdev_marker_id" "$nephdev_saved_gitdir" {} + || nephdev_find_status=$?; fi;`,
    'nephdev_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_target") || exit $? &&',
    'case "$nephdev_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$nephdev_cur_root" != "$nephdev_root_meta" ]; then exit 4; fi &&',
    "if nephdev_after=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$nephdev_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'if [ "${nephdev_after#*#}" != "$nephdev_marker_id" ]; then exit 4; fi &&',
    `${PARSE_NEPHDEV_GITDIR_LINE} &&`,
    'if [ "$nephdev_gitdir" != "$nephdev_saved_gitdir" ]; then exit 4; fi &&',
    'if [ "$nephdev_find_status" -ne 0 ]; then exit "$nephdev_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$nephdev_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$nephdev_find_status" -ne 0 ]; then exit "$nephdev_find_status"; fi ;; *) printf \'%s\\n\' "$nephdev_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'nephdev_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_target") || exit $?;',
    'case "$nephdev_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$nephdev_cur_root" != "$nephdev_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$nephdev_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$nephdev_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    'nephdev_after_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$nephdev_target" 2>/dev/null || true);',
    'if [ -n "$nephdev_after_root" ] && [ "$nephdev_after_root" != "$nephdev_root_meta" ]; then exit 4; fi;',
    'if [ -n "$(LC_ALL=C ls -A -- "$nephdev_target" 2>/dev/null)" ]; then exit 5; fi;',
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}
