import { rmSync } from 'node:fs'
import type {
  NephdevdManagedStopCancellation,
  NephdevdManagedStopRequest
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import { claimNephdevdManagedStopDecision } from './nephdevd-managed-stop-decision'
import {
  nephdevdManagedStopRequestPath,
  readNephdevdManagedStopRequest
} from './nephdevd-managed-stop-request'

/** Dispatched stops cannot be canceled; their completion verdict remains authoritative. */
export function cancelNephdevdManagedStop(
  request: NephdevdManagedStopRequest,
  standingCancellation: 'canceled' | null = null
): NephdevdManagedStopCancellation['outcome'] {
  const outcome = standingCancellation ?? claimNephdevdManagedStopDecision(request, 'canceled')
  if (outcome === 'canceled') {
    withdrawNephdevdManagedStopRequest(request)
  }
  return outcome
}

export function withdrawNephdevdManagedStopRequest(request: NephdevdManagedStopRequest): void {
  const path = nephdevdManagedStopRequestPath(request.instance)
  try {
    if (readNephdevdManagedStopRequest(path).transactionId === request.transactionId) {
      rmSync(path, { force: true })
    }
  } catch {
    // The persisted decision fences this transaction even if its request is gone.
  }
}
