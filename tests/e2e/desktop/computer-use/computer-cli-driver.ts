import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { access, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createElectronHomeIsolation } from '../electron-fixtures/electron-home-isolation'

const execFileAsync = promisify(execFile)
const RUNTIME_METADATA_FILE = 'nephdev-runtime.json'
let nephdevDevUserDataPath: string | null = null
let nephdevServeProcess: ChildProcess | null = null
let nephdevServeStdout = ''
let nephdevServeStderr = ''

export type CliResult = {
  stdout: string
  stderr: string
}

type RunNephdevCliOptions = {
  retryMissingRuntimeMetadata?: boolean
}

export async function runNephdevCli(
  args: string[],
  options: RunNephdevCliOptions = {}
): Promise<CliResult> {
  try {
    return await runNephdevCliOnce(args)
  } catch (error) {
    if (
      options.retryMissingRuntimeMetadata !== false &&
      isMissingRuntimeMetadataError(args, error)
    ) {
      // Windows can lose the dev runtime while launching the fixture app; reopen once before the desktop action.
      await ensureNephdevRuntimeLaunched()
      return await runNephdevCliOnce(args)
    }
    throw error
  }
}

async function runNephdevCliOnce(args: string[]): Promise<CliResult> {
  const devCli = join(process.cwd(), 'config/scripts/development/launch/nephdev-dev.mjs')
  const command = process.env.NEPHDEV_COMPUTER_CLI ?? process.execPath
  const cliArgs = process.env.NEPHDEV_COMPUTER_CLI ? args : [devCli, ...args]
  const env = process.env.NEPHDEV_COMPUTER_CLI
    ? { ...process.env }
    : await createComputerE2ERuntimeEnv()
  try {
    const result = await execFileAsync(command, cliArgs, {
      env,
      maxBuffer: 20 * 1024 * 1024
    })
    return { stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (error && typeof error === 'object' && 'stdout' in error && 'stderr' in error) {
      const output = error as { message: string; stdout: string; stderr: string }
      throw new Error(`${output.message}\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`)
    }
    throw error
  }
}

export async function ensureNephdevRuntimeLaunched(): Promise<void> {
  if (!process.env.NEPHDEV_COMPUTER_CLI && process.platform === 'win32') {
    await ensureNephdevRuntimeServed()
    return
  }
  await runNephdevCli(['open', '--json'], { retryMissingRuntimeMetadata: false })
  await waitForNephdevRuntimeReady()
}

export async function stopNephdevRuntime(): Promise<void> {
  const processToStop = nephdevServeProcess
  if (!processToStop?.pid) {
    return
  }
  nephdevServeProcess = null
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(processToStop.pid), '/T', '/F'])
    } catch {
      // The foreground test runtime may already have exited.
    }
    return
  }
  processToStop.kill()
}

export function parseJsonOutput<T>(stdout: string): T {
  return JSON.parse(stdout) as T
}

async function getComputerE2eNephdevDevUserDataPath(): Promise<string> {
  if (!nephdevDevUserDataPath) {
    // Use a fresh profile so a retained dev runtime cannot execute stale provider code.
    nephdevDevUserDataPath = await mkdtemp(join(tmpdir(), 'nephdev-computer-runtime-'))
  }
  return nephdevDevUserDataPath
}

async function waitForNephdevRuntimeReady(): Promise<void> {
  const userDataPath = await getComputerE2eNephdevDevUserDataPath()
  const metadataPath = join(userDataPath, RUNTIME_METADATA_FILE)
  const deadline = Date.now() + 15000
  let lastError: unknown = null

  while (Date.now() < deadline) {
    try {
      await access(metadataPath)
      const status = parseJsonOutput<{
        result: { runtime: { reachable: boolean } }
      }>((await runNephdevCli(['status', '--json'], { retryMissingRuntimeMetadata: false })).stdout)
      if (status.result.runtime.reachable) {
        return
      }
    } catch (error) {
      lastError = error
    }
    await delay(250)
  }

  const detail = [
    lastError instanceof Error ? `Last error: ${lastError.message}` : null,
    nephdevServeStdout.trim() ? `serve stdout: ${nephdevServeStdout.trim()}` : null,
    nephdevServeStderr.trim() ? `serve stderr: ${nephdevServeStderr.trim()}` : null
  ]
    .filter(Boolean)
    .join(' ')
  throw new Error(`NephDev runtime metadata was not ready at ${metadataPath}.${detail}`)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function ensureNephdevRuntimeServed(): Promise<void> {
  if (!nephdevServeProcess || nephdevServeProcess.exitCode !== null) {
    const devCli = join(process.cwd(), 'config/scripts/development/launch/nephdev-dev.mjs')
    const env = await createComputerE2ERuntimeEnv()
    nephdevServeStdout = ''
    nephdevServeStderr = ''
    nephdevServeProcess = spawn(process.execPath, [devCli, 'serve', '--no-pairing', '--json'], {
      env,
      windowsHide: true
    })
    nephdevServeProcess.stdout?.on('data', (chunk) => {
      nephdevServeStdout += String(chunk)
    })
    nephdevServeProcess.stderr?.on('data', (chunk) => {
      nephdevServeStderr += String(chunk)
    })
    nephdevServeProcess.once('exit', () => {
      nephdevServeProcess = null
    })
    process.once('exit', () => {
      nephdevServeProcess?.kill()
    })
  }
  await waitForNephdevRuntimeReady()
}

async function createComputerE2ERuntimeEnv(): Promise<NodeJS.ProcessEnv> {
  const userDataDir =
    process.env.NEPHDEV_DEV_USER_DATA_PATH ?? (await getComputerE2eNephdevDevUserDataPath())
  // Strip ELECTRON_RUN_AS_NODE or the Electron child runs as plain Node.
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...inheritedEnv } = process.env
  void _electronRunAsNode
  const isolation = createElectronHomeIsolation({
    inheritedEnv,
    launchEnv: {},
    extraEnv: {},
    userDataDir
  })
  return {
    ...isolation.env,
    // Keep CLI and Electron on the same runtime metadata while fixture HOME/Codex isolation remains in force.
    NEPHDEV_DEV_USER_DATA_PATH: userDataDir
  }
}

function isMissingRuntimeMetadataError(args: string[], error: unknown): boolean {
  if (args[0] !== 'computer') {
    return false
  }
  if (!error || typeof error !== 'object' || !('message' in error)) {
    return false
  }
  const message = String((error as { message?: unknown }).message)
  return (
    message.includes('"code": "runtime_unavailable"') &&
    message.includes('Could not read NephDev runtime metadata')
  )
}
