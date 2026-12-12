// Readiness and instance-lock records must agree before the slot's own build requests a stop.
import { randomUUID } from 'node:crypto'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  selectNephdevdSlotEntryCommand,
  selectNephdevdSlotRuntimeCommand
} from '../install/nephdevd-remote-runtime'
import { readWindowsNephdevdSlotEntry } from '../install/nephdevd-remote-launch-windows'
import {
  parseNephdevdReadinessWaitOutput,
  readNephdevdReadinessNowCommand
} from '../install/nephdevd-remote-readiness-wait'
import { execNephdevdRemote } from '../install/nephdevd-remote-runtime-control'
import { readBoundedNephdevdRemoteRecord } from '../install/nephdevd-remote-record-file'
import { nephdevdSlotDir, type NephdevdSlotOptions } from '../activation/nephdevd-recovery-slot'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  nephdevdWindowsNodeCommandLine,
  nephdevdWindowsSlotOpCommand,
  readNephdevdWindowsEncodedAnswer
} from '../install/nephdevd-remote-windows-node'
import { NEPHDEVD_WINDOWS_RUNTIME_MARKER } from '../host-state/nephdevd-windows-host-script'
import { NEPHDEVD_LOCK_FILE_NAME } from '../../nephdevd/instance-lock/nephdevd-instance-lock'
import { parseNephdevdInstanceLockRecord } from '../../nephdevd/instance-lock/nephdevd-instance-lock-record'
import {
  NEPHDEVD_CANCEL_MANAGED_STOP_FLAG,
  NEPHDEVD_COMPLETE_MANAGED_STOP_FLAG,
  NEPHDEVD_MANAGED_STOP_REQUEST_FILE_FLAG,
  NEPHDEVD_STOP_REQUESTS_CAPABILITY,
  NephdevdManagedStopCancellationSchema,
  NephdevdManagedStopCompletionSchema,
  type NephdevdManagedStopCancellation,
  type NephdevdManagedStopCompletion,
  type NephdevdManagedStopContext,
  type NephdevdManagedStopRequest
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'

const LOCK_RECORD_MAX_BYTES = 64 * 1024

export class NephdevdManagedStopDispatchExpiredError extends Error {
  constructor() {
    super('The admission fence went stale before the stop could be sent. Nephdevd keeps serving.')
  }
}

export function createNephdevdManagedStopRequest(
  context: NephdevdManagedStopContext,
  transactionId: string,
  admissionDeadline?: number
): NephdevdManagedStopRequest {
  const request = { ...context, transactionId, retireIdleDaemon: true as const }
  return admissionDeadline === undefined
    ? { ...request, schemaVersion: 1 }
    : { ...request, schemaVersion: 2, admissionDeadline }
}

export type NephdevdManagedStopTarget =
  | { state: 'ready'; context: NephdevdManagedStopContext; fencedManagedStop: boolean }
  | { state: 'refused'; verdict: 'unverifiable'; code: string; reason: string }

function refused(code: string, reason: string): NephdevdManagedStopTarget {
  return { state: 'refused', verdict: 'unverifiable', code, reason }
}

export async function readRemoteNephdevdManagedStopTarget(
  options: NephdevdSlotOptions,
  version: string
): Promise<NephdevdManagedStopTarget> {
  const slotDir = nephdevdSlotDir(options, version)
  const readiness = parseNephdevdReadinessWaitOutput(
    options.host,
    await execNephdevdRemote(options, readNephdevdReadinessNowCommand(options.host, slotDir))
  )
  if (readiness.state !== 'ready' || !readiness.readiness.health) {
    return refused(
      'nephdevd_managed_stop_readiness_unverifiable',
      `nephdevd ${version} has no readable readiness record, so the running instance is unknown.`
    )
  }
  const { health, runtimeId } = readiness.readiness
  if (health.stopRequests !== NEPHDEVD_STOP_REQUESTS_CAPABILITY) {
    return refused(
      'nephdevd_managed_stop_unsupported',
      `nephdevd ${version} predates managed stop requests; it can only be stopped by signal.`
    )
  }
  const lockPath = joinRemotePath(options.host, options.userDataDir, NEPHDEVD_LOCK_FILE_NAME)
  const lockRead = await readBoundedNephdevdRemoteRecord(options, lockPath, LOCK_RECORD_MAX_BYTES)
  const lock = lockRead.state === 'present' ? parseNephdevdInstanceLockRecord(lockRead.raw) : null
  if (!lock || lock.pid !== health.pid || !runtimeId) {
    return refused(
      'nephdevd_managed_stop_instance_unverifiable',
      `The instance lock does not name the nephdevd ${version} that published readiness.`
    )
  }
  return {
    state: 'ready',
    fencedManagedStop: health.fencedManagedStop === true,
    context: {
      version,
      runtimeId,
      instance: {
        pid: lock.pid,
        startedAtMs: lock.startedAtMs,
        // Newer slots use boot/start ticks to avoid wall-clock drift; older readers drop them.
        ...(lock.linuxStartTicks && lock.bootId
          ? { linuxStartTicks: lock.linuxStartTicks, bootId: lock.bootId }
          : {}),
        nonce: lock.nonce,
        lockPath
      }
    }
  }
}

export async function completeRemoteNephdevdManagedStop(
  options: NephdevdSlotOptions,
  request: NephdevdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<NephdevdManagedStopCompletion> {
  const beforeDispatch =
    stillFenced &&
    (() => {
      if (!stillFenced()) {
        throw new NephdevdManagedStopDispatchExpiredError()
      }
    })
  return NephdevdManagedStopCompletionSchema.parse(
    await runSlotCommand(options, request, NEPHDEVD_COMPLETE_MANAGED_STOP_FLAG, beforeDispatch)
  )
}

export async function cancelRemoteNephdevdManagedStop(
  options: NephdevdSlotOptions,
  request: NephdevdManagedStopRequest
): Promise<NephdevdManagedStopCancellation> {
  return NephdevdManagedStopCancellationSchema.parse(
    await runSlotCommand(options, request, NEPHDEVD_CANCEL_MANAGED_STOP_FLAG)
  )
}

// The slot's own build owns its stop-request format.
async function runSlotCommand(
  options: NephdevdSlotOptions,
  request: NephdevdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<unknown> {
  const slotDir = nephdevdSlotDir(options, request.version)
  const output = isWindowsRemoteHost(options.host)
    ? await runWindowsSlotCommand(options, slotDir, request, flag, beforeDispatch)
    : await execNephdevdRemote(
        options,
        `${selectNephdevdSlotRuntimeCommand(options.host, slotDir, options.nodePath)} && ` +
          `${selectNephdevdSlotEntryCommand(options.host, slotDir)}; ` +
          `unset BUN_BE_BUN BUN_OPTIONS; ` +
          `"$nephdevd_runtime" \${nephdevd_entry:+"$nephdevd_entry"} ${flag} ${quotePosixShell(JSON.stringify(request))}`,
        options.signal,
        beforeDispatch
      )
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    throw new Error('nephdevd managed stop command returned no verifiable answer')
  }
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('nephdevd managed stop command returned no verifiable answer')
  }
  if (!('transactionId' in parsed) || parsed.transactionId !== request.transactionId) {
    throw new Error('nephdevd managed stop command answered another transaction')
  }
  if (
    request.schemaVersion === 2 &&
    (!('schemaVersion' in parsed) ||
      parsed.schemaVersion !== 2 ||
      !('admissionDeadline' in parsed) ||
      parsed.admissionDeadline !== request.admissionDeadline)
  ) {
    throw new Error('nephdevd managed stop command did not confirm the admission deadline')
  }
  if (
    request.schemaVersion === 2 &&
    flag === NEPHDEVD_CANCEL_MANAGED_STOP_FLAG &&
    (!('outcome' in parsed) || (parsed.outcome !== 'canceled' && parsed.outcome !== 'dispatched'))
  ) {
    throw new Error('nephdevd managed stop command did not confirm the stop decision')
  }
  return parsed
}

// Stage JSON on Windows to avoid two command-line quoting layers.
async function runWindowsSlotCommand(
  options: NephdevdSlotOptions,
  slotDir: string,
  request: NephdevdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<string> {
  const slotAnswer = await execNephdevdRemote(
    options,
    nephdevdWindowsSlotOpCommand(options.host, slotDir, 'slot-runtime', [slotDir])
  )
  const runtime = readNephdevdWindowsEncodedAnswer(slotAnswer, NEPHDEVD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this nephdevd slot needs.')
  }
  const entry = readWindowsNephdevdSlotEntry(slotAnswer, options.host, slotDir)
  const staged = joinRemotePath(options.host, slotDir, `.nephdevd-stop-command-${randomUUID()}.json`)
  let removeStaged = true
  try {
    await options.conn.writeFile(staged, JSON.stringify(request), {
      hostPlatform: options.host,
      signal: options.signal
    })
    return await execNephdevdRemote(
      options,
      nephdevdWindowsNodeCommandLine(runtime, [
        ...(entry ? [entry] : []),
        flag,
        NEPHDEVD_MANAGED_STOP_REQUEST_FILE_FLAG,
        staged
      ]),
      options.signal,
      beforeDispatch
    )
  } catch (error) {
    // Unconfirmed commands may still be reading the staged request.
    removeStaged = !isUnconfirmedSshCommandTermination(error)
    throw error
  } finally {
    if (removeStaged) {
      await execNephdevdRemote(
        options,
        nephdevdWindowsSlotOpCommand(options.host, slotDir, 'remove-file', [staged])
      ).catch(() => {})
    }
  }
}
