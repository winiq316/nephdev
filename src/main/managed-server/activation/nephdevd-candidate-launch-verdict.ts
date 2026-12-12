import { evaluateNephdevdActivation, type NephdevdActivationVerdict } from './nephdevd-activation-gate'
import { nephdevdActivationTransactionRoot } from './nephdevd-activation-transaction'
import type { NephdevdReadinessParse } from '../install/nephdevd-remote-launch'
import {
  launchNephdevdAndAwaitReadiness,
  type NephdevdRemoteExecTarget
} from '../install/nephdevd-remote-runtime-control'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'

type CandidateLaunchTarget = Parameters<typeof launchNephdevdAndAwaitReadiness>[0] &
  NephdevdRemoteExecTarget & {
    remoteHome: string
    nodePath: string
    userDataDir: string
    bindHost: string
    port: number
  }

/** Rethrow unconfirmed SSH cleanup: it provides no candidate evidence and must never mean rejection. */
export async function launchAndJudgeNephdevdSlot(
  options: CandidateLaunchTarget,
  slot: { remoteInstallDir: string; fullVersion: string; buildHash: string }
): Promise<{ verdict: NephdevdActivationVerdict; launchError: unknown }> {
  let parsed: NephdevdReadinessParse | null = null
  let launchError: unknown
  try {
    parsed = await launchNephdevdAndAwaitReadiness(options, {
      remoteInstallDir: slot.remoteInstallDir,
      nodePath: options.nodePath,
      fullVersion: slot.fullVersion,
      userDataDir: options.userDataDir,
      bindHost: options.bindHost,
      port: options.port,
      activationRoot: nephdevdActivationTransactionRoot(options.host, options.remoteHome)
    })
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    launchError = error
  }
  const verdict = evaluateNephdevdActivation(parsed?.state === 'ready' ? parsed.readiness : null, {
    buildHash: slot.buildHash,
    fullVersion: slot.fullVersion
  })
  return { verdict, launchError }
}
