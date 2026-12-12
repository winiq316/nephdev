import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import {
  NEPHDEVD_MANAGED_STOP_REQUEST_MAX_BYTES,
  NEPHDEVD_MANAGED_STOP_REQUEST_PREFIX,
  NephdevdManagedStopRequestSchema,
  type NephdevdManagedStopContext,
  type NephdevdManagedStopInstance,
  type NephdevdManagedStopRequest
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import {
  readNephdevdInstanceLockRecord,
  type NephdevdLockRecord
} from '../../instance-lock/nephdevd-instance-lock-record'

/** Nonce-scoped paths prevent requests from addressing a previous instance. */
export function nephdevdManagedStopRequestPath(instance: NephdevdManagedStopInstance): string {
  const digest = createHash('sha256').update(instance.nonce).digest('hex')
  return join(dirname(instance.lockPath), `${NEPHDEVD_MANAGED_STOP_REQUEST_PREFIX}.${digest}`)
}

export function readNephdevdManagedStopRequest(path: string): NephdevdManagedStopRequest {
  if (!lstatSync(path).isFile()) {
    throw new Error('nephdevd_managed_stop_request_not_regular_file')
  }
  const { buffer } = readNodeFileSyncWithinLimit(path, NEPHDEVD_MANAGED_STOP_REQUEST_MAX_BYTES)
  return NephdevdManagedStopRequestSchema.parse(JSON.parse(buffer.toString('utf8')))
}

function sameNephdevdManagedStopInstance(
  left: NephdevdManagedStopInstance,
  right: Pick<NephdevdManagedStopInstance, 'pid' | 'startedAtMs' | 'nonce'>
): boolean {
  return (
    left.pid === right.pid && left.startedAtMs === right.startedAtMs && left.nonce === right.nonce
  )
}

export function nephdevdInstanceLockNames(instance: NephdevdManagedStopInstance): boolean {
  return readNephdevdInstanceLockNaming(instance) !== null
}

export function readNephdevdInstanceLockNaming(
  instance: NephdevdManagedStopInstance
): NephdevdLockRecord | null {
  if (!lstatSync(instance.lockPath).isFile()) {
    return null
  }
  const record = readNephdevdInstanceLockRecord(instance.lockPath)
  return record !== null && sameNephdevdManagedStopInstance(instance, record) ? record : null
}

export function validateNephdevdManagedStopRequest(
  context: NephdevdManagedStopContext,
  requestPath: string
): NephdevdManagedStopRequest {
  const request = readNephdevdManagedStopRequest(requestPath)
  if (
    request.version !== context.version ||
    request.runtimeId !== context.runtimeId ||
    // Windows clients and servers may use different separators for the same lock.
    resolve(request.instance.lockPath) !== resolve(context.instance.lockPath) ||
    !sameNephdevdManagedStopInstance(request.instance, context.instance)
  ) {
    throw new Error('nephdevd_managed_stop_request_identity_mismatch')
  }
  if (!nephdevdInstanceLockNames(context.instance)) {
    throw new Error('nephdevd_managed_stop_instance_lock_changed')
  }
  return request
}
