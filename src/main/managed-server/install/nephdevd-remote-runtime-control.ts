import { NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-profile-preflight'
import {
  nephdevdLaunchCommand,
  parseNephdevdReadinessOutput,
  type NephdevdLaunchSpec,
  type NephdevdReadinessParse
} from './nephdevd-remote-launch'
import {
  hasWindowsNephdevdLaunchReport,
  readWindowsNephdevdLaunchReport,
  readWindowsNephdevdSlotRuntime,
  readWindowsNephdevdSlotEntry,
  windowsNephdevdLaunchCommand,
  windowsNephdevdLaunchRuntimeCommand
} from './nephdevd-remote-launch-windows'
import {
  NEPHDEVD_READINESS_WAIT_MAX_SECONDS,
  nephdevdLaunchExitedDuringWait,
  nephdevdReadinessWaitCommand,
  parseNephdevdReadinessWaitOutput
} from './nephdevd-remote-readiness-wait'
import type { NephdevdHostTransport } from './nephdevd-host-transport'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  execCommand,
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import {
  currentNephdevdFence,
  isNephdevdFenceLost,
  NephdevdFenceLostError,
  posixNephdevdFenceGuard
} from '../activation/nephdevd-activation-fence-scope'
import { nephdevdWindowsHomeOpCommand } from './nephdevd-remote-windows-node'
import { NEPHDEVD_WINDOWS_FENCE_ARG } from '../host-state/nephdevd-windows-host-fence-ops'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

// Pause even after early host answers to avoid a tight retry loop.
const READINESS_RETRY_PAUSE_MS = 1_000

export type NephdevdRemoteExecTarget = {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  /** Locates the runtime store for host-record scripts; required on Windows, unused elsewhere. */
  remoteHome?: string
}

/** A held activation fence must still name this run before any host step. */
export async function execNephdevdRemote(
  target: NephdevdRemoteExecTarget,
  command: string,
  signal = target.signal,
  beforeDispatch?: () => void
): Promise<string> {
  const fence = currentNephdevdFence()
  const run = (line: string): Promise<string> =>
    execCommand(target.conn, line, {
      wrapCommand: target.host.commandDialect !== 'powershell',
      signal
    })
  try {
    if (!fence) {
      beforeDispatch?.()
      return await run(command)
    }
    if (!isWindowsRemoteHost(target.host)) {
      beforeDispatch?.()
      return await run(`${posixNephdevdFenceGuard(fence)} ${command}`)
    }
    // Host ops check ownership internally; other commands need a preceding check.
    if (!command.includes(NEPHDEVD_WINDOWS_FENCE_ARG) && target.remoteHome) {
      await run(nephdevdWindowsHomeOpCommand(target.host, target.remoteHome, 'fence-check', []))
    }
    beforeDispatch?.()
    return await run(command)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    throw isNephdevdFenceLost(error) ? new NephdevdFenceLostError() : error
  }
}

/** Only confirmed failures use fallback; unconfirmed failures and lost fences propagate. */
export function execNephdevdRemoteOr(
  target: NephdevdRemoteExecTarget,
  command: string,
  fallback = ''
): Promise<string> {
  return execNephdevdRemote(target, command).catch((error: unknown) => {
    if (isUnconfirmedSshCommandTermination(error) || error instanceof NephdevdFenceLostError) {
      throw error
    }
    return fallback
  })
}

/** Recovery paths must finish even when the request that started them was cancelled. */
export function withoutAbortSignal<T extends { signal?: AbortSignal }>(
  options: T
): Omit<T, 'signal'> {
  const { signal: _signal, ...rest } = options
  return rest
}

export async function launchNephdevdAndAwaitReadiness(
  target: NephdevdRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: NephdevdLaunchSpec
): Promise<NephdevdReadinessParse> {
  if (isWindowsRemoteHost(target.host)) {
    const slotAnswer = await execNephdevdRemote(
      target,
      windowsNephdevdLaunchRuntimeCommand(target.host, spec.remoteInstallDir)
    )
    const slotRuntime = readWindowsNephdevdSlotRuntime(slotAnswer)
    const slotEntry = readWindowsNephdevdSlotEntry(slotAnswer, target.host, spec.remoteInstallDir)
    readWindowsNephdevdLaunchReport(
      await windowsLaunchReportOutput(
        target,
        windowsNephdevdLaunchCommand(target.host, spec, slotRuntime, slotEntry)
      )
    )
  } else {
    await execNephdevdRemote(
      target,
      nephdevdLaunchCommand(
        target.host,
        spec,
        target.conn.nephdevdLaunchDetach ?? 'nohup',
        (await target.conn.nephdevdLaunchEnv?.({ fullVersion: spec.fullVersion })) ?? []
      )
    )
  }
  const deadline = Date.now() + (target.readinessTimeoutMs ?? NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS)
  const sleep = target.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let last = parseNephdevdReadinessOutput('')
  let lastWaitError: unknown
  // Always read once, even if client scheduling outlasted the deadline.
  for (let first = true; first || Date.now() < deadline; first = false) {
    target.signal?.throwIfAborted()
    const waitSeconds = Math.min(
      NEPHDEVD_READINESS_WAIT_MAX_SECONDS,
      Math.ceil((deadline - Date.now()) / 1000)
    )
    let output: string
    try {
      output = await execNephdevdRemote(
        target,
        nephdevdReadinessWaitCommand(target.host, spec.remoteInstallDir, waitSeconds)
      )
    } catch (error) {
      if (
        (error instanceof Error && error.name === 'AbortError') ||
        isUnconfirmedSshCommandTermination(error) ||
        error instanceof NephdevdFenceLostError
      ) {
        throw error
      }
      // Failed reads do not prove launch failure; stopping here could kill a healthy candidate.
      lastWaitError = error
      console.warn(`[nephdevd] readiness wait failed; retrying: ${errorMessage(error)}`)
      await sleep(READINESS_RETRY_PAUSE_MS)
      continue
    }
    target.signal?.throwIfAborted()
    lastWaitError = undefined
    last = parseNephdevdReadinessWaitOutput(target.host, output)
    // An exited launch answers as the deadline would, so callers attach the same log tail.
    if (last.state !== 'pending' || nephdevdLaunchExitedDuringWait(target.host, output)) {
      return last
    }
    await sleep(READINESS_RETRY_PAUSE_MS)
  }
  if (lastWaitError !== undefined) {
    throw lastWaitError
  }
  return last
}

/** The launcher writes its report before exiting nonzero, so a failed launch still names its cause. */
async function windowsLaunchReportOutput(
  target: NephdevdRemoteExecTarget,
  command: string
): Promise<string> {
  try {
    return await execNephdevdRemote(target, command)
  } catch (error) {
    // Without a report the command error carries the better diagnostic.
    if (isSshCommandExitError(error) && hasWindowsNephdevdLaunchReport(error.stdout)) {
      return error.stdout
    }
    throw error
  }
}
