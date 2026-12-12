/** NephDev's Claude status hooks as a plugin folder, for a Claude whose config folder NephDev never hooked. */
export const CLAUDE_HOOK_PLUGIN_DIR_ENV = 'NEPHDEV_CLAUDE_HOOK_PLUGIN_DIR'

export const CLAUDE_HOOK_PLUGIN_NAME = 'nephdev-status-hooks'

// Base64 of the fixed `$ProgressPreference='SilentlyContinue'; ` lead every NephDev -EncodedCommand hook starts with.
const NEPHDEV_ENCODED_HOOK_LEAD =
  'JABQAHIAbwBnAHIAZQBzAHMAUAByAGUAZgBlAHIAZQBuAGMAZQA9ACcAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAnADsA'

/** Matches any NephDev-managed hook command in a settings file: script paths with either separator (JSON-escaped), the native .exe, encoded PowerShell. */
export const CLAUDE_MANAGED_HOOK_COMMAND_PATTERN = String.raw`\.nephdev.{1,2}agent-hooks|nephdev-agent-hook\.exe|-EncodedCommand ${NEPHDEV_ENCODED_HOOK_LEAD}`
