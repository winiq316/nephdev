import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const PORTS_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['ports'],
    summary: 'List the listening ports NephDev detected for a workspace',
    usage: 'nephdev ports [--worktree <selector>] [--all] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'worktree', 'all'],
    notes: [
      'Defaults to the NephDev workspace that contains the current directory.',
      'Scans the host the workspace runs on and lists the ports NephDev tied to it, by process working directory (match=cwd) or command line (match=command).',
      '--all lists every listener found on that host, including other workspaces and processes NephDev could not tie to one. A native folder workspace needs --all, because NephDev does not tie ports to folders.',
      'url is the address the dev server printed in an NephDev terminal; it is missing when NephDev did not see one.'
    ],
    examples: [
      'nephdev ports',
      'nephdev ports --worktree branch:feature/login --json',
      'nephdev ports --all',
      "nephdev ports --json | jq -r '.result.ports[0].advertisedUrl'"
    ]
  }
]
