import { writeNephdevdActivationRecord } from '../activation/nephdevd-activation-record-store'
import type { NephdevdActivationRecoveryResult } from '../activation/nephdevd-activation-recovery'
import type { NephdevdDecommissionRecoveryPlan } from './nephdevd-decommission-transaction'
import { recoverFencedNephdevdStop, settleNephdevdDecommissionStop } from './nephdevd-decommission-stop'
import {
  nephdevdLivenessProbeCommand,
  nephdevdLivenessProvenExited,
  parseNephdevdLiveness
} from '../install/nephdevd-remote-launch'
import { execNephdevdRemote } from '../install/nephdevd-remote-runtime-control'
import {
  ensureNephdevdSlotServing,
  nephdevdSlotDir,
  resolveNephdevdSlotIdentity,
  type NephdevdSlotOptions
} from '../activation/nephdevd-recovery-slot'

/** Only proven exit clears an interrupted decommission journal. */
export async function reconcileNephdevdDecommission(
  options: NephdevdSlotOptions,
  plan: NephdevdDecommissionRecoveryPlan
): Promise<NephdevdActivationRecoveryResult> {
  if (plan.action === 'keep-serving') {
    const identity = await resolveNephdevdSlotIdentity(options, plan.version)
    return {
      outcome: 'recovered',
      resolution: 'restored-incumbent',
      activeVersion: plan.version,
      readiness: await ensureNephdevdSlotServing(options, identity)
    }
  }
  if (plan.action === 'resume-stop') {
    const settlement = await (plan.request.schemaVersion === 2
      ? recoverFencedNephdevdStop(options, plan.request)
      : settleNephdevdDecommissionStop(options, plan.request))
    if (settlement.state === 'unsettled') {
      return {
        outcome: 'refused',
        verdict: settlement.verdict,
        code: 'nephdevd_recovery_decommission_unsettled',
        reason: settlement.reason
      }
    }
    if (settlement.state === 'withdrawn') {
      return reconcileNephdevdDecommission(options, {
        action: 'keep-serving',
        version: plan.request.version
      })
    }
    return reconcileNephdevdDecommission(options, {
      action: 'confirm-decommissioned',
      version: plan.request.version,
      record: plan.record
    })
  }
  // Live or unanswered slots retain the fence; only proven exit permits commit.
  const liveness = parseNephdevdLiveness(
    await execNephdevdRemote(
      options,
      nephdevdLivenessProbeCommand(options.host, nephdevdSlotDir(options, plan.version))
    )
  )
  if (!nephdevdLivenessProvenExited(liveness)) {
    return {
      outcome: 'refused',
      verdict: liveness === 'LIVE' ? 'live' : 'unverifiable',
      code: 'nephdevd_recovery_decommissioned_slot_not_exited',
      reason: `nephdevd ${plan.version} is recorded as stopped but is ${liveness.toLowerCase()}.`
    }
  }
  if (plan.record) {
    await writeNephdevdActivationRecord(options, plan.record)
  }
  return { outcome: 'recovered', resolution: 'committed', activeVersion: null, readiness: null }
}
