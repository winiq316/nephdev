import { LOCAL_COMMAND_FLAGS } from '../arguments/args'
import type { CommandSpec } from '../discovery/command-spec'

export const MEMORY_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['memory', 'read'],
    summary: 'Read shared cross-agent project and workspace memory for seamless continuation',
    usage: 'nephdev memory read [--path <dir>] [--prompt] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'path', 'prompt'],
    notes: [
      'Reads two-tier memory: project-level notes shared across worktrees, plus the active workspace checkpoint and handoff log.',
      'Use --prompt to output a compact token-bounded briefing suitable for seeding a new agent session.'
    ],
    examples: [
      'nephdev memory read',
      'nephdev memory read --prompt',
      'nephdev memory read --path /path/to/worktree --json'
    ]
  },
  {
    path: ['memory', 'checkpoint'],
    summary: 'Save a cross-agent handoff checkpoint for the current workspace',
    usage:
      'nephdev memory checkpoint [--path <dir>] [--agent <name>] [--goal <text>] [--summary <text>] [--decision <text>] [--completed <text>] [--next <text>] [--blocker <text>] [--json]',
    allowedFlags: [
      ...LOCAL_COMMAND_FLAGS,
      'path',
      'agent',
      'goal',
      'summary',
      'decision',
      'completed',
      'next',
      'blocker'
    ],
    repeatableFlags: ['decision', 'completed', 'next', 'blocker'],
    notes: [
      'Records where the current agent stopped so any other agent (Claude Code, Codex, Gemini, Antigravity) can continue seamlessly.',
      'Automatically captures modified git files when run inside a git repository.'
    ],
    examples: [
      'nephdev memory checkpoint --agent claude --goal "Add OAuth" --summary "Implemented token refresh" --next "Wire login button"'
    ]
  },
  {
    path: ['memory', 'project'],
    summary: 'Save persistent project-level memory notes shared across all worktrees',
    usage: 'nephdev memory project --note <text> [--path <dir>] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'path', 'note'],
    repeatableFlags: ['note'],
    examples: [
      'nephdev memory project --note "Always run pnpm check:changed before finishing"',
      'nephdev memory project --note "Prefer dark charcoal N logo"'
    ]
  },
  {
    path: ['memory', 'clear'],
    summary: 'Clear workspace task memory (pass --all to also clear project-level notes)',
    usage: 'nephdev memory clear [--path <dir>] [--all] [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'path', 'all'],
    examples: ['nephdev memory clear', 'nephdev memory clear --all']
  },
  {
    path: ['memory', 'mcp'],
    summary: 'Run the built-in local MCP stdio server exposing cross-agent workspace memory tools',
    usage: 'nephdev memory mcp [--path <dir>]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS, 'path'],
    notes: [
      'Exposes memory_get_workspace_state, memory_save_checkpoint, memory_save_project_note, and memory_clear_workspace over MCP stdio.',
      'Attach this command as a local MCP server in Claude Code, Codex, Gemini, Antigravity, or Cursor.'
    ],
    examples: ['nephdev memory mcp', 'nephdev memory mcp --path /path/to/workspace']
  }
]
