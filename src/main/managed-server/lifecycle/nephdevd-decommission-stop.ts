// Lost stop answers are unverifiable; only confirmed exit or cancellation releases the fence.
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  cancelRemoteNephdevdManagedStop,
  completeRemoteNephdevdManagedStop,
  NephdevdManagedStopDispatchExpiredError
} from './nephdevd-managed-remote-stop'
import type { NephdevdSlotOptions } from '../activation/nephdevd-recovery-slot'
import type {
  NephdevdDaemonRetirementVerdict,
  NephdevdManagedStopRequest
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'
import { errorMessage } from '../../../shared/errors/error-message'

type NephdevdDecommissionStopSettlement =
  | { state: 'exited'; retirement: NephdevdDaemonRetirementVerdict }
  /** Confirmed cancellation leaves the incumbent serving. */
  | { state: 'withdrawn'; verdict: 'live' | 'unverifiable'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; verdict: 'live' | 'unverifiable'; reason: string }

export async function settleNephdevdDecommissionStop(
  options: NephdevdSlotOptions,
  request: NephdevdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<NephdevdDecommissionStopSettlement> {
  let verdict: 'live' | 'unverifiable'
  let reason: string
  try {
    const completion = await completeRemoteNephdevdManagedStop(options, request, stillFenced)
    if (completion.verdict === 'exited') {
      // A completion without a recorded outcome proves exit but not retirement.
      return { state: 'exited', retirement: completion.retirement ?? 'unverifiable' }
    }
    verdict = completion.verdict
    reason = `nephdevd ${request.version} did not exit (${completion.verdict}).`
  } catch (error) {
    if (error instanceof NephdevdManagedStopDispatchExpiredError) {
      return { state: 'withdrawn', verdict: 'unverifiable', reason: error.message }
    }
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    verdict = 'unverifiable'
    reason = `The host gave no verifiable stop verdict: ${errorMessage(error)}`
  }
  try {
    const cancellation = await cancelRemoteNephdevdManagedStop(options, request)
    if (cancellation.outcome === 'canceled') {
      return {
        state: 'withdrawn',
        verdict,
        reason: `${reason} The stop request was withdrawn; nephdevd keeps serving.`
      }
    }
    return {
      state: 'unsettled',
      verdict: 'live',
      reason: `${reason} nephdevd already acted on the request and is still stopping.`
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      state: 'unsettled',
      verdict: 'unverifiable',
      reason: `${reason} Withdrawing the request gave no verifiable answer: ${errorMessage(error)}`
    }
  }
}

/** Completion can publish. Recovery first arbitrates with the listener over an unclaimed intent. */
export async function recoverFencedNephdevdStop(
  options: NephdevdSlotOptions,
  request: NephdevdManagedStopRequest
): Promise<NephdevdDecommissionStopSettlement> {
  const cancellation = await cancelRemoteNephdevdManagedStop(options, request)
  return cancellation.outcome === 'canceled'
    ? { state: 'withdrawn', verdict: 'live', reason: 'The unclaimed stop was withdrawn.' }
    : settleNephdevdDecommissionStop(options, request)
}
