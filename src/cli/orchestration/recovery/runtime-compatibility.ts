import { basename } from 'node:path'
import { RuntimeClientError } from '../../runtime/connection/types'

// A packaged launcher and a shared tool process publish NEPHDEV_CLI_COMMAND as their executable's path.
function compatibilityCommand(
  raw: string | undefined
): 'nephdev' | 'nephdev-ide' | 'nephdev-dev' | undefined {
  const name = basename((raw ?? '').trim().replaceAll('\\', '/'))
    .replace(/\.(exe|cmd)$/i, '')
    .toLowerCase()
  return name === 'nephdev' || name === 'nephdev-ide' || name === 'nephdev-dev' ? name : undefined
}

export function resolveCompatibilityCliCommand(): 'nephdev' | 'nephdev-ide' | 'nephdev-dev' {
  return (
    compatibilityCommand(process.env.NEPHDEV_CLI_COMMAND) ??
    (process.platform === 'linux' ? 'nephdev-ide' : 'nephdev')
  )
}

export function resolvePackagedWindowsCompatibilityCommand(): 'nephdev' | 'nephdev-ide' | undefined {
  if (process.env.NEPHDEV_WINDOWS_PACKAGED_CLI_LAUNCHER !== '1') {
    return undefined
  }
  const command = compatibilityCommand(process.env.NEPHDEV_CLI_COMMAND)
  if (command === 'nephdev' || command === 'nephdev-ide') {
    return command
  }
  throw new RuntimeClientError(
    'invalid_argument',
    'The packaged NephDev launcher did not provide a valid resume command. No question was created.'
  )
}

export async function flushOrchestrationStdout(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    process.stdout.write('', (error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

export function isDevCliInvocation(): boolean {
  return (
    process.env.NEPHDEV_DEV_CLI_INVOCATION === '1' ||
    (process.env.NEPHDEV_USER_DATA_PATH?.includes('nephdev-dev') ?? false)
  )
}

// Linux desktop installs the app CLI as `nephdev-ide` (GNOME's screen reader owns `nephdev`), while
// NephDev terminals advertise their shim via NEPHDEV_CLI_COMMAND, dev launchers are `nephdev-dev`, and
// SSH/headless Node CLIs stay `nephdev`.
export function resolveInvokedCliCommand(): string {
  if (process.platform !== 'linux') {
    return 'nephdev'
  }
  const configured = process.env.NEPHDEV_CLI_COMMAND?.trim()
  if (configured) {
    return basename(configured)
  }
  if (isDevCliInvocation()) {
    return 'nephdev-dev'
  }
  return process.env.ELECTRON_RUN_AS_NODE === '1' ? 'nephdev-ide' : 'nephdev'
}

// Command lines only: leaves `name:nephdev`, paths, `nephdev://`, `nephdev-ide` and quoted `nephdev` names intact.
const CLI_COMMAND_WORD = /(^|[\s`(])nephdev(?=\s|$)/gm
// Recovery prose may embed arbitrary user selector values (e.g. `name:my nephdev project`); rewrite executable positions only.
const NEXT_STEP_CLI_COMMAND_WORD = /(^|[`$']\s*|\b(?:Run|run)\s+)nephdev(?=\s|$)/gm

export function withInvokedCliCommand(text: string): string {
  const command = resolveInvokedCliCommand()
  return command === 'nephdev'
    ? text
    : text.replace(CLI_COMMAND_WORD, (_match, prefix: string) => `${prefix}${command}`)
}

export function withInvokedCliCommandInNextStep(text: string): string {
  const command = resolveInvokedCliCommand()
  return command === 'nephdev'
    ? text
    : text.replace(NEXT_STEP_CLI_COMMAND_WORD, (_match, prefix: string) => `${prefix}${command}`)
}

export function withInvokedCliCommandInErrorData(data: unknown): unknown {
  if (!data || typeof data !== 'object' || !('nextSteps' in data)) {
    return data
  }
  const rawSteps = (data as { nextSteps?: unknown }).nextSteps
  if (!Array.isArray(rawSteps)) {
    return data
  }
  return {
    ...data,
    nextSteps: rawSteps.map((step) =>
      typeof step === 'string' ? withInvokedCliCommandInNextStep(step) : step
    )
  }
}
