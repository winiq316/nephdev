// Exclusive hard links arbitrate stop versus cancel; cancel cannot succeed once dispatch wins.
import { linkSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  NephdevdManagedStopDecisionSchema,
  NephdevdManagedStopRequestSchema,
  type NephdevdManagedStopDecision,
  type NephdevdManagedStopRequest
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import { nephdevdStopReceiptPath, readNephdevdStopReceipt } from './nephdevd-completed-stop-receipt'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

type NephdevdManagedStopDecisionValue = NephdevdManagedStopDecision['decision']

export function readNephdevdManagedStopDecision(
  request: NephdevdManagedStopRequest
): NephdevdManagedStopDecisionValue | null {
  return readNephdevdStopReceipt(request, 'decision', NephdevdManagedStopDecisionSchema)?.decision ?? null
}

export function claimNephdevdManagedStopDecision(
  input: NephdevdManagedStopRequest,
  decision: NephdevdManagedStopDecisionValue
): NephdevdManagedStopDecisionValue
export function claimNephdevdManagedStopDecision(
  input: NephdevdManagedStopRequest,
  decision: NephdevdManagedStopDecisionValue,
  mayClaim: () => boolean
): NephdevdManagedStopDecisionValue | null
export function claimNephdevdManagedStopDecision(
  input: NephdevdManagedStopRequest,
  decision: NephdevdManagedStopDecisionValue,
  mayClaim?: () => boolean
): NephdevdManagedStopDecisionValue | null {
  const request = NephdevdManagedStopRequestSchema.parse(input)
  const path = nephdevdStopReceiptPath(request, 'decision')
  const staged = `${path}.${process.pid}.${randomUUID()}.staged`
  const record: NephdevdManagedStopDecision = {
    schemaVersion: 1,
    kind: 'nephdevd_managed_stop_decision',
    request,
    decision
  }
  if (!writeDurableSecureJsonFile(staged, record)) {
    rmSync(staged, { force: true })
    throw new Error('nephdevd_managed_stop_decision_permissions_unconfirmed')
  }
  try {
    const canClaim = mayClaim?.() ?? true
    if (canClaim) {
      try {
        linkSync(staged, path)
        return decision
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error
        }
      }
    }
    // Expiration prevents a new claim. A committed decision still owns the stop.
    const standing = readNephdevdManagedStopDecision(request)
    if (!standing && canClaim) {
      throw new Error('nephdevd_managed_stop_decision_unverifiable')
    }
    return standing
  } finally {
    try {
      rmSync(staged, { force: true })
    } catch (error) {
      console.warn('[nephdevd] could not remove staged managed-stop decision:', error)
    }
  }
}
