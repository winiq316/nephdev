/** Activate under a durable host fence/journal only after candidate readiness. Recover the incumbent only with safe profile state; retain changed state/snapshot for explicit recovery. */
import { logNephdevdActivationOutcome } from '../activation/nephdevd-activation-outcome-log'
import { join } from 'node:path'
import type { NephdevdHostTransport } from './nephdevd-host-transport'
import type { NephdevdUpdateForce } from '../activation/nephdevd-update-plan'
import { NEPHDEVD_INSTALL_MODEL } from './remote-install-model'
import { computeRemoteInstallDir, readLocalFullVersion } from './remote-versioned-install'
import { readNephdevdActivationRecord } from '../activation/nephdevd-activation-record-store'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import type { NephdevdActivationVerdict } from '../activation/nephdevd-activation-gate'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { installNephdevdBundle } from './nephdevd-remote-install'
import type { InstallLockWait } from './remote-install-lock'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-profile-preflight'
import { materializeNephdevdArtifact } from '../../nephdevd/artifact-slots/nephdevd-artifact-materializer'
import { readNephdevdBundleTarget } from './nephdevd-deployment-target'
import { resolveNephdevdRuntimeTarget } from '../lifecycle/nephdevd-runtime-target'
import {
  nephdevdNodeRuntimeInstallOptions,
  type NodeRuntimeDownloadBudget
} from './nephdevd-node-runtime-install-options'
import {
  nephdevdActivationFenceExists,
  resolveNephdevdActivationReadinessTimeout,
  withNephdevdActivationLock
} from '../activation/nephdevd-activation-lock'
import { activateInstalledNephdevd } from '../activation/nephdevd-installed-activation'
import { nephdevdActivationFenceRefusal } from '../activation/nephdevd-activation-fence-hold'

export type NephdevdDeployOptions = {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  /** An already assembled bundle; otherwise materialize the packaged template for this host. */
  localNephdevdDir?: string
  /** The bundle's runtime target; read from `localNephdevdDir` or probed when absent. */
  target?: NodeRuntimeTarget
  /** Where the pinned runtime archive is cached; defaults beside the nephdevd artifact cache. */
  runtimeCacheRoot?: string
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  /** Caller supplies a protocol-aware census; unanswered host evidence must never become zero live terminals. */
  census: NephdevdTerminalCensus
  /** Bind census to its incumbent record; a changed locked record makes earlier counts unverifiable. */
  censusRecord?: NephdevdActivationRecord
  /** WSL only: the record and fence this connect read moments ago; skips the same pre-upload reads. */
  preRead?: { record: NephdevdActivationRecord; fenceOpen: boolean }
  /** WSL only: a same-version deploy skips its fence; the caller's wake re-checks under its own. */
  sameVersionFencedByCaller?: boolean
  /** Recount under fence just before stopping the same incumbent; uploads may outdate initial counts and failures stay unverifiable. */
  recountCensus: () => Promise<NephdevdTerminalCensus>
  /** Best-effort reopen when incumbent keeps serving; admission also expires server-side. */
  releaseIncumbentAdmission: () => Promise<void>
  force?: NephdevdUpdateForce
  /** The NephDev app version activating, recorded so an older client never downgrades the host. */
  appVersion?: string
  /** Reapply version policy under lock because peer activation/stop may land during upload. */
  admitRecord?: (record: NephdevdActivationRecord, candidateVersion: string) => string | null
  readinessTimeoutMs?: number
  /** WSL only; SSH hosts always re-hash the runtime (see `installNephdevdBundle`). */
  recordedNodeRuntimeProbe?: boolean
  /** WSL only: bounded Node runtime downloads; SSH keeps the default timing. */
  nodeRuntimeDownload?: NodeRuntimeDownloadBudget
  /** WSL only: the host is a distro on this machine (see `installNephdevdBundle`). */
  localWslHost?: boolean
  /** Another install holds this version's lock; lets the UI say what the connect waits for. */
  onInstallLockWait?: (wait: InstallLockWait | null) => void
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type NephdevdDeployResult =
  | { outcome: 'installed-and-activated'; fullVersion: string; verdict: NephdevdActivationVerdict }
  | { outcome: 'already-active'; fullVersion: string }
  | {
      outcome: 'installed-not-activated'
      fullVersion: string
      code: string
      reason: string
      /** The candidate's own preflight or launch check failed; a deferral never sets this. */
      startCheckFailed?: true
      /** This deploy uploaded the slot rather than finding it already installed. */
      freshlyInstalled?: true
      /** Full force may pass this uncounted-census deferral once the candidate proves no daemon. */
      forceable?: true
    }

export async function deployNephdevd(
  input: NephdevdDeployOptions,
  retryClearedFence = true
): Promise<NephdevdDeployResult> {
  const target =
    input.target ??
    (input.localNephdevdDir
      ? readNephdevdBundleTarget(input.localNephdevdDir)
      : await resolveNephdevdRuntimeTarget(input))
  const runtimeCacheRoot =
    input.runtimeCacheRoot ?? join(getAppEnvironment().getPath('userData'), 'nephdevd-artifacts')
  const options = {
    ...input,
    target,
    readinessTimeoutMs: resolveNephdevdActivationReadinessTimeout(
      input.readinessTimeoutMs,
      NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS
    ),
    ...nephdevdNodeRuntimeInstallOptions(target, runtimeCacheRoot, input),
    localNephdevdDir:
      input.localNephdevdDir ?? (await materializeNephdevdArtifact(target, { signal: input.signal }))
  }
  const fullVersion = readLocalFullVersion(options.localNephdevdDir)
  const remoteDir = computeRemoteInstallDir(NEPHDEVD_INSTALL_MODEL, options.remoteHome, fullVersion)
  const held = async (): Promise<NephdevdDeployResult> => {
    const { cleared, ...refusal } = await nephdevdActivationFenceRefusal(options, 'update')
    // Retry one cleared abandoned fence; repeated abandonment must surface to the caller.
    if (cleared && retryClearedFence) {
      return deployNephdevd(
        {
          ...input,
          preRead: undefined,
          sameVersionFencedByCaller: undefined,
          target,
          localNephdevdDir: options.localNephdevdDir
        },
        false
      )
    }
    return { outcome: 'installed-not-activated', fullVersion, ...refusal }
  }
  // Refuse before upload, then re-read both admission inputs under fence.
  const preUploadRecord = options.preRead?.record ?? (await readNephdevdActivationRecord(options))
  const censusRecord = options.censusRecord ?? preUploadRecord
  // An unanswered probe only skips this shortcut; lock acquisition still arbitrates.
  if (
    !options.preRead?.fenceOpen &&
    (await nephdevdActivationFenceExists(options).catch(() => false))
  ) {
    return held()
  }

  const installed = await installNephdevdBundle(options, fullVersion, remoteDir)
  if (options.sameVersionFencedByCaller && preUploadRecord.active === fullVersion) {
    return { outcome: 'already-active', fullVersion }
  }

  const result = await logNephdevdActivationOutcome(
    `update to ${fullVersion}`,
    () =>
      withNephdevdActivationLock(
        options,
        (lock) =>
          activateInstalledNephdevd({ ...options, censusRecord }, fullVersion, remoteDir, lock),
        held
      ),
    ['installed-and-activated', 'already-active']
  )
  return installed === 'uploaded' && result.outcome === 'installed-not-activated'
    ? { ...result, freshlyInstalled: true }
    : result
}
