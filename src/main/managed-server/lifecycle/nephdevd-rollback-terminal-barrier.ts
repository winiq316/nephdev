// Pre-stop census can go stale; only fenced idle-daemon retirement proves snapshot replacement safe.
import {
  readRemoteNephdevdManagedStopTarget,
  type NephdevdManagedStopTarget
} from './nephdevd-managed-remote-stop'
import { settleNephdevdDecommissionStop } from './nephdevd-decommission-stop'
import type { NephdevdSlotOptions } from '../activation/nephdevd-recovery-slot'
import type { NephdevdManagedStopRequest } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-stop-request'

type NephdevdRollbackBarrier =
  | { state: 'retired' }
  | { state: 'withdrawn'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; reason: string }
  /** Exit without proof of idle terminals requires restarting the incumbent. */
  | { state: 'unproven'; reason: string }

export async function readNephdevdRollbackBarrierTarget(
  options: NephdevdSlotOptions,
  version: string
): Promise<NephdevdManagedStopTarget> {
  const target = await readRemoteNephdevdManagedStopTarget(options, version)
  return target.state === 'ready'
    ? target
    : {
        ...target,
        code: 'nephdevd_rollback_terminal_barrier_unavailable',
        reason:
          `${target.reason} A rollback needs nephdevd to prove no terminal runs at its stop; ` +
          'nothing was changed.'
      }
}

export async function stopIncumbentBehindTerminalBarrier(
  options: NephdevdSlotOptions,
  request: NephdevdManagedStopRequest,
  stillFenced: () => boolean
): Promise<NephdevdRollbackBarrier> {
  const settlement = await settleNephdevdDecommissionStop(options, request, stillFenced)
  if (settlement.state === 'withdrawn' || settlement.state === 'unsettled') {
    return { state: settlement.state, reason: settlement.reason }
  }
  if (settlement.retirement === 'retired') {
    return { state: 'retired' }
  }
  return {
    state: 'unproven',
    reason:
      `nephdevd ${request.version} stopped, but its terminal daemon reported ` +
      `${settlement.retirement} work at the stop, so the older snapshot was not restored.`
  }
}

type NephdevdRollbackBarrierRefusal = {
  outcome: 'refused' | 'failed'
  code: string
  reason: string
  retainFence: boolean
  restartIncumbent: boolean
}

/** Only retired daemons permit replacing current state with an older snapshot. */
export function rollbackBarrierRefusal(
  barrier: NephdevdRollbackBarrier
): NephdevdRollbackBarrierRefusal | null {
  switch (barrier.state) {
    case 'retired':
      return null
    case 'withdrawn':
      return {
        outcome: 'failed',
        code: 'nephdevd_rollback_stop_withdrawn',
        reason: barrier.reason,
        retainFence: false,
        restartIncumbent: false
      }
    case 'unsettled':
      return {
        outcome: 'failed',
        code: 'nephdevd_rollback_stop_incomplete',
        reason: `${barrier.reason} Nothing was restored.`,
        retainFence: true,
        restartIncumbent: false
      }
    case 'unproven':
      return {
        outcome: 'refused',
        code: 'nephdevd_rollback_terminals_at_stop',
        reason: barrier.reason,
        retainFence: false,
        restartIncumbent: true
      }
  }
}
