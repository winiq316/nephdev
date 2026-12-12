/** Which census an activation may plan on, and when it asks the candidate which daemons are alive. */
import type { NephdevdDeployOptions } from '../install/nephdevd-remote-deploy'
import type { NephdevdActivationRecord } from './nephdevd-activation-record'
import { planNephdevdUpdate, type NephdevdUpdateForce } from './nephdevd-update-plan'
import {
  isAnsweredNephdevdTerminalCensus,
  type NephdevdTerminalCensus,
  UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import {
  censusNeedsHostDaemonProtocols,
  CURRENT_NEPHDEVD_DAEMON_PROTOCOL
} from './nephdevd-daemon-protocol-crossing'

export type NephdevdUpdatePlan = ReturnType<typeof planNephdevdUpdate>

export function countedLockedRecord(
  options: Pick<NephdevdDeployOptions, 'censusRecord'>,
  record: NephdevdActivationRecord
): boolean {
  const counted = options.censusRecord
  return (
    !counted || (counted.active === record.active && counted.activatedAt === record.activatedAt)
  )
}

/** A census of another incumbent cannot authorize stopping this one. */
export function censusForLockedRecord(
  options: Pick<NephdevdDeployOptions, 'censusRecord' | 'census'>,
  record: NephdevdActivationRecord
): NephdevdTerminalCensus {
  return countedLockedRecord(options, record) ? options.census : UNVERIFIABLE_NEPHDEVD_TERMINAL_CENSUS
}

/** Old hosts cannot name mixed generations, nor a dead daemon count sessions; the candidate can. */
export function asksCandidateForLiveDaemons(
  census: NephdevdTerminalCensus,
  force: NephdevdUpdateForce | undefined
): boolean {
  // Only full force probes an uncounted census: a failed probe must not mark a deferred host incompatible.
  return (
    censusNeedsHostDaemonProtocols(census) ||
    // A stopped incumbent leaves only daemons to rule out, and only the candidate can (#52171).
    census.incumbentStopped === true ||
    (force === true && census.liveSessions === null && isAnsweredNephdevdTerminalCensus(census))
  )
}

/** Whether a deferral may still clear once the candidate names the live daemons. */
export function awaitsCandidateDaemonProbe(
  census: NephdevdTerminalCensus,
  plan: NephdevdUpdatePlan,
  asksCandidate: boolean
): boolean {
  return (
    asksCandidate &&
    plan.action === 'defer' &&
    (plan.code === 'nephdevd_update_daemon_protocol_unverifiable' || census.incumbentStopped === true)
  )
}

export function nephdevdUpdatePlanner(
  record: NephdevdActivationRecord,
  candidateVersion: string,
  force: NephdevdUpdateForce | undefined
): (census: NephdevdTerminalCensus, hostDaemonProtocols?: readonly number[]) => NephdevdUpdatePlan {
  return (census, hostDaemonProtocols) =>
    planNephdevdUpdate({
      record,
      candidateVersion,
      census,
      candidateDaemonProtocol: CURRENT_NEPHDEVD_DAEMON_PROTOCOL,
      ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
      ...(force !== undefined ? { force } : {})
    })
}
