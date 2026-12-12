// Journal instance-bound stop under the activation fence; refuse live/unknown terminal census and deactivate only after proven exit.
import { randomUUID } from 'node:crypto'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import {
  readNephdevdActivationRecord,
  writeNephdevdActivationRecord
} from '../activation/nephdevd-activation-record-store'
import { sameNephdevdActivationRecord } from '../activation/nephdevd-activation-transaction'
import { writeNephdevdActivationTransaction } from '../activation/nephdevd-activation-transaction-store'
import { withNephdevdActivationLock } from '../activation/nephdevd-activation-lock'
import { nephdevdActivationFenceRefusal } from '../activation/nephdevd-activation-fence-hold'
import { runFencedStop } from '../activation/nephdevd-fenced-stop'
import {
  committedNephdevdDecommissionRecord,
  createNephdevdDecommissionTransaction,
  withNephdevdDecommissionProcessExited,
  withNephdevdDecommissionStopDispatched
} from '../lifecycle/nephdevd-decommission-transaction'
import {
  createNephdevdManagedStopRequest,
  readRemoteNephdevdManagedStopTarget
} from '../lifecycle/nephdevd-managed-remote-stop'
import { settleNephdevdDecommissionStop } from '../lifecycle/nephdevd-decommission-stop'
import type { NephdevdSlotOptions } from '../activation/nephdevd-recovery-slot'
import type { NephdevdDecommissionResult } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-decommission'
import {
  describeNephdevdLiveWork,
  NEPHDEVD_UPDATE_ADMISSION_FENCE_MS,
  type NephdevdTerminalCensus
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import type { NephdevdTerminalCensusRequestOptions } from '../lifecycle/nephdevd-terminal-census-client'

type NephdevdDecommissionOptions = NephdevdSlotOptions & {
  /** Refuse if the host record changed since caller review. */
  record: NephdevdActivationRecord
  /** Fresh census must prove no live or uncounted terminals. */
  census: NephdevdTerminalCensus
  fencedCensus?: (options: NephdevdTerminalCensusRequestOptions) => Promise<NephdevdTerminalCensus>
  now?: () => Date
}

type Refusal = Extract<NephdevdDecommissionResult, { outcome: 'refused' }>

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

function censusRefusal(census: NephdevdTerminalCensus): Refusal | null {
  if (census.liveSessions === null) {
    return refuse(
      'unverifiable',
      'nephdevd_decommission_census_unavailable',
      'The terminal daemon did not answer a session count, so decommissioning could end ' +
        'running work. Retry when the host answers.'
    )
  }
  if (census.liveSessions > 0) {
    return refuse(
      'live',
      'nephdevd_decommission_terminals_running',
      `This host still has ${describeNephdevdLiveWork(census.liveSessions, census.liveRelays)}. ` +
        'Close them before decommissioning the server.'
    )
  }
  return null
}

export async function decommissionRemoteNephdevd(
  options: NephdevdDecommissionOptions
): Promise<NephdevdDecommissionResult> {
  const now = options.now ?? ((): Date => new Date())
  return withNephdevdActivationLock(
    options,
    async (lock) => {
      const record = await readNephdevdActivationRecord(options)
      if (!sameNephdevdActivationRecord(record, options.record)) {
        return refuse(
          'unverifiable',
          'nephdevd_decommission_record_changed',
          'The host activation record changed since it was reviewed. Refresh and try again.'
        )
      }
      const activeVersion = record.active
      if (!activeVersion) {
        return refuse(
          'unverifiable',
          'nephdevd_decommission_nothing_active',
          'No nephdevd version is active on this host, so there is nothing to decommission.'
        )
      }
      const census = censusRefusal(options.census)
      if (census) {
        return census
      }
      const target = await readRemoteNephdevdManagedStopTarget(options, activeVersion)
      if (target.state === 'refused') {
        return refuse(target.verdict, target.code, target.reason)
      }

      let transaction = createNephdevdDecommissionTransaction({
        transactionId: randomUUID(),
        recordBefore: { ...record, active: activeVersion },
        now: now()
      })
      const prepared = transaction
      const prepare = () => writeNephdevdActivationTransaction(options, prepared)
      const stale = (): Refusal =>
        refuse(
          'unverifiable',
          'nephdevd_decommission_census_stale',
          'The terminal count may have gone stale before stopping the server. Retry when ready.'
        )
      const dispatch = async (admissionDeadline?: number, stillFenced?: () => boolean) => {
        lock.retainOnError()
        const stopRequest = createNephdevdManagedStopRequest(
          target.context,
          transaction.transactionId,
          admissionDeadline
        )
        // Persist the exact request before the command may deliver it.
        transaction = withNephdevdDecommissionStopDispatched(prepared, stopRequest, now())
        await writeNephdevdActivationTransaction(options, transaction)
        if (stillFenced && !stillFenced()) {
          await prepare()
          return { state: 'stale' as const }
        }
        return settleNephdevdDecommissionStop(options, stopRequest, stillFenced)
      }
      let settlement: Awaited<ReturnType<typeof dispatch>>
      const count = options.fencedCensus
      if (target.fencedManagedStop && count) {
        const fenced = await runFencedStop({
          admissionFenceId: transaction.transactionId,
          recountCensus: (admissionFenceId) =>
            count({ admissionFenceId, closeAdmissionForMs: NEPHDEVD_UPDATE_ADMISSION_FENCE_MS }),
          releaseIncumbentAdmission: async (admissionFenceId) => {
            await count({ admissionFenceId, closeAdmissionForMs: 0 })
          },
          now: () => now().getTime(),
          refuse: (recount) => censusRefusal(recount) ?? fencedCensusRefusal(recount),
          prepare,
          stale,
          stop: (stillFenced, deadline) => dispatch(deadline, stillFenced),
          stopMayHaveBeenSent: (result) => result.state === 'unsettled' || result.state === 'exited'
        })
        if ('refused' in fenced) {
          return fenced.refused
        }
        settlement = fenced.stopped
      } else {
        await prepare()
        settlement = await dispatch()
      }
      if (settlement.state === 'stale') {
        return stale()
      }
      if (settlement.state === 'withdrawn') {
        return refuse(settlement.verdict, 'nephdevd_decommission_stop_withdrawn', settlement.reason)
      }
      if (settlement.state === 'unsettled') {
        lock.retain()
        return refuse(settlement.verdict, 'nephdevd_decommission_stop_unsettled', settlement.reason)
      }
      transaction = withNephdevdDecommissionProcessExited(transaction, now())
      await writeNephdevdActivationTransaction(options, transaction)
      await writeNephdevdActivationRecord(options, committedNephdevdDecommissionRecord(transaction))
      return {
        outcome: 'decommissioned',
        version: activeVersion,
        retirement: settlement.retirement
      }
    },
    async () => {
      const refusal = await nephdevdActivationFenceRefusal(options, 'stop')
      return refuse('unverifiable', refusal.code, refusal.reason)
    }
  )
}

function fencedCensusRefusal(census: NephdevdTerminalCensus): Refusal | null {
  if (!census.admissionClosedUntil || census.chatSessions == null) {
    return refuse(
      'unverifiable',
      'nephdevd_decommission_census_unavailable',
      'The server could not fence new launches and count live work. Retry when the host answers.'
    )
  }
  if (census.chatSessions > 0) {
    return refuse(
      'live',
      'nephdevd_decommission_chats_running',
      'Chats are still running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}
