import {
  COMMAND_TOKEN_SCAN_MAX_CHARS,
  getCommandTokenPathBasename
} from '../shell/command-resolution/command-token-scanner'
import { tokenizeCommandLine } from '../agent-status/process/agent-command-line-entrypoint'
import { nephdevCliDisplayToolInput } from './nephdev-cli-display-command'

// The published launcher names per platform, plus the dev build's.
const NEPHDEV_CLI_BASENAME = /^nephdev(?:-dev|-ide)?(?:\.cmd|\.exe)?$/i
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
const TIMEOUT_VALUE_FLAG = /^(?:-[sk]|--signal|--kill-after)$/

/** The arguments of each `nephdev ...` a shell command line runs, in order. Quoted text is an argument, never a command. */
export function nephdevCliInvocations(command: string): string[][] {
  const invocations: string[][] = []
  for (const segment of splitUnquotedSegments(command.slice(0, COMMAND_TOKEN_SCAN_MAX_CHARS))) {
    const tokens = tokenizeCommandLine(segment)
    let index = 0
    while (index < tokens.length) {
      const base = getCommandTokenPathBasename(tokens[index]!)
      if (ENV_ASSIGNMENT.test(tokens[index]!)) {
        index += 1
      } else if (base === 'timeout' || base === 'gtimeout') {
        for (index += 1; index < tokens.length && tokens[index]!.startsWith('-');) {
          if (tokens[index] === '--') {
            index += 1
            break
          }
          index += TIMEOUT_VALUE_FLAG.test(tokens[index]!) ? 2 : 1
        }
        index += 1
      } else {
        break
      }
    }
    const binary = tokens[index]
    if (binary !== undefined && NEPHDEV_CLI_BASENAME.test(getCommandTokenPathBasename(binary))) {
      invocations.push(tokens.slice(index + 1))
    }
  }
  return invocations
}

/** Canonical form a child row carries for a worker wait; raw commands outgrow the operation preview. */
export const NEPHDEV_ORCHESTRATION_WAIT_COMMAND = 'nephdev orchestration check --wait'
/** Canonical form a child row carries for a backgrounded worker-start command. */
export const NEPHDEV_ORCHESTRATION_WORKER_START_COMMAND = 'nephdev orchestration worker-start'

/** A command that blocks on `nephdev orchestration check --wait` is waiting on worker agents, not monitoring. */
export function runsNephdevOrchestrationWait(command: unknown): boolean {
  return (
    typeof command === 'string' &&
    command.includes('orchestration') &&
    nephdevCliInvocations(nephdevCliDisplayToolInput('Bash', command)).some(
      (args) => args[0] === 'orchestration' && args[1] === 'check' && args.includes('--wait')
    )
  )
}

export const runsNephdevOrchestrationWorkerStart = (command: unknown): boolean =>
  typeof command === 'string' &&
  command.includes('orchestration') &&
  nephdevCliInvocations(nephdevCliDisplayToolInput('Bash', command)).some(
    (args) => args[0] === 'orchestration' && args[1] === 'worker-start'
  )

export const isNephdevWorkerStartTool = (name: unknown, input: unknown): boolean =>
  typeof name === 'string' &&
  name.toLowerCase() === 'bash' &&
  input !== null &&
  typeof input === 'object' &&
  'command' in input &&
  runsNephdevOrchestrationWorkerStart(input.command)

/** Splits a command line at `&&`, `||`, `;`, `|` and newlines outside quotes. */
function splitUnquotedSegments(commandLine: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let index = 0; index < commandLine.length; index += 1) {
    const char = commandLine[index]
    if (quote === null && (char === '"' || char === "'")) {
      quote = char
    } else if (quote === char) {
      quote = null
    } else if (quote === null && (char === ';' || char === '|' || char === '&' || char === '\n')) {
      segments.push(current)
      current = ''
      continue
    }
    current += char
  }
  segments.push(current)
  return segments
}
