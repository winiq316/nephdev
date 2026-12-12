// Clear the launching terminal’s inherited NephDev identity so test branches depend on fixture env, not which agent launched runner.
// Clear the launching terminal's identity too: macOS /etc/zshrc and /etc/bashrc source /etc/{zsh,bash}rc_$TERM_PROGRAM.
for (const name of [
  'NEPHDEV_AGENT_SESSION_ID',
  'NEPHDEV_STRUCTURED_SESSION',
  'NEPHDEV_WORKTREE_ID',
  'NEPHDEV_WORKSPACE_ID',
  'NEPHDEV_RUNTIME_SOURCE_ID',
  'NEPHDEV_RUNTIME_SOURCE_INCARNATION',
  'NEPHDEV_RUNTIME_SOURCE_PROFILE_PATH',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID'
]) {
  delete process.env[name]
}
