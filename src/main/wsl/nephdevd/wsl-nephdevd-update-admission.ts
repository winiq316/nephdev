/** Reuse SSH update admission: keep newer, rolled-back or launch-rejected incumbents serving; fenced activation replans before committing. */
import {
  NEPHDEVD_HOST_NEWER_DEFERRAL_CODE,
  NEPHDEVD_UPDATE_WSL_MOVE_RUNNING_CODE,
  type WslHostDeferredUpdate,
  type WslHostPastLiveTerminals
} from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { refuseNephdevdHostDowngrade } from '../../managed-server/activation/nephdevd-host-version-admission'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { NephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record'
import { readNephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record-store'
import { readNephdevdActivationTransaction } from '../../managed-server/activation/nephdevd-activation-transaction-store'
import { isWaitingNephdevdUpdateDeferral } from '../../managed-server/lifecycle/nephdevd-managed-auto-update'
import {
  managedNephdevdUpdateForce,
  nephdevdUpdateSkipRefusal,
  planNephdevdUpdateForIntent,
  type ManagedNephdevdAutoUpdatePlan,
  type NephdevdUpdateIntent
} from '../../managed-server/lifecycle/nephdevd-managed-update-decision'
import {
  nephdevdUpdateFailureThisLaunch,
  recordNephdevdUpdateFailedThisLaunch,
  type NephdevdUpdateFailure,
  type NephdevdUpdateFailureHost
} from '../../managed-server/lifecycle/nephdevd-managed-update-failure-memory'
import { NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE } from '../../managed-server/activation/nephdevd-installed-activation'
import {
  nephdevdSlotDir,
  slotProvenStopped,
  type NephdevdSlotOptions
} from '../../managed-server/activation/nephdevd-recovery-slot'
import { adoptRunningNephdevdVersion } from '../../managed-server/activation/nephdevd-running-version-adoption'
import type { WslNephdevdLaunch } from './wsl-nephdevd-launch-contract'
import type { NephdevdUpdateForce } from '../../managed-server/activation/nephdevd-update-plan'
import {
  isForceableNephdevdDeferral,
  managedNephdevdDeployPolicy
} from '../../managed-server/lifecycle/nephdevd-managed-runtime-context'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'

type WslNephdevdReadyLaunch = Extract<WslNephdevdLaunch, { outcome: 'ready' }>

export type WslNephdevdUpdateAdmission =
  | {
      action: 'serve'
      version: string
      readiness: ServeReadiness
      deferredUpdate: WslHostDeferredUpdate | null
    }
  /** Another run holds the host fence; a later connect adopts or deploys. */
  | { action: 'defer'; deferredUpdate: WslHostDeferredUpdate }
  /** Deploy this app's build on this record. */
  | { action: 'deploy'; record: NephdevdActivationRecord }

export async function admitWslNephdevdUpdate(args: {
  slot: NephdevdSlotOptions
  record: NephdevdActivationRecord
  candidateVersion: string
  appVersion: string
  host: NephdevdUpdateFailureHost
  intent: NephdevdUpdateIntent
  /** A project move to this distro runs here: a redeploy would cut it off, even when forced. */
  moveRunning?: boolean
}): Promise<WslNephdevdUpdateAdmission> {
  const { record, candidateVersion, appVersion } = args
  const incumbent = record.active
  if (!incumbent) {
    return { action: 'deploy', record }
  }
  const failure = nephdevdUpdateFailureThisLaunch(args.host)
  const plan = planNephdevdUpdateForIntent(args.intent, {
    record,
    candidateVersion,
    appVersion,
    failedBefore: failure !== null
  })
  const heldForMove = args.moveRunning === true && plan.action === 'update'
  if (!heldForMove && (plan.action !== 'skip' || plan.reason === 'current')) {
    return { action: 'deploy', record }
  }
  const adopted = await adoptRunningNephdevdVersion(args.slot, record, candidateVersion).catch(
    async (error: unknown) => {
      // An incumbent proven dead and unable to start has nothing to keep serving; deploy re-plans (#52171).
      const dir = (version: string): string => nephdevdSlotDir(args.slot, version)
      const stopped = await slotProvenStopped(args.slot, dir(incumbent), [
        dir(candidateVersion)
      ]).catch(() => false)
      if (!stopped) {
        throw error
      }
      return null
    }
  )
  if (!adopted) {
    // Nothing active any more: deploy on the record the wake read; its fenced admission re-plans.
    return { action: 'deploy', record: await readNephdevdActivationRecord(args.slot) }
  }
  if ('outcome' in adopted) {
    const { candidateVersion: version, code, reason, forceable } = adopted
    return {
      action: 'defer',
      deferredUpdate: { candidateVersion: version, code, reason, forceable: forceable === true }
    }
  }
  return {
    action: 'serve',
    version: adopted.version,
    readiness: adopted.readiness,
    deferredUpdate:
      adopted.version === candidateVersion
        ? null
        : heldForMove
          ? {
              candidateVersion,
              code: NEPHDEVD_UPDATE_WSL_MOVE_RUNNING_CODE,
              reason:
                'A project is moving to this WSL host; its server updates once the move finishes.',
              forceable: false
            }
          : skippedUpdateHint(plan, failure, record, candidateVersion, appVersion)
  }
}

/** The launch an admission ends in, or the record to deploy on. */
export async function admitWslNephdevdLaunch(
  args: Parameters<typeof admitWslNephdevdUpdate>[0],
  distro: string,
  readyLaunch: (serving: {
    fullVersion: string
    readiness: ServeReadiness
  }) => Promise<WslNephdevdReadyLaunch>
): Promise<WslNephdevdLaunch | NephdevdActivationRecord> {
  const admission = await admitWslNephdevdUpdate(args)
  if (admission.action === 'deploy') {
    return admission.record
  }
  if (admission.action === 'defer') {
    return { outcome: 'deferred', distro, ...admission.deferredUpdate }
  }
  const ready = await readyLaunch({
    fullVersion: admission.version,
    readiness: admission.readiness
  })
  return admission.deferredUpdate ? { ...ready, deferredUpdate: admission.deferredUpdate } : ready
}

/** Offer Update/Force for retriable host deferrals; newer hosts get no hint because Update cannot change that refusal. */
function skippedUpdateHint(
  plan: ManagedNephdevdAutoUpdatePlan,
  failure: NephdevdUpdateFailure | null,
  record: NephdevdActivationRecord,
  candidateVersion: string,
  appVersion: string
): WslHostDeferredUpdate | null {
  if (plan.action !== 'skip') {
    return null
  }
  if (plan.reason === 'failed-before' && failure) {
    return { candidateVersion, ...failure, forceable: true }
  }
  const refusal =
    plan.reason === 'rolled-back'
      ? nephdevdUpdateSkipRefusal(plan, record, candidateVersion, appVersion)
      : null
  return refusal
    ? {
        candidateVersion,
        code: NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE,
        reason: refusal,
        forceable: true
      }
    : null
}

/** Do not retry rejected/thrown incumbent updates this launch, matching SSH. Waits/policy refusals never attempted activation and record no failure. */
export function recordWslNephdevdUpdateFailure(
  host: NephdevdUpdateFailureHost,
  incumbentVersion: string | null,
  failure: NephdevdUpdateFailure | null
): void {
  if (incumbentVersion && failure) {
    recordNephdevdUpdateFailedThisLaunch(host, failure)
  }
}

export function wslNephdevdDeferralFailure(deployed: {
  code: string
  reason: string
}): NephdevdUpdateFailure | null {
  return isWaitingNephdevdUpdateDeferral(deployed.code) ||
    deployed.code === NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE
    ? null
    : { code: deployed.code, reason: deployed.reason }
}

/** A policy refusal over a host a newer NephDev runs gets its own code: an Update cannot pass it. */
export async function wslNephdevdDeferralCode(
  slot: NephdevdSlotOptions,
  deployed: { code: string; fullVersion: string },
  appVersion: string
): Promise<string> {
  if (deployed.code !== NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE) {
    return deployed.code
  }
  const record = await readNephdevdActivationRecord(slot).catch(() => null)
  return record && refuseNephdevdHostDowngrade(record, deployed.fullVersion, appVersion)
    ? NEPHDEVD_HOST_NEWER_DEFERRAL_CODE
    : deployed.code
}

/** The record only once the incumbent is back and no journal awaits recovery; else null. */
export async function readRestoredWslNephdevdRecord(
  slot: NephdevdSlotOptions,
  incumbent: string
): Promise<NephdevdActivationRecord | null> {
  // Unreadable transaction state proves no restoration; preserve the rejection.
  if (await readNephdevdActivationTransaction(slot).catch(() => true)) {
    return null
  }
  const record = await readNephdevdActivationRecord(slot).catch(() => null)
  return record?.active === incumbent ? record : null
}

/**
 * Passing live terminals stays an Update (its admission keeps refusing a newer NephDev's host) and
 * passes only a counted census; only a confirmed Update anyway passes an uncounted one, and plain
 * Force defers that back to the confirm.
 */
export function wslNephdevdDeployForce(
  intent: NephdevdUpdateIntent,
  pastLiveTerminals: WslHostPastLiveTerminals | undefined
): NephdevdUpdateForce | undefined {
  if (pastLiveTerminals) {
    return managedNephdevdUpdateForce({ pastLiveTerminals })
  }
  return intent === 'force' ? 'live-terminals' : undefined
}

/** SSH's deploy policy for this intent, with the force passing live terminals implies. */
export function wslNephdevdDeployPolicy(
  ...[context, appVersion, intent, pastLiveTerminals]: Parameters<typeof managedNephdevdDeployPolicy>
): ReturnType<typeof managedNephdevdDeployPolicy> & { force: NephdevdUpdateForce | undefined } {
  return {
    ...managedNephdevdDeployPolicy(context, appVersion, intent, pastLiveTerminals),
    force: wslNephdevdDeployForce(intent, pastLiveTerminals)
  }
}

/** A deferred deploy as the host row shows it, with whether its census counted no chats. */
export async function wslNephdevdDeferredUpdate(
  slot: NephdevdSlotOptions,
  deployed: { code: string; reason: string; fullVersion: string; forceable?: true },
  appVersion: string,
  incumbent: { version: string | null; census: NephdevdTerminalCensus | undefined }
): Promise<WslHostDeferredUpdate> {
  return {
    candidateVersion: deployed.fullVersion,
    code: await wslNephdevdDeferralCode(slot, deployed, appVersion),
    reason: deployed.reason,
    incumbentVersion: incumbent.version,
    forceable:
      isForceableNephdevdDeferral(deployed) || deployed.code === NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE,
    // Only a counted zero lets passing live terminals proceed; older servers report no chat count.
    ...(incumbent.census?.chatSessions === 0 ? { countedNoChats: true as const } : {}),
    ...(incumbent.census?.incumbentStopped ? { incumbentStopped: true as const } : {})
  }
}
