import { evaluateNephdevdActivation, type NephdevdActivationExpectation } from './nephdevd-activation-gate'
import {
  nephdevdLivenessProbeCommand,
  parseNephdevdLiveness,
  type NephdevdLaunchSpec,
  type NephdevdReadinessParse
} from '../install/nephdevd-remote-launch'
import {
  execNephdevdRemote,
  launchNephdevdAndAwaitReadiness,
  type NephdevdRemoteExecTarget
} from '../install/nephdevd-remote-runtime-control'
import {
  parseNephdevdReadinessWaitOutput,
  readNephdevdReadinessNowCommand
} from '../install/nephdevd-remote-readiness-wait'
import type { ServeReadiness } from '../../server/serve-readiness'
import { withNephdevdLogTail } from '../install/nephdevd-remote-log-tail'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

type NephdevdReadinessFailureVerdict = 'exited' | 'unverifiable' | 'rejected'

export class NephdevdActiveReadinessError extends Error {
  constructor(
    readonly verdict: NephdevdReadinessFailureVerdict,
    message: string
  ) {
    super(message)
    this.name = 'NephdevdActiveReadinessError'
  }
}

/** A launched nephdevd that did not publish acceptable readiness; inspection failures stay the base error. */
export class NephdevdLaunchReadinessError extends NephdevdActiveReadinessError {
  constructor(
    verdict: NephdevdReadinessFailureVerdict,
    message: string,
    /** A setup deferral code, when the host proved why the launch failed. */
    readonly code?: string
  ) {
    super(verdict, message)
    this.name = 'NephdevdLaunchReadinessError'
  }
}

function gatedReadiness(
  parsed: NephdevdReadinessParse,
  expectation: NephdevdActivationExpectation,
  label: string
): ServeReadiness {
  const readiness = parsed.state === 'ready' ? parsed.readiness : null
  const verdict = evaluateNephdevdActivation(readiness, expectation)
  if (verdict.decision === 'reject') {
    throw new NephdevdActiveReadinessError(
      'rejected',
      `${label} failed its readiness check: ${verdict.reason}`
    )
  }
  if (!readiness) {
    throw new NephdevdActiveReadinessError(
      'rejected',
      `${label} passed activation without a readiness payload.`
    )
  }
  const coverage = nephdevdDaemonCoverageRefusal(readiness)
  if (coverage) {
    throw new NephdevdActiveReadinessError('rejected', `${label} ${coverage}`)
  }
  return readiness
}

/** Require PTY self-test coverage, or handshake on platforms that cannot spawn-probe. Older slots without coverage metadata retain the identity-only gate. */
function nephdevdDaemonCoverageRefusal(readiness: ServeReadiness): string | null {
  const health = readiness.health
  const coverage = health?.terminalDaemon?.selfTest?.coverage
  if (!health || coverage === undefined || coverage === 'pty-spawn') {
    return null
  }
  if (coverage === 'handshake' && health.platform === 'win32') {
    return null
  }
  return (
    `reported terminal-daemon coverage '${String(coverage)}', which does not prove a PTY can ` +
    `be created on ${health.platform}.`
  )
}

export async function probeActiveNephdevdReadiness(
  target: NephdevdRemoteExecTarget & { remoteInstallDir: string },
  expectation: NephdevdActivationExpectation
): Promise<ServeReadiness> {
  assertActiveNephdevdLive(
    await execNephdevdRemote(target, nephdevdLivenessProbeCommand(target.host, target.remoteInstallDir)),
    expectation
  )
  return activeNephdevdReadinessFromOutput(
    target.host,
    await execNephdevdRemote(
      target,
      readNephdevdReadinessNowCommand(target.host, target.remoteInstallDir)
    ),
    expectation
  )
}

/** Throws unless the liveness probe's answer proves the active slot's process is running. */
export function assertActiveNephdevdLive(
  livenessOutput: string,
  expectation: NephdevdActivationExpectation
): void {
  const liveness = parseNephdevdLiveness(livenessOutput)
  if (liveness === 'DEAD') {
    throw new NephdevdActiveReadinessError(
      'exited',
      `nephdevd ${expectation.fullVersion} is recorded active but its process has exited.`
    )
  }
  if (liveness === 'NEVER_LAUNCHED') {
    throw new NephdevdActiveReadinessError(
      'exited',
      `nephdevd ${expectation.fullVersion} is recorded active but was never started from its install directory.`
    )
  }
  if (liveness !== 'LIVE') {
    throw new NephdevdActiveReadinessError(
      'unverifiable',
      `nephdevd ${expectation.fullVersion} process state is unverifiable.`
    )
  }
}

export function activeNephdevdReadinessFromOutput(
  host: RemoteHostPlatform,
  readinessOutput: string,
  expectation: NephdevdActivationExpectation
): ServeReadiness {
  return gatedReadiness(
    parseNephdevdReadinessWaitOutput(host, readinessOutput),
    expectation,
    'The active nephdevd'
  )
}

/** Accept recovery/rollback launches only when they prove the expected build. */
export async function launchNephdevdSlotAndAwaitReadiness(
  target: NephdevdRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: NephdevdLaunchSpec,
  expectation: NephdevdActivationExpectation
): Promise<ServeReadiness> {
  const parsed = await launchNephdevdAndAwaitReadiness(target, spec)
  try {
    return gatedReadiness(parsed, expectation, `nephdevd ${spec.fullVersion}`)
  } catch (error) {
    if (!(error instanceof NephdevdActiveReadinessError)) {
      throw error
    }
    const message = await withNephdevdLogTail(target, spec.remoteInstallDir, error.message)
    throw new NephdevdLaunchReadinessError(error.verdict, message)
  }
}
