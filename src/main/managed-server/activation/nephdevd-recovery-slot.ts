/** Only positive host evidence proves slot exit. Unanswered probes stay unverifiable and never authorize starting a second slot. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { NephdevdActivationExpectation } from './nephdevd-activation-gate'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { NEPHDEVD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import { readRemoteNephdevdBuildHash } from '../install/nephdevd-remote-build-hash'
import {
  launchNephdevdSlotAndAwaitReadiness,
  NephdevdActiveReadinessError,
  NephdevdLaunchReadinessError,
  probeActiveNephdevdReadiness
} from './nephdevd-active-readiness'
import {
  nephdevdLivenessProbeCommand,
  nephdevdLivenessProvenExited,
  parseNephdevdLiveness,
  type NephdevdLiveness
} from '../install/nephdevd-remote-launch'
import {
  parseNephdevdStopOutcome,
  stopNephdevdCommand,
  type NephdevdStopOutcome
} from '../install/nephdevd-remote-process-control'
import {
  execNephdevdRemote,
  type NephdevdRemoteExecTarget
} from '../install/nephdevd-remote-runtime-control'
import { nephdevdActivationTransactionRoot } from './nephdevd-activation-transaction'
import { heldDataRootOwnerFromNephdevdLog } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-startup-failure'
import {
  initialNephdevdActivationAdmissionCommand,
  parseInitialNephdevdActivationAdmission,
  type NephdevdInitialActivationAdmission
} from './nephdevd-initial-activation-admission'

export const NEPHDEVD_SLOT_STOP_WAIT_SECONDS = 20

export type NephdevdSlotOptions = NephdevdRemoteExecTarget & {
  remoteHome: string
  /** Host Node for legacy slots only; a slot's own runtime marker wins. */
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  readinessTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export type NephdevdSlotIdentity = { version: string; remoteDir: string; buildHash: string }

function expectation(identity: NephdevdSlotIdentity): NephdevdActivationExpectation {
  return { buildHash: identity.buildHash, fullVersion: identity.version }
}

export function nephdevdSlotDir(options: NephdevdSlotOptions, version: string): string {
  return computeRemoteInstallDir(NEPHDEVD_INSTALL_MODEL, options.remoteHome, version)
}

/** Hash installed bytes so readiness must prove the same build. */
export async function resolveNephdevdSlotIdentity(
  options: NephdevdSlotOptions,
  version: string
): Promise<NephdevdSlotIdentity> {
  const remoteDir = nephdevdSlotDir(options, version)
  return { version, remoteDir, buildHash: await readRemoteNephdevdBuildHash(options, remoteDir) }
}

export async function launchNephdevdSlot(
  options: NephdevdSlotOptions,
  identity: NephdevdSlotIdentity
): Promise<ServeReadiness> {
  try {
    return await launchNephdevdSlotAndAwaitReadiness(
      options,
      {
        remoteInstallDir: identity.remoteDir,
        nodePath: options.nodePath,
        fullVersion: identity.version,
        userDataDir: options.userDataDir,
        bindHost: options.bindHost,
        port: options.port,
        // Every SSH launch is client-managed, so every one may idle out and be woken on connect.
        activationRoot: nephdevdActivationTransactionRoot(options.host, options.remoteHome)
      },
      expectation(identity)
    )
  } catch (error) {
    throw await withHeldDataRootCode(options, identity, error)
  }
}

/** Proves the slot serves, starting it only on proven exit. */
export async function ensureNephdevdSlotServing(
  options: NephdevdSlotOptions,
  identity: NephdevdSlotIdentity
): Promise<ServeReadiness> {
  const liveness = parseNephdevdLiveness(
    await execNephdevdRemote(options, nephdevdLivenessProbeCommand(options.host, identity.remoteDir))
  )
  if (liveness === 'LIVE') {
    return probeActiveNephdevdReadiness(
      { ...options, remoteInstallDir: identity.remoteDir },
      expectation(identity)
    )
  }
  if (!nephdevdLivenessProvenExited(liveness)) {
    throw new NephdevdActiveReadinessError(
      'unverifiable',
      `nephdevd ${identity.version} process state is unverifiable.`
    )
  }
  return await launchNephdevdSlot(options, identity)
}

/** nephdevd refused the data root to a live owner that still holds it, so retrying cannot succeed. Usually one this app didn't start; an orphan of ours is stopped the same way. */
async function withHeldDataRootCode(
  options: NephdevdSlotOptions,
  identity: NephdevdSlotIdentity,
  error: unknown
): Promise<unknown> {
  if (!(error instanceof NephdevdLaunchReadinessError)) {
    return error
  }
  const owner = heldDataRootOwnerFromNephdevdLog(error.message)
  if (!owner) {
    return error
  }
  try {
    // nephdevd.log is append-only, so the refusal may predate this launch; the owner it named must still be live
    // with the same start timestamp so a recycled decimal PID cannot be misattributed.
    const admission = await dataRootOwnerAdmission(options, identity.remoteDir)
    if (admission.decision !== 'defer' || admission.livePid !== owner.pid) {
      return error
    }
    if (owner.startedAt !== null && admission.liveStartedAt !== owner.startedAt) {
      return error
    }
    return new NephdevdLaunchReadinessError(error.verdict, error.message, admission.code)
  } catch {
    return error
  }
}

/** `justLaunched` only for a slot this run started; otherwise the readiness PID must agree. */
export async function stopNephdevdSlot(
  options: NephdevdSlotOptions,
  remoteDir: string,
  justLaunched: boolean
): Promise<NephdevdStopOutcome> {
  return parseNephdevdStopOutcome(
    await execNephdevdRemote(
      options,
      stopNephdevdCommand(
        options.host,
        remoteDir,
        justLaunched
          ? { waitSeconds: NEPHDEVD_SLOT_STOP_WAIT_SECONDS, justLaunched: true }
          : { waitSeconds: NEPHDEVD_SLOT_STOP_WAIT_SECONDS, nodePath: options.nodePath }
      )
    )
  )
}

type NephdevdSlotQuiescence = 'exited' | 'other-slot-serving'

/** Prove candidate exit before replacing state and rule out another running slot, unless it already serves. Missing PID files prove nothing: SSH may drop after nohup but before $! is recorded, so inspect data-root ownership. */
export async function quiesceInterruptedNephdevdSlot(
  options: NephdevdSlotOptions,
  /** `null` when nothing was launched, so only `otherSlot` needs ruling out. */
  version: string | null,
  otherSlot: NephdevdSlotIdentity | null
): Promise<NephdevdSlotQuiescence> {
  const remoteDir = version === null ? null : nephdevdSlotDir(options, version)
  const stopped =
    remoteDir === null ? 'already-exited' : await stopNephdevdSlot(options, remoteDir, false)
  let exited = stopped === 'stopped' || stopped === 'already-exited'
  if ((stopped === 'unknown' || stopped === 'unconfirmed') && remoteDir !== null) {
    // No verified answer, e.g. the slot died before readiness; liveness decides.
    exited = nephdevdLivenessProvenExited(await slotLiveness(options, remoteDir))
  }
  if (otherSlot) {
    const other = await slotLiveness(options, otherSlot.remoteDir)
    if (other === 'LIVE' && (exited || stopped === 'no-pid')) {
      // The serving slot holds the instance lock, so a PID-less launch cannot own the state.
      await probeActiveNephdevdReadiness(
        { ...options, remoteInstallDir: otherSlot.remoteDir },
        expectation(otherSlot)
      )
      return 'other-slot-serving'
    }
    if (!nephdevdLivenessProvenExited(other)) {
      throw new NephdevdActiveReadinessError(
        'unverifiable',
        `nephdevd ${version ?? 'candidate'} (${stopped}) and ${otherSlot.version} (${other}) cannot both be ` +
          'ruled out as owners of the shared state; it was not replaced.'
      )
    }
  }
  if (!exited && stopped === 'no-pid' && remoteDir !== null) {
    exited = (await dataRootOwnerAdmission(options, remoteDir)).decision === 'proceed'
  }
  if (!exited) {
    throw new NephdevdActiveReadinessError(
      'unverifiable',
      `nephdevd ${version ?? 'candidate'} could not be confirmed stopped (${stopped}); replacing its state would be unsafe.`
    )
  }
  return 'exited'
}

export async function dataRootOwnerAdmission(
  options: NephdevdSlotOptions,
  remoteDir: string
): Promise<NephdevdInitialActivationAdmission> {
  return parseInitialNephdevdActivationAdmission(
    await execNephdevdRemote(
      options,
      initialNephdevdActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        remoteDir,
        options.nodePath
      )
    )
  )
}

/** A dead `.nephdevd-pid` can name an older launcher's shell; the data-root owner records must be clear too. */
export async function slotProvenStopped(
  options: NephdevdSlotOptions,
  remoteDir: string,
  /** Slots whose runtime may read the owner records when this slot's own runtime is what broke. */
  fallbackRuntimeDirs: readonly string[] = []
): Promise<boolean> {
  if (!nephdevdLivenessProvenExited(await slotLiveness(options, remoteDir))) {
    return false
  }
  for (const dir of [remoteDir, ...fallbackRuntimeDirs]) {
    const output = await execNephdevdRemote(
      options,
      initialNephdevdActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        dir,
        options.nodePath
      )
    ).catch((error: unknown) => {
      // A runtime that exits non-zero answered nothing; a dropped SSH command proves nothing either way.
      if (isUnconfirmedSshCommandTermination(error)) {
        throw error
      }
      return ''
    })
    // Any runtime reads the same owner records; only a silent one (it could not start) tries the next.
    if (/^(CLEAR|LIVE |UNVERIFIABLE )/mu.test(output)) {
      return parseInitialNephdevdActivationAdmission(output).decision === 'proceed'
    }
  }
  return false
}

export async function slotLiveness(
  options: NephdevdSlotOptions,
  remoteDir: string
): Promise<NephdevdLiveness> {
  return parseNephdevdLiveness(
    await execNephdevdRemote(options, nephdevdLivenessProbeCommand(options.host, remoteDir))
  )
}
