// Request shutdown without signaling; only kernel identity, owner change or PID absence proves exit.
import { setTimeout as delay } from 'node:timers/promises'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  NephdevdManagedStopRequestSchema,
  nephdevdManagedStopRequestKey,
  type NephdevdManagedStopInstance,
  type NephdevdManagedStopRequest,
  type NephdevdManagedStopVerdict
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import {
  compareNephdevdProcessIdentity,
  recordedNephdevdProcessIncarnation,
  type NephdevdProcessIdentityReaders,
  type NephdevdRecordedIdentity
} from '../../instance-lock/nephdevd-process-start-time'
import { getPsProcessIdentityAsync } from '../../../daemon/endpoint/identity/daemon-process-identity-query'
import {
  hasErrorCode,
  inspectProcessSignal
} from '../../../daemon/endpoint/identity/daemon-process-inspection'
import { persistNephdevdCompletedStopReceipt } from './nephdevd-completed-stop-receipt'
import { readNephdevdManagedStopDecision } from './nephdevd-managed-stop-decision'
import { withdrawNephdevdManagedStopRequest } from './nephdevd-managed-stop-cancellation'
import {
  nephdevdInstanceLockNames,
  nephdevdManagedStopRequestPath,
  readNephdevdInstanceLockNaming,
  readNephdevdManagedStopRequest
} from './nephdevd-managed-stop-request'
import {
  NEPHDEVD_STOP_COMPLETION_POLL_ATTEMPTS,
  NEPHDEVD_STOP_COMPLETION_POLL_MS
} from './nephdevd-stop-deadlines'

type NephdevdProcessProbe = (pid: number) => 'alive' | 'missing' | 'unverifiable'

export type NephdevdManagedStopCompletionOptions = NephdevdProcessIdentityReaders & {
  probeProcess?: NephdevdProcessProbe
  sleep?: () => Promise<void>
  attempts?: number
  now?: () => Date
}

function defaultProbe(pid: number): ReturnType<NephdevdProcessProbe> {
  const signal = inspectProcessSignal(pid)
  // EPERM proves some process holds the PID; it cannot prove ours exited.
  return signal === 'occupied' ? 'alive' : signal === 'missing' ? 'missing' : 'unverifiable'
}

async function observeInstance(
  instance: NephdevdManagedStopInstance,
  recorded: NephdevdRecordedIdentity,
  options: NephdevdManagedStopCompletionOptions
): Promise<NephdevdManagedStopVerdict> {
  const probe = (options.probeProcess ?? defaultProbe)(instance.pid)
  if (probe !== 'alive') {
    return probe === 'missing' ? 'exited' : 'unverifiable'
  }
  // macOS reads start time by forking setuid ps: run it async so polls never block this loop.
  // Linux procfs, Windows kernel reads and recorded incarnations stay with the sync readers.
  const startedAtMs =
    process.platform !== 'darwin' ||
    options.startedAtMs ||
    recordedNephdevdProcessIncarnation(recorded)
      ? undefined
      : ((await getPsProcessIdentityAsync(instance.pid))?.startedAtMs ?? null)
  // Wall-clock drift alone cannot prove PID reuse.
  const identity = compareNephdevdProcessIdentity(
    instance.pid,
    recorded,
    startedAtMs === undefined ? options : { ...options, startedAtMs: () => startedAtMs }
  )
  return identity === 'differs' ? 'exited' : identity === 'unproven' ? 'unverifiable' : 'live'
}

/** Recover incarnation data from the lock for older clients that omit it. */
function recordedIdentity(instance: NephdevdManagedStopInstance): NephdevdRecordedIdentity {
  if (recordedNephdevdProcessIncarnation(instance)) {
    return instance
  }
  let record: NephdevdRecordedIdentity | null = null
  try {
    record = readNephdevdInstanceLockNaming(instance)
  } catch {
    return instance
  }
  if (!record) {
    return instance
  }
  return { ...instance, ...recordedNephdevdProcessIncarnation(record), identity: record.identity }
}

export async function completeNephdevdManagedStop(
  input: NephdevdManagedStopRequest,
  options: NephdevdManagedStopCompletionOptions = {}
): Promise<NephdevdManagedStopVerdict> {
  const request = NephdevdManagedStopRequestSchema.parse(input)
  const attempts = options.attempts ?? NEPHDEVD_STOP_COMPLETION_POLL_ATTEMPTS
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 240) {
    throw new Error('nephdevd_managed_stop_invalid_attempts')
  }
  const completed = (): 'exited' => {
    persistNephdevdCompletedStopReceipt(request, (options.now ?? (() => new Date()))())
    return 'exited'
  }
  const recorded = recordedIdentity(request.instance)
  let verdict = await observeInstance(request.instance, recorded, options)
  if (verdict !== 'live') {
    return verdict === 'exited' ? completed() : verdict
  }
  if (!lockStillNamesInstance(request.instance)) {
    // A live process that relinquished its lock is no longer ours to address.
    return 'unverifiable'
  }
  if (readNephdevdManagedStopDecision(request) === 'canceled') {
    return 'live'
  }
  const requestPath = nephdevdManagedStopRequestPath(request.instance)
  if (!existingRequestMatches(requestPath, request)) {
    return 'unverifiable'
  }
  if (!writeDurableSecureJsonFile(requestPath, request)) {
    throw new Error('nephdevd_managed_stop_request_permissions_unconfirmed')
  }
  // A cancel between the first check and write had no request file to remove.
  if (readNephdevdManagedStopDecision(request) === 'canceled') {
    withdrawNephdevdManagedStopRequest(request)
    return 'live'
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    await (options.sleep ?? (() => delay(NEPHDEVD_STOP_COMPLETION_POLL_MS)))()
    verdict = await observeInstance(request.instance, recorded, options)
    if (verdict !== 'live') {
      return verdict === 'exited' ? completed() : verdict
    }
  }
  return 'live'
}

function lockStillNamesInstance(instance: NephdevdManagedStopInstance): boolean {
  try {
    return nephdevdInstanceLockNames(instance)
  } catch {
    return false
  }
}

function existingRequestMatches(path: string, request: NephdevdManagedStopRequest): boolean {
  try {
    return (
      nephdevdManagedStopRequestKey(readNephdevdManagedStopRequest(path)) ===
      nephdevdManagedStopRequestKey(request)
    )
  } catch (error) {
    return hasErrorCode(error, 'ENOENT')
  }
}
