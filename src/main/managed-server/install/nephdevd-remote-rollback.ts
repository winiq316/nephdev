// Rollback restores a pre-activation snapshot: older builds may not understand newer state.
// Stop, rescue, restore, then launch; the rescue and fenced journal allow recovery of interrupted steps.
import { logNephdevdActivationOutcome } from '../activation/nephdevd-activation-outcome-log'
import type { NephdevdHostTransport } from './nephdevd-host-transport'
import type { NephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import type { NephdevdActivationVerdict } from '../activation/nephdevd-activation-gate'
import type { NephdevdDaemonProtocolFacts } from '../activation/nephdevd-daemon-protocol-crossing'
import { readNephdevdActivationRecord } from '../activation/nephdevd-activation-record-store'
import { sameNephdevdActivationRecord } from '../activation/nephdevd-activation-transaction'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  resolveNephdevdActivationReadinessTimeout,
  withNephdevdActivationLock
} from '../activation/nephdevd-activation-lock'
import { nephdevdActivationFenceRefusal } from '../activation/nephdevd-activation-fence-hold'
import { NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-profile-preflight'
import { rollbackNephdevdLocked } from '../lifecycle/nephdevd-rollback-transition'

export type NephdevdRollbackOptions = {
  conn: NephdevdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  record: NephdevdActivationRecord
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  census: NephdevdTerminalCensus
  /** Close terminal admission, then recount under the host lock; any failure is unverifiable. */
  recountCensus: (admissionFenceId?: string) => Promise<NephdevdTerminalCensus>
  /** Reopen admission if rollback leaves the incumbent serving. */
  releaseIncumbentAdmission: (admissionFenceId?: string) => Promise<void>
  /** Expected hash from the client's copy of the rollback target. */
  targetBuildHash: string
  /** Protocol facts from the same target bytes. */
  targetDaemonProtocol: NephdevdDaemonProtocolFacts
  readinessTimeoutMs?: number
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type NephdevdRollbackResult =
  | { outcome: 'rolled-back'; target: string; discarded: string[]; verdict: NephdevdActivationVerdict }
  | { outcome: 'refused'; code: string; reason: string }
  | { outcome: 'failed'; code: string; reason: string }

export async function rollbackNephdevd(input: NephdevdRollbackOptions): Promise<NephdevdRollbackResult> {
  const options = {
    ...input,
    readinessTimeoutMs: resolveNephdevdActivationReadinessTimeout(
      input.readinessTimeoutMs,
      NEPHDEVD_STARTUP_READINESS_TIMEOUT_MS
    )
  }
  return logNephdevdActivationOutcome(
    `rollback to ${options.record.previous ?? 'none'}`,
    () =>
      withNephdevdActivationLock(
        options,
        async (lock) => {
          if (
            !sameNephdevdActivationRecord(await readNephdevdActivationRecord(options), options.record)
          ) {
            return {
              outcome: 'refused',
              code: 'nephdevd_rollback_record_changed',
              reason:
                'The host activation record changed while this rollback was waiting. Refresh the ' +
                'host state and review the new rollback target before trying again.'
            }
          }
          return rollbackNephdevdLocked(options, lock)
        },
        async () => {
          const { code, reason } = await nephdevdActivationFenceRefusal(options, 'rollback')
          return { outcome: 'refused', code, reason }
        }
      ),
    ['rolled-back']
  )
}
