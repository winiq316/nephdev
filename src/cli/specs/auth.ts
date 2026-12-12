import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// Separate from `nephdev account` (agent accounts): this is the host's own NephDev account.
export const AUTH_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['auth', 'login'],
    summary: "Sign this host's NephDev in to your NephDev account",
    usage: 'nephdev auth login [--org <id|name>] [--switch] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'org', 'switch'],
    notes: [
      'Prints a link to open in any browser, and a code. Sign in there, check the page shows the same code, and approve; nothing is pasted back.',
      'The running NephDev on this host keeps the sign-in; this command never writes it. Start NephDev on this host first.',
      '--switch replaces an account that is already signed in. --org picks the organization when you belong to more than one.'
    ],
    examples: ['nephdev auth login', 'nephdev auth login --org Acme', 'nephdev auth login --switch']
  },
  {
    path: ['auth', 'status'],
    summary: "Show which NephDev account this host's NephDev is signed in to",
    usage: 'nephdev auth status [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Exits 0 when signed in and 1 otherwise.'],
    examples: ['nephdev auth status']
  },
  {
    path: ['auth', 'logout'],
    summary: "Sign this host's NephDev out of its NephDev account",
    usage: 'nephdev auth logout [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    examples: ['nephdev auth logout']
  }
]
