/** Leads PATH with the managed WSL CLI after startup files ran; an unusable CLI only warns. */
export const WSL_MANAGED_CLI_PATH_RESTORE = `if [ -n "\${NEPHDEV_WSL_CLI_DIR:-}" ]; then
  if [ -x "$NEPHDEV_WSL_CLI_DIR/\${NEPHDEV_CLI_COMMAND:-}" ]; then
    export PATH="$NEPHDEV_WSL_CLI_DIR\${PATH:+:$PATH}"
  else
    printf 'NephDev CLI unavailable: cannot run %s. Check WSL Windows-drive mount options.\\n' "$NEPHDEV_WSL_CLI_DIR/\${NEPHDEV_CLI_COMMAND:-}" >&2
  fi
fi`
