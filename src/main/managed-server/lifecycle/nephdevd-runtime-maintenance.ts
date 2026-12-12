import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  NephdevdManagedDeployResult,
  NephdevdManagedPastLiveTerminals
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'

import { materializeNephdevdArtifact } from '../../nephdevd/artifact-slots/nephdevd-artifact-materializer'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import { wakeAlreadyActiveNephdevd } from './nephdevd-already-active-wake'
import {
  clearManagedNephdevdUpdateDeferral,
  recordManagedNephdevdUpdateDeferral
} from './nephdevd-managed-update-deferrals'

import {
  isForceableNephdevdDeferral,
  managedNephdevdSlot,
  probeManagedNephdevdReadiness,
  resolveLinkedNephdevdContext
} from './nephdevd-managed-runtime-context'

import type { requireManagedNephdevdEnvironment } from './nephdevd-managed-runtime-context'

import type { NephdevdRemoteContext } from '../install/nephdevd-remote-context'
import { deployNephdevd } from '../install/nephdevd-remote-deploy'
import type { NephdevdDeployOptions } from '../install/nephdevd-remote-deploy'
import type { NephdevdUpdateForce } from '../activation/nephdevd-update-plan'
import { NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/nephdevd-installed-activation'
import {
  pruneManagedNephdevdVersions,
  pruneSupersededNephdevdCandidates
} from './nephdevd-managed-version-gc'

import { clearNephdevdUpdateFailedThisLaunch } from './nephdevd-managed-update-failure-memory'
import {
  admitConfirmedIncumbent,
  admitNephdevdRecordForIntent,
  managedNephdevdUpdateForce
} from './nephdevd-managed-update-decision'
import { collectManagedTerminalCensus } from './nephdevd-terminal-census-client'
import { updateTerminalCounts } from '../activation/nephdevd-fenced-stop'
import { refreshMaintainedNephdevdPairing } from './nephdevd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './nephdevd-managed-lifecycle'
import { withManagedNephdevdLifecycle, followLaunchedServerPort } from './nephdevd-managed-lifecycle'

export async function updateManagedNephdevdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & {
    force?: boolean
    pastLiveTerminals?: NephdevdManagedPastLiveTerminals
    endInProcessTerminals?: boolean
  }
): Promise<NephdevdManagedDeployResult> {
  const { pastLiveTerminals } = args
  // Update anyway keeps Update's version admission even if a caller also passed force.
  const intent = args.force && !pastLiveTerminals ? 'force' : 'update'
  return await withManagedNephdevdLifecycle(userDataPath, args.selector, async (managed) => {
    const admitIntent = admitNephdevdRecordForIntent(intent, getAppEnvironment().getVersion())
    // Checked under the host fence: another desktop may have activated a build since the confirm.
    const admitRecord: NonNullable<NephdevdDeployOptions['admitRecord']> = pastLiveTerminals
      ? admitConfirmedIncumbent(admitIntent, pastLiveTerminals.incumbentVersion)
      : admitIntent
    // A confirmed uncounted census needs full force, which still requires proof no daemon is running.
    const force = managedNephdevdUpdateForce(args)
    const result = await runManagedNephdevdUpdate(
      userDataPath,
      managed,
      await resolveLinkedNephdevdContext(managed.environment, managed.deployment, args.signal),
      { signal: args.signal, force, admitRecord }
    )
    // A completed manual update clears automatic failure suppression; deferred attempts do not.
    if (result.outcome !== 'deferred') {
      clearNephdevdUpdateFailedThisLaunch({ kind: 'ssh', id: managed.deployment.sshTargetId })
    }
    return result
  })
}

export async function runManagedNephdevdUpdate(
  userDataPath: string,
  { environment, deployment }: Awaited<ReturnType<typeof requireManagedNephdevdEnvironment>>,
  context: NephdevdRemoteContext,
  args: {
    force?: NephdevdUpdateForce
    signal?: AbortSignal
    localNephdevdDir?: string
    admitRecord?: NephdevdDeployOptions['admitRecord']
  }
): Promise<NephdevdManagedDeployResult> {
  const { signal } = args
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this update.
  const hold = await holdWslForSshUpgrade(context, signal)
  try {
    signal?.throwIfAborted()
    const { countFirst, ...recount } = updateTerminalCounts((options) =>
      collectManagedTerminalCensus(
        userDataPath,
        environment,
        context.activationRecord,
        undefined,
        options
      )
    )
    const census = await countFirst()
    const localNephdevdDir =
      args.localNephdevdDir ?? (await materializeNephdevdArtifact(context.serverTarget, { signal }))
    const slot = managedNephdevdSlot(context, deployment.remotePort, signal)
    const result = await deployNephdevd({
      ...slot,
      localNephdevdDir,
      target: context.serverTarget,
      census,
      ...recount,
      censusRecord: context.activationRecord,
      force: args.force,
      appVersion: getAppEnvironment().getVersion(),
      ...(args.admitRecord ? { admitRecord: args.admitRecord } : {})
    })
    if (result.outcome === 'installed-not-activated') {
      const deferral = {
        outcome: 'deferred' as const,
        candidateVersion: result.fullVersion,
        code: result.code,
        reason: result.reason,
        // Force may override policy deferrals, including a newer host build.
        forceable:
          isForceableNephdevdDeferral(result) || result.code === NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE
      }
      // Policy refusal is final for this host, not a transient update to retry.
      if (result.code !== NEPHDEVD_ACTIVATION_POLICY_REFUSED_CODE) {
        recordManagedNephdevdUpdateDeferral(environment.id, deferral, context.activationRecord)
      }
      await pruneSupersededNephdevdCandidates(slot, context.serverTarget, result.fullVersion)
      return deferral
    }
    clearManagedNephdevdUpdateDeferral(environment.id)
    const alreadyActive = result.outcome === 'already-active'
    const managed = { environmentId: environment.id, hostLabel: context.target.label }
    const started = alreadyActive && (await wakeAlreadyActiveNephdevd(slot, managed))
    const readiness = await probeManagedNephdevdReadiness(
      context,
      localNephdevdDir,
      result.fullVersion,
      signal
    )
    await pruneManagedNephdevdVersions({
      slot,
      serverTarget: context.serverTarget,
      activeVersion: result.fullVersion,
      readiness
    })
    const updated = await refreshMaintainedNephdevdPairing(userDataPath, environment.id, readiness)
    if (started || result.outcome !== 'already-active') {
      await followLaunchedServerPort(userDataPath, environment.id)
    }
    return {
      outcome: result.outcome === 'already-active' ? 'already-current' : 'updated',
      environment: redactRuntimeEnvironment(updated),
      activeVersion: result.fullVersion
    }
  } finally {
    hold?.release()
  }
}
