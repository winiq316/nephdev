import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { NEPHDEV_AGENT_HOOKS_DISABLED_ENV } from '../../shared/agent-hook-listener/transport/agent-hook-suppression-env'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { buildWindowsAgentHookPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'

export type CommandCodeManagedScriptTarget = 'local' | 'posix'

export function buildCommandCodeManagedScript(
  target: CommandCodeManagedScriptTarget = 'local'
): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      `if "%${NEPHDEV_AGENT_HOOKS_DISABLED_ENV}%"=="1" exit /b 0`,
      // The pane may still carry a port and token from before NephDev restarted.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      'if "%NEPHDEV_AGENT_HOOK_TOKEN%"=="" if not "%NEPHDEV_AGENT_HOOK_PORT%"=="" call :sourceEndpointByPort',
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookPostCommand('command-code'),
      'exit /b 0',
      ':sourceEndpointByPort',
      'if not defined APPDATA exit /b 0',
      // CALL reparses arguments, so pass paths through variables and read the port without a child cmd.
      'set "NEPHDEV_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\nephdev-dev\\agent-hooks"',
      'call :scanEndpointDir',
      // Per-worktree profiles live one level down; FOR /R needs a literal root.
      'if not defined NEPHDEV_AGENT_HOOK_TOKEN if exist "%APPDATA%\\nephdev-dev-wt" for /d %%D in ("%APPDATA%\\nephdev-dev-wt\\*") do (',
      '  set "NEPHDEV_COMMAND_CODE_ENDPOINT_DIR=%%~fD\\agent-hooks"',
      '  call :scanEndpointDir',
      ')',
      'set "NEPHDEV_COMMAND_CODE_ENDPOINT_DIR=%APPDATA%\\nephdev\\agent-hooks"',
      'call :scanEndpointDir',
      'exit /b 0',
      ':scanEndpointDir',
      'if defined NEPHDEV_AGENT_HOOK_TOKEN exit /b 0',
      'if exist "%NEPHDEV_COMMAND_CODE_ENDPOINT_DIR%" for /r "%NEPHDEV_COMMAND_CODE_ENDPOINT_DIR%" %%F in (endpoint.cmd) do if exist "%%~fF" (',
      '  set "NEPHDEV_COMMAND_CODE_ENDPOINT_FILE=%%~fF"',
      // A candidate can be locked or disappear between enumeration and FOR /F.
      '  call :maybeSourceEndpoint 2>nul',
      ')',
      'exit /b 0',
      ':maybeSourceEndpoint',
      'if defined NEPHDEV_AGENT_HOOK_TOKEN exit /b 0',
      'for /f "usebackq tokens=1,* delims==" %%K in ("%NEPHDEV_COMMAND_CODE_ENDPOINT_FILE%") do if "%%K"=="set NEPHDEV_AGENT_HOOK_PORT" if "%%L"=="%NEPHDEV_AGENT_HOOK_PORT%" call "%%NEPHDEV_COMMAND_CODE_ENDPOINT_FILE%%" 2>nul',
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    // Command Code strips TOKEN-named variables from hook env; pane identity survives.
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture(),
    `if [ "\${${NEPHDEV_AGENT_HOOKS_DISABLED_ENV}:-}" = 1 ]; then exit 0; fi`,
    ...buildPosixHookSpoolLines('command-code'),
    '__nephdev_read_ancestor_var() {',
    '  __nephdev_name="$1"',
    '  __nephdev_pid="${PPID:-}"',
    '  while [ -n "$__nephdev_pid" ] && [ "$__nephdev_pid" != "0" ] && [ "$__nephdev_pid" != "1" ]; do',
    '    __nephdev_env=""',
    '    if [ -r "/proc/$__nephdev_pid/environ" ]; then',
    '      __nephdev_env=$(tr "\\000" "\\n" < "/proc/$__nephdev_pid/environ" 2>/dev/null)',
    '    fi',
    '    if [ -z "$__nephdev_env" ]; then',
    '      __nephdev_env=$(ps eww -p "$__nephdev_pid" -o command= 2>/dev/null | tr " " "\\n")',
    '    fi',
    // A scrubbed hook may recover identity, but must never cross a background launch.
    `    if printf '%s\\n' "$__nephdev_env" | grep -qx '${NEPHDEV_AGENT_HOOKS_DISABLED_ENV}=1'; then return 1; fi`,
    '    __nephdev_value=$(printf "%s\\n" "$__nephdev_env" | sed -n "s/^${__nephdev_name}=//p" | head -n 1)',
    '    if [ -n "$__nephdev_value" ]; then',
    '      printf "%s\\n" "$__nephdev_value"',
    '      return 0',
    '    fi',
    '    __nephdev_pid=$(ps -o ppid= -p "$__nephdev_pid" 2>/dev/null | tr -d " ")',
    '  done',
    '  return 1',
    '}',
    '__nephdev_fill_token_from_ancestor() {',
    '  __nephdev_value=$(__nephdev_read_ancestor_var NEPHDEV_AGENT_HOOK_TOKEN) || return 0',
    '  [ -n "$__nephdev_value" ] && export "NEPHDEV_AGENT_HOOK_TOKEN=$__nephdev_value"',
    '}',
    '__nephdev_endpoint_value() {',
    '  __nephdev_endpoint_name="$1"',
    '  __nephdev_endpoint_path="$2"',
    '  sed -n "s/^${__nephdev_endpoint_name}=//p" "$__nephdev_endpoint_path" 2>/dev/null | head -n 1',
    '}',
    '__nephdev_fill_from_endpoint_file() {',
    '  __nephdev_endpoint_path="$1"',
    '  [ -r "$__nephdev_endpoint_path" ] || return 0',
    '  __nephdev_endpoint_port=$(__nephdev_endpoint_value NEPHDEV_AGENT_HOOK_PORT "$__nephdev_endpoint_path")',
    '  if [ -n "${NEPHDEV_AGENT_HOOK_PORT:-}" ] && [ -n "$__nephdev_endpoint_port" ] && [ "$__nephdev_endpoint_port" != "$NEPHDEV_AGENT_HOOK_PORT" ]; then',
    '    if [ "$__nephdev_endpoint_path" = "${NEPHDEV_AGENT_HOOK_ENDPOINT:-}" ]; then NEPHDEV_AGENT_HOOK_ENDPOINT=; fi',
    '    return 0',
    '  fi',
    '  for __nephdev_endpoint_name in NEPHDEV_AGENT_HOOK_PORT NEPHDEV_AGENT_HOOK_TOKEN NEPHDEV_AGENT_HOOK_ENV NEPHDEV_AGENT_HOOK_VERSION; do',
    '    eval "__nephdev_current=\\${$__nephdev_endpoint_name:-}"',
    '    [ -z "$__nephdev_current" ] || continue',
    '    __nephdev_endpoint_value=$(__nephdev_endpoint_value "$__nephdev_endpoint_name" "$__nephdev_endpoint_path")',
    '    [ -n "$__nephdev_endpoint_value" ] && export "$__nephdev_endpoint_name=$__nephdev_endpoint_value"',
    '  done',
    '}',
    'if [ -n "$NEPHDEV_AGENT_HOOK_ENDPOINT" ] && [ -r "$NEPHDEV_AGENT_HOOK_ENDPOINT" ]; then',
    '  __nephdev_fill_from_endpoint_file "$NEPHDEV_AGENT_HOOK_ENDPOINT"',
    'fi',
    '# Recover stripped token metadata by matching the preserved loopback port.',
    'if [ -z "$NEPHDEV_AGENT_HOOK_TOKEN" ] && [ -n "$NEPHDEV_AGENT_HOOK_PORT" ]; then',
    '  for endpoint in \\',
    '    "$HOME/Library/Application Support/nephdev-dev/agent-hooks"/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/nephdev-dev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/nephdev-dev/agent-hooks"/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/nephdev-dev/agent-hooks/endpoint.env" \\',
    '    "$HOME/Library/Application Support/nephdev-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/nephdev-dev-wt"/*/agent-hooks/*/endpoint.env \\',
    '    "$HOME/Library/Application Support/nephdev/agent-hooks/endpoint.env" \\',
    '    "${XDG_CONFIG_HOME:-$HOME/.config}/nephdev/agent-hooks/endpoint.env"; do',
    '    [ -r "$endpoint" ] || continue',
    '    endpoint_port=$(sed -n "s/^NEPHDEV_AGENT_HOOK_PORT=//p" "$endpoint" | head -n 1)',
    '    if [ "$endpoint_port" = "$NEPHDEV_AGENT_HOOK_PORT" ]; then',
    '      __nephdev_fill_from_endpoint_file "$endpoint"',
    '      NEPHDEV_AGENT_HOOK_ENDPOINT="$endpoint"',
    '      break',
    '    fi',
    '  done',
    'fi',
    // Last resort for hosts without an endpoint file: read only the token from the parent TUI.
    'if [ -z "$NEPHDEV_AGENT_HOOK_TOKEN" ] && [ -n "$NEPHDEV_PANE_KEY" ] && [ -n "$NEPHDEV_AGENT_HOOK_PORT" ]; then',
    '  NEPHDEV_AGENT_HOOK_ENDPOINT=',
    '  __nephdev_fill_token_from_ancestor',
    'fi',
    'if [ -z "$NEPHDEV_AGENT_HOOK_PORT" ] || [ -z "$NEPHDEV_AGENT_HOOK_TOKEN" ] || [ -z "$NEPHDEV_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Bound stalled posts and keep payloads and tokens off curl argv.
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/command-code',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${NEPHDEV_PANE_KEY}',
        'tabId=${NEPHDEV_TAB_ID}',
        'worktreeId=${NEPHDEV_WORKTREE_ID}',
        'env=${NEPHDEV_AGENT_HOOK_ENV}',
        'version=${NEPHDEV_AGENT_HOOK_VERSION}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
