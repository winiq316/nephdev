// Decorate logged errors with a bounded redacted host tail, never telemetry; missing host evidence preserves the original failure.
import { redactString } from '../../../shared/observability/redactor'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { NEPHDEVD_LOG_FILENAME } from './nephdevd-remote-host-support'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  nephdevdWindowsSlotOpCommand,
  readNephdevdWindowsEncodedAnswer
} from './nephdevd-remote-windows-node'
import { NEPHDEVD_WINDOWS_LOG_TAIL_MARKER } from '../host-state/nephdevd-windows-host-script'
import type { NephdevdRemoteExecTarget } from './nephdevd-remote-runtime-control'

export const NEPHDEVD_LOG_TAIL_LINES = 40
export const NEPHDEVD_LOG_TAIL_MAX_BYTES = 8 * 1024
// Error decoration must not add an unbounded delay.
const NEPHDEVD_LOG_TAIL_TIMEOUT_MS = 10_000

export function nephdevdLogTailCommand(host: RemoteHostPlatform, slotDir: string): string {
  const log = joinRemotePath(host, slotDir, NEPHDEVD_LOG_FILENAME)
  if (isWindowsRemoteHost(host)) {
    return nephdevdWindowsSlotOpCommand(host, slotDir, 'log-tail', [
      log,
      String(NEPHDEVD_LOG_TAIL_MAX_BYTES)
    ])
  }
  return `tail -c ${NEPHDEVD_LOG_TAIL_MAX_BYTES} ${quotePosixShell(log)} 2>/dev/null || true`
}

export function parseNephdevdLogTail(host: RemoteHostPlatform, output: string): string | null {
  const raw = isWindowsRemoteHost(host)
    ? (readNephdevdWindowsEncodedAnswer(output, NEPHDEVD_WINDOWS_LOG_TAIL_MARKER) ?? '')
    : output
  const bounded = Buffer.from(raw, 'utf8').subarray(-NEPHDEVD_LOG_TAIL_MAX_BYTES).toString('utf8')
  const lines = bounded.replace(/\s+$/u, '').split(/\r?\n/u).slice(-NEPHDEVD_LOG_TAIL_LINES)
  const tail = redactString(lines.join('\n'))
  return tail.trim() ? tail : null
}

async function readNephdevdLogTail(
  target: NephdevdRemoteExecTarget,
  slotDir: string
): Promise<string | null> {
  try {
    // Observe cancellation failures without reusing the already-aborted request signal.
    const output = await execCommand(target.conn, nephdevdLogTailCommand(target.host, slotDir), {
      wrapCommand: target.host.commandDialect !== 'powershell',
      timeoutMs: NEPHDEVD_LOG_TAIL_TIMEOUT_MS
    })
    return parseNephdevdLogTail(target.host, output)
  } catch (error) {
    console.warn('[ssh] Could not read the nephdevd.log tail:', error)
    return null
  }
}

export async function withNephdevdLogTail(
  target: NephdevdRemoteExecTarget,
  slotDir: string,
  message: string
): Promise<string> {
  const tail = await readNephdevdLogTail(target, slotDir)
  return tail ? `${message}\nLast lines of nephdevd.log:\n${tail}` : message
}
