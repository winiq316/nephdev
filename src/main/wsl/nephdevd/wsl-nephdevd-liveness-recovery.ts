/** C4 recovery uses bounded relaunch backoff, then census before publishing terminal verdicts. Recovery is never a user action, so it needs a confirmed-running distro and never boots one (E9). */
import { NephdevdHostUnsupportedError } from '../../nephdevd/diagnostics/nephdevd-host-unavailable'
import {
  NephdevdManagedIdentityError,
  NephdevdManagedPairingRejectedError
} from '../../managed-server/lifecycle/nephdevd-managed-tunnel-identity'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { wslHostStatusDetailText } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-failure-copy'
import type { WslRunningDistrosRead } from '../discovery/wsl-background-distro-gate'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslNephdevdConnection } from './wsl-nephdevd-connection-types'
import type { WslNephdevdConnectOptions } from './wsl-nephdevd-connection'
import type { WslNephdevdConnectionStatus } from './wsl-nephdevd-connection-status'
import type { WslLivenessVerdict } from './wsl-nephdevd-liveness-verdict'
import type { WslNephdevdReconnectBackoff } from './wsl-nephdevd-reconnect-backoff'

export type WslNephdevdRecoveryReason = 'nephdevd-exited' | 'distro-restarted' | 'distro-stopped'

export type WslNephdevdRecoveryContext = {
  distro: string
  backoff: WslNephdevdReconnectBackoff
  now: () => number
  /** False once the distro stopped being supervised or a newer recovery took over. */
  current: () => boolean
  wait: (delayMs: number) => Promise<void>
  publish: (status: WslNephdevdConnectionStatus) => void
  ensure: (options: WslNephdevdConnectOptions) => Promise<WslNephdevdConnection>
  collectCensus: (connection: WslNephdevdConnection) => Promise<NephdevdTerminalCensus>
  /** Records the new nephdevd's identity and holds a fresh watch. */
  arm: (connection: WslNephdevdConnection) => Promise<void>
  readRunning: () => Promise<WslRunningDistrosRead>
}

/** Ends ready, failed, or with the verdict the background gate found instead (returned). */
export async function recoverWslNephdevd(
  context: WslNephdevdRecoveryContext,
  reason: WslNephdevdRecoveryReason
): Promise<WslLivenessVerdict | null> {
  const terminals = reason === 'nephdevd-exited' ? 'unverifiable' : 'exited'
  for (;;) {
    const decision = context.backoff.next(context.now())
    if (decision.kind === 'give-up') {
      const gaveUp = wslHostStatusDetailText('restartGaveUp', {
        distro: context.distro,
        count: decision.attempts
      })
      context.publish({
        state: 'failed',
        reason: gaveUp.text,
        reasonCode: gaveUp.code,
        reasonParams: gaveUp.params,
        terminals
      })
      return null
    }
    const reconnecting = {
      state: 'reconnecting',
      reason,
      attempt: decision.attempt,
      terminals
    } as const
    context.publish({ ...reconnecting, retryInMs: decision.delayMs })
    await context.wait(decision.delayMs)
    if (!context.current()) {
      return null
    }
    const gate = backgroundRecoveryGate(await context.readRunning(), context.distro)
    if (gate || !context.current()) {
      return gate
    }
    try {
      const connection = await context.ensure({
        status: {
          pending: { ...reconnecting, retryInMs: null },
          ready: { ...reconnecting, reason: 'census', retryInMs: null }
        }
      })
      if (!context.current()) {
        return null
      }
      // Recount before marking terminals; the daemon may have preserved all sessions across nephdevd loss.
      const census = await context.collectCensus(connection)
      await context.arm(connection)
      if (context.current()) {
        context.publish({ state: 'ready', census })
      }
      return null
    } catch (error) {
      console.warn(
        `[wsl] reconnect to ${context.distro} failed:`,
        error instanceof Error ? error.message : error
      )
      if (!context.current()) {
        return null
      }
      // Provably final (unsupported distro, changed account, sealed refusals); an unclassified `foreign` answer may be a restart, so it backs off.
      if (
        error instanceof NephdevdHostUnsupportedError ||
        error instanceof NephdevdManagedPairingRejectedError ||
        (error instanceof NephdevdManagedIdentityError &&
          (error.sealed || error.kind === 'replaced-server'))
      ) {
        context.publish({ state: 'failed', reason: error.message, terminals })
        return null
      }
    }
  }
}

/** null lets a background recovery go ahead: the distro is confirmed running. */
export function backgroundRecoveryGate(
  running: WslRunningDistrosRead,
  distro: string
): WslLivenessVerdict | null {
  if (running.status !== 'confirmed') {
    return { kind: 'unverifiable', reason: 'running-list-unavailable' }
  }
  const key = wslDistroHolderKey(distro)
  return running.distros.some((candidate) => wslDistroHolderKey(candidate) === key)
    ? null
    : { kind: 'distro-stopped', corroborated: false }
}
