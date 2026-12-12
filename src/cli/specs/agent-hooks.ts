import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const AGENT_HOOK_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'hooks', 'prepare-codex'],
    summary: "Prepare a WSL pane's NephDev-managed Codex home before a shell launch",
    usage: 'nephdev agent hooks prepare-codex',
    allowedFlags: [...LOCAL_COMMAND_FLAGS]
  },
  {
    path: ['agent', 'hooks', 'status'],
    summary: 'Show whether NephDev-managed agent status hooks are enabled',
    usage: 'nephdev agent hooks status [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['nephdev agent hooks status', 'nephdev agent hooks status --json']
  },
  {
    path: ['agent', 'hooks', 'off'],
    summary: 'Disable NephDev-managed agent status hooks and remove local hook entries',
    usage: 'nephdev agent hooks off [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['nephdev agent hooks off']
  },
  {
    path: ['agent', 'hooks', 'on'],
    summary: 'Enable NephDev-managed agent status hooks',
    usage: 'nephdev agent hooks on [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['nephdev agent hooks on']
  }
]
