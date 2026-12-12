// Login profiles can rebuild PATH; re-add NephDev's CLI first and NephDev's own agent copies last.
export const NEPHDEV_CLI_POSIX_PATH_RESTORE = `if [ -n "\${NEPHDEV_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$NEPHDEV_CLI_BIN_DIR"|"$NEPHDEV_CLI_BIN_DIR":*) ;;
    *) export PATH="$NEPHDEV_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${NEPHDEV_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$NEPHDEV_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$NEPHDEV_MANAGED_AGENT_PATH" ;;
  esac
fi`

// Fish equivalent of NEPHDEV_CLI_POSIX_PATH_RESTORE; never uses bare fish_add_path (which mutates universal $fish_user_paths).
export const NEPHDEV_CLI_FISH_PATH_RESTORE = `if set -q NEPHDEV_CLI_BIN_DIR; and test -n "$NEPHDEV_CLI_BIN_DIR"
  if not set -q PATH[1]; or test "x$PATH[1]" != "x$NEPHDEV_CLI_BIN_DIR"
    set -l _nephdev_path_rest
    for _nephdev_path_entry in $PATH
      if test "x$_nephdev_path_entry" != "x$NEPHDEV_CLI_BIN_DIR"
        set -a _nephdev_path_rest "$_nephdev_path_entry"
      end
    end
    set -gx PATH "$NEPHDEV_CLI_BIN_DIR" $_nephdev_path_rest
  end
end
if set -q NEPHDEV_MANAGED_AGENT_PATH
  for _nephdev_agent_dir in $NEPHDEV_MANAGED_AGENT_PATH
    if test -n "$_nephdev_agent_dir"; and not contains -- "$_nephdev_agent_dir" $PATH
      set -gx PATH $PATH "$_nephdev_agent_dir"
    end
  end
end`
