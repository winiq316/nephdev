import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { WslNephdevdLaunch, WslNephdevdDeployOptions } from './wsl-nephdevd-launch-contract'
/** D1/D2b/D8 reuse SSH installation, activation journals/fences and admission over wsl.exe. C5 pairs through the reported loopback port. */
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { NEPHDEVD_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import type { ServeReadiness } from '../../server/serve-readiness'
import { recoverInterruptedNephdevdActivation } from '../../managed-server/activation/nephdevd-activation-recovery'
import { readNephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record-store'
import { materializeNephdevdArtifact } from '../../nephdevd/artifact-slots/nephdevd-artifact-materializer'
import type { NephdevdHostTransport } from '../../managed-server/install/nephdevd-host-transport'
import { nephdevdBoundPort } from '../../managed-server/lifecycle/nephdevd-managed-bound-port'
import { managedNephdevdSlot } from '../../managed-server/lifecycle/nephdevd-managed-runtime-context'
import { isWaitingNephdevdUpdateDeferral } from '../../managed-server/lifecycle/nephdevd-managed-auto-update'
import { clearNephdevdUpdateFailedThisLaunch } from '../../managed-server/lifecycle/nephdevd-managed-update-failure-memory'
import type { NephdevdUpdateIntent } from '../../managed-server/lifecycle/nephdevd-managed-update-decision'
import type { NephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record'
import { errorMessage } from '../../../shared/errors/error-message'
import { pruneWslNephdevdVersionsUntilClean } from './wsl-nephdevd-version-gc-memo'
import { pruneSupersededNephdevdCandidates } from '../../managed-server/lifecycle/nephdevd-managed-version-gc'
import { wakeAlreadyActiveNephdevd } from '../../managed-server/lifecycle/nephdevd-already-active-wake'
import { NephdevdActiveReadinessError } from '../../managed-server/activation/nephdevd-active-readiness'
import { WslDistroNotRunningError } from './wsl-nephdevd-connection-errors'
import { refuseUninstalled } from './wsl-nephdevd-install-refusal'
import {
  deployNephdevd,
  type NephdevdDeployOptions
} from '../../managed-server/install/nephdevd-remote-deploy'
import { isWslMoveUnderwayOnHost } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves'
import { readLocalFullVersion } from '../../managed-server/install/remote-versioned-install'
import { createWslDistroHolder } from '../discovery/wsl-distro-holder'

import { defaultWslNephdevdEnvironmentId, wslNephdevdHostTarget } from './wsl-nephdevd-environment-id'
import { readWslDistroRegistryIdShared } from '../discovery/wsl-distro-registry-id'
import type { WslNephdevdHostTarget } from './wsl-nephdevd-host-target'
import { createWslNephdevdHostTransport } from './wsl-nephdevd-host-transport'
import { holdWslDistroWithContext } from './wsl-nephdevd-held-context'
import { deployWslNephdevdWithOneFence } from './wsl-nephdevd-one-fence-deploy'
import { removeFailedFreshWslNephdevdInstall } from './wsl-nephdevd-failed-install-removal'
import {
  probeWslActiveNephdevd,
  readWslNephdevdPid,
  type WslNephdevdLaunchMode
} from './wsl-nephdevd-active-probe'
import { relaunchAsWslHost } from './wsl-nephdevd-host-relaunch'
import { wslNephdevdConnectStateHints } from './wsl-nephdevd-connect-state-snapshot'
import { readWslNephdevdIncumbent, type WslNephdevdIncumbent } from './wsl-nephdevd-incumbent'
import { adoptUnrecordedWslNephdevd } from './wsl-nephdevd-instance-adoption'
import {
  admitWslNephdevdLaunch,
  readRestoredWslNephdevdRecord,
  recordWslNephdevdUpdateFailure,
  wslNephdevdDeferredUpdate,
  wslNephdevdDeferralFailure,
  wslNephdevdDeployPolicy
} from './wsl-nephdevd-update-admission'
import { withOwnBuildLaunchEnv } from './wsl-nephdevd-own-build-launch-env'
import { WSL_NODE_RUNTIME_DOWNLOAD_BUDGET } from '../execution/wsl-node-runtime-download-budget'

/** Until the persisted deployment record (C7) assigns one, the environment is keyed per distro. */
export { defaultWslNephdevdEnvironmentId }
const userDataPath = (): string => getAppEnvironment().getPath('userData')

export async function deployAndLaunchWslNephdevd(
  distro: string,
  options: WslNephdevdDeployOptions = {}
): Promise<WslNephdevdLaunch> {
  const name = distro.trim()
  if (!name) {
    throw new Error('A WSL distro name is required')
  }
  const target = wslNephdevdHostTarget(name, options)
  const conn = options.createTransport?.(target) ?? createWslNephdevdHostTransport({ target })
  try {
    return await launchOverTransport(name, target, conn, options)
  } finally {
    conn.dispose?.()
  }
}

async function launchOverTransport(
  name: string,
  target: WslNephdevdHostTarget,
  transport: NephdevdHostTransport,
  options: WslNephdevdDeployOptions
): Promise<WslNephdevdLaunch> {
  const { signal } = options
  let ownBuildVersion: string | null = null
  // Set by the serving probe; readyLaunch reads the pid itself for any other version.
  let probed: { fullVersion: string; pid: number | null } | null = null
  const conn = withOwnBuildLaunchEnv(transport, () => ownBuildVersion)
  // Acquire a holder before launch or WSL can idle-stop nephdevd's distro.
  const holder = options.holder ?? createWslDistroHolder({ userDataPath: userDataPath() })
  // Read GUID alongside deploy; failure leaves the record without one.
  const distroId = (options.readRegistryId ?? readWslDistroRegistryIdShared)(name).catch(() => null)
  // No starting-distro stage: the Add boots a cold distro and says so before this; holding one never boots it.
  const first = await holdWslDistroWithContext(name, target, conn, holder, options)
  const { connectState, launchIdentity } = first
  let context = first.context
  const hints = wslNephdevdConnectStateHints(connectState, context.activationRecord)
  const slot = managedNephdevdSlot(context, NEPHDEVD_MANAGED_REMOTE_PORT, signal)
  const recovery = await recoverInterruptedNephdevdActivation(slot, connectState ?? undefined)
  if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
    throw new Error(recovery.reason)
  }
  if (recovery.outcome === 'recovered') {
    context = { ...context, activationRecord: await readNephdevdActivationRecord(slot) }
  }
  // Adopt unrecorded nephdevd before deploy/wake or its instance lock blocks launch.
  const adoption = await adoptUnrecordedWslNephdevd(
    slot,
    context.activationRecord,
    undefined,
    hints.instanceLock(context.activationRecord)
  )
  if (adoption.outcome === 'adopted') {
    context = { ...context, activationRecord: adoption.record }
  }
  await refuseUninstalled(name, options, holder, launchIdentity, context)
  options.onStage?.('installing-server')
  const localNephdevdDir = await materializeNephdevdArtifact(context.serverTarget, {
    signal,
    trustVerificationRecord: true,
    ...(options.templateDir ? { templateDir: options.templateDir } : {})
  })
  const appVersion = getAppEnvironment().getVersion()
  const candidateVersion = readLocalFullVersion(localNephdevdDir)
  ownBuildVersion = candidateVersion
  const failureHost = { kind: 'wsl', id: target.id } as const
  const intent = options.intent ?? 'connect'
  const admit = (record: NephdevdActivationRecord, admitIntent: NephdevdUpdateIntent) =>
    admitWslNephdevdLaunch(
      {
        slot,
        record,
        candidateVersion,
        appVersion,
        host: failureHost,
        intent: admitIntent,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name)
      },
      name,
      readyLaunch
    )
  const admitted = await admit(context.activationRecord, intent)
  if ('outcome' in admitted) {
    return admitted
  }
  context = { ...context, activationRecord: admitted }
  const incumbentVersion = context.activationRecord.active
  // Only version changes need incumbent census; same-version connects deploy as no-ops.
  const incumbent: WslNephdevdIncumbent | null =
    incumbentVersion && incumbentVersion !== candidateVersion
      ? await (options.readIncumbent ?? readWslNephdevdIncumbent)({
          context,
          slot,
          paired: options.pairedOffer ?? null,
          candidateVersion
        })
      : null
  const deployOnce = (extra: Partial<NephdevdDeployOptions>) =>
    deployNephdevd({
      ...slot,
      conn,
      localNephdevdDir,
      target: context.serverTarget,
      ...wslNephdevdDeployPolicy(context, appVersion, intent, options.pastLiveTerminals),
      ...(incumbent
        ? {
            census: incumbent.census,
            recountCensus: incumbent.recount,
            releaseIncumbentAdmission: incumbent.releaseAdmission
          }
        : {}),
      appVersion,
      recordedNodeRuntimeProbe: true,
      localWslHost: true,
      nodeRuntimeDownload: WSL_NODE_RUNTIME_DOWNLOAD_BUDGET,
      onInstallLockWait: options.onInstallLockWait,
      ...extra
    }).catch((error: unknown) => {
      if (!signal?.aborted) {
        recordWslNephdevdUpdateFailure(failureHost, incumbentVersion, {
          code: 'nephdevd_update_failed',
          reason: errorMessage(error)
        })
      }
      throw error
    })
  const { deployed, woken } = await deployWslNephdevdWithOneFence(
    slot,
    deployOnce,
    hints.deployPreRead(context.activationRecord)
  )
  if (deployed.outcome === 'installed-not-activated') {
    await removeFailedFreshWslNephdevdInstall(slot, deployed)
    const failure = wslNephdevdDeferralFailure(deployed)
    recordWslNephdevdUpdateFailure(failureHost, incumbentVersion, failure)
    const restored =
      incumbentVersion && failure ? await readRestoredWslNephdevdRecord(slot, incumbentVersion) : null
    if (restored) {
      // After rollback proof, serve the restored incumbent on this connect too.
      const retried = await admit(restored, 'connect')
      if ('outcome' in retried) {
        return retried
      }
    }
    const deferredUpdate = await wslNephdevdDeferredUpdate(slot, deployed, appVersion, {
      version: incumbentVersion,
      census: incumbent?.census
    })
    // Live-terminal deferrals keep the incumbent serving until Update/Force.
    if (
      incumbentVersion &&
      incumbent?.readiness &&
      isWaitingNephdevdUpdateDeferral(deployed.code) &&
      // Another client may have activated since census; refuse stale incumbent assumptions.
      (await readNephdevdActivationRecord(slot)).active === incumbentVersion
    ) {
      const serving = {
        fullVersion: incumbentVersion,
        readiness: incumbent.readiness
      }
      await pruneSupersededNephdevdCandidates(slot, context.serverTarget, deployed.fullVersion)
      return { ...(await readyLaunch(serving)), deferredUpdate }
    }
    return { outcome: 'deferred', distro: name, ...deferredUpdate }
  }
  clearNephdevdUpdateFailedThisLaunch(failureHost)
  options.onStage?.('connecting')
  // A holder, not a let: control flow would not see the probe closure set it.
  const launch: { mode: WslNephdevdLaunchMode } = { mode: 'unknown' }
  const probe = async () => {
    const answer = await probeWslActiveNephdevd(context, localNephdevdDir, deployed.fullVersion, signal)
    probed = { fullVersion: deployed.fullVersion, pid: answer.pid }
    launch.mode = answer.launch
    return answer.readiness
  }
  let notWslHost: WslHostDeferredUpdate | null = null
  let readiness: ServeReadiness
  if (deployed.outcome === 'already-active') {
    // A stopped distro ended the active slot with it; the one-fence deploy already woke it.
    await (woken ? null : wakeAlreadyActiveNephdevd(slot))
    // Why once more: on a distro still booting, the nephdevd the wake saw serving can exit before
    // the probe; that is a stopped slot to start, not a failed connect.
    readiness = await probe().catch(async (error: unknown) => {
      if (!(error instanceof NephdevdActiveReadinessError) || error.verdict !== 'exited') {
        throw error
      }
      // A `wsl --shutdown` during a no-boot connect must not be undone by this second wake.
      if (options.requireRunning && !(await options.requireRunning())) {
        throw new WslDistroNotRunningError(name)
      }
      await wakeAlreadyActiveNephdevd(slot)
      return probe()
    })
    // Started without the WSL host marker (#43632): restart it as one when no terminal or chat runs.
    if (launch.mode === 'other') {
      const relaunch = await relaunchAsWslHost({
        environmentId: target.id,
        context,
        slot,
        fullVersion: deployed.fullVersion,
        paired: options.pairedOffer ?? null,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name),
        readIncumbent: options.readIncumbent,
        reprobe: async () => ({ readiness: await probe(), launch: launch.mode })
      })
      if (!relaunch.ready) {
        return { outcome: 'deferred', distro: name, ...relaunch.deferredUpdate }
      }
      readiness = relaunch.readiness ?? readiness
      notWslHost = relaunch.deferredUpdate
    }
  } else {
    readiness = await probe()
  }
  await pruneWslNephdevdVersionsUntilClean(target.id, {
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployed.fullVersion,
    readiness
  })
  const ready = await readyLaunch({ fullVersion: deployed.fullVersion, readiness })
  return notWslHost ? { ...ready, deferredUpdate: notWslHost } : ready

  async function readyLaunch(serving: {
    fullVersion: string
    readiness: ServeReadiness
  }): Promise<Extract<WslNephdevdLaunch, { outcome: 'ready' }>> {
    // The serving probe already read it; an admission that serves an incumbent did not.
    const pid =
      probed?.fullVersion === serving.fullVersion
        ? probed.pid
        : await readWslNephdevdPid(context, serving.fullVersion, signal)
    return {
      outcome: 'ready',
      distro: name,
      distroId: await distroId,
      port: nephdevdBoundPort(serving.readiness) ?? NEPHDEVD_MANAGED_REMOTE_PORT,
      fullVersion: serving.fullVersion,
      pid,
      readiness: serving.readiness,
      ...launchIdentity,
      ...(adoption.outcome === 'adopted'
        ? { adoptedInstance: { version: adoption.version, pid: adoption.pid } }
        : {})
    }
  }
}
