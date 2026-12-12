import { describe, expect, it } from 'vitest'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { emptyNephdevdActivationRecord } from '../activation/nephdevd-activation-record'
import { CURRENT_NEPHDEVD_DAEMON_PROTOCOL } from '../activation/nephdevd-daemon-protocol-crossing'
import { planNephdevdUpdate } from '../activation/nephdevd-update-plan'
import { managedNephdevdUpdateForce } from './nephdevd-managed-update-decision'

// What a released nephdevd answers when its daemon never started: no session or in-process count.
const OLDER_SERVER_UNCOUNTED: NephdevdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  answered: true
}

function planWith(force: ReturnType<typeof managedNephdevdUpdateForce>) {
  return planNephdevdUpdate({
    record: { ...emptyNephdevdActivationRecord(), active: 'v1' },
    candidateVersion: 'v2',
    census: OLDER_SERVER_UNCOUNTED,
    candidateDaemonProtocol: CURRENT_NEPHDEVD_DAEMON_PROTOCOL,
    // The candidate proved no daemon alive: the only terminals left run inside nephdevd.
    hostDaemonProtocols: [],
    force
  })
}

describe('managedNephdevdUpdateForce', () => {
  it('keeps a bare force (CLI --force) deferring over an uncounted census', () => {
    const force = managedNephdevdUpdateForce({ force: true })
    expect(force).toBe('live-terminals')
    expect(planWith(force)).toMatchObject({ action: 'defer', forceable: true })
  })

  it('lets a confirmed force (CLI --force --yes) pass once no daemon is alive', () => {
    const force = managedNephdevdUpdateForce({ force: true, endInProcessTerminals: true })
    expect(force).toBe(true)
    expect(planWith(force)).toMatchObject({ action: 'proceed', preservesLiveDaemon: false })
  })

  it('ignores the confirmation without force', () => {
    expect(managedNephdevdUpdateForce({ force: false, endInProcessTerminals: true })).toBe(false)
    expect(managedNephdevdUpdateForce({ endInProcessTerminals: true })).toBeUndefined()
  })

  it('keeps the desktop Update anyway levels', () => {
    expect(
      managedNephdevdUpdateForce({
        force: true,
        pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
      })
    ).toBe(true)
    expect(managedNephdevdUpdateForce({ pastLiveTerminals: { incumbentVersion: 'v1' } })).toBe(
      'live-terminals'
    )
  })
})
