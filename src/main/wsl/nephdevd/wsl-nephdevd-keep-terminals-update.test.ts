import { describe, expect, it } from 'vitest'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import { NEPHDEVD_UPDATE_TERMINALS_RUNNING_CODE } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { emptyNephdevdActivationRecord } from '../../managed-server/activation/nephdevd-activation-record'
import { CURRENT_NEPHDEVD_DAEMON_PROTOCOL } from '../../managed-server/activation/nephdevd-daemon-protocol-crossing'
import { planNephdevdUpdate } from '../../managed-server/activation/nephdevd-update-plan'
import { planNephdevdUpdateForIntent } from '../../managed-server/lifecycle/nephdevd-managed-update-decision'
import { wslHostConnectOptions } from '../host-lifecycle/wsl-host-connect-request'
import { wslNephdevdDeferredUpdate, wslNephdevdDeployForce } from './wsl-nephdevd-update-admission'

const record = { ...emptyNephdevdActivationRecord(), active: 'v1' }

function liveCensus(chatSessions: number | undefined): NephdevdTerminalCensus {
  return {
    liveSessions: 3,
    startedSinceActivation: 0,
    daemonProtocolVersion: CURRENT_NEPHDEVD_DAEMON_PROTOCOL.protocolVersion,
    inProcessSessions: 0,
    ...(chatSessions === undefined ? {} : { chatSessions })
  }
}

function plan(census: NephdevdTerminalCensus, force: ReturnType<typeof wslNephdevdDeployForce>) {
  return planNephdevdUpdate({
    record,
    candidateVersion: 'v2',
    census,
    candidateDaemonProtocol: CURRENT_NEPHDEVD_DAEMON_PROTOCOL,
    ...(force === undefined ? {} : { force })
  })
}

// "Update now (terminals keep running)" is an Update that passes counted live terminals.
const request = wslHostConnectOptions({
  intent: 'update',
  pastLiveTerminals: { incumbentVersion: 'v1' }
})
const keepTerminals = wslNephdevdDeployForce(
  request.intent === 'update' ? 'update' : 'connect',
  request.pastLiveTerminals
)

describe('Update now (terminals keep running) on a WSL host', () => {
  it('passes counted live terminals, which survive on their daemon', () => {
    expect(keepTerminals).toBe('live-terminals')
    expect(plan(liveCensus(0), keepTerminals)).toMatchObject({ action: 'proceed' })
  })

  it('holds while chats run, since the restart would end their turns', () => {
    expect(plan(liveCensus(2), keepTerminals)).toMatchObject({
      action: 'defer',
      code: 'nephdevd_update_chats_running'
    })
    // So the row offers no keep-terminals button while chats run either.
    expect(plan(liveCensus(2), undefined)).toMatchObject({ code: 'nephdevd_update_chats_running' })
    expect(plan(liveCensus(0), undefined)).toMatchObject({
      code: NEPHDEVD_UPDATE_TERMINALS_RUNNING_CODE
    })
  })

  it('holds when the server never counted its chats, unless full force accepts ending them', () => {
    // Servers from before chat counts omit the field; a count that failed reports null.
    for (const unknown of [liveCensus(undefined), { ...liveCensus(0), chatSessions: null }]) {
      expect(plan(unknown, keepTerminals)).toMatchObject({
        action: 'defer',
        code: 'nephdevd_update_chats_uncounted'
      })
      expect(plan(unknown, true)).toMatchObject({ action: 'proceed' })
    }
    // Plain Update reports the same hold, so no row offers passing terminals that loops back here.
    expect(plan(liveCensus(undefined), undefined)).toMatchObject({
      action: 'defer',
      code: 'nephdevd_update_chats_uncounted'
    })
  })

  it('keeps Update admission, so a newer NephDev host still refuses it', () => {
    // Even a request naming Force rides on Update once it passes live terminals.
    const forced = wslHostConnectOptions({
      intent: 'force',
      pastLiveTerminals: { incumbentVersion: 'v1' }
    })
    expect(forced.intent).toBe('update')
    const newerHost = { ...record, activeAppVersion: '2.0.0' }
    expect(
      planNephdevdUpdateForIntent('update', {
        record: newerHost,
        candidateVersion: 'v2',
        appVersion: '1.0.0',
        failedBefore: false
      })
    ).toEqual({ action: 'skip', reason: 'host-newer' })
  })

  it('keeps the confirmed uncounted Update anyway and plain Force levels', () => {
    const uncounted = wslHostConnectOptions({
      pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
    }).pastLiveTerminals
    expect(wslNephdevdDeployForce('update', uncounted)).toBe(true)
    expect(wslNephdevdDeployForce('force', undefined)).toBe('live-terminals')
    expect(wslNephdevdDeployForce('update', undefined)).toBeUndefined()
  })

  it('marks only a deferral whose census counted zero chats as safe to pass', async () => {
    const deployed = { code: NEPHDEVD_UPDATE_TERMINALS_RUNNING_CODE, reason: 'r', fullVersion: 'v2' }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot is read only for a policy refusal
    const slot = {} as never
    const defer = (census: NephdevdTerminalCensus | undefined) =>
      wslNephdevdDeferredUpdate(slot, deployed, '1.0.0', { version: 'v1', census })
    expect(await defer(liveCensus(0))).toMatchObject({ countedNoChats: true, forceable: true })
    expect(await defer(liveCensus(undefined))).not.toHaveProperty('countedNoChats')
    expect(await defer({ ...liveCensus(0), chatSessions: null })).not.toHaveProperty(
      'countedNoChats'
    )
    expect(await defer(undefined)).not.toHaveProperty('countedNoChats')
  })

  // The row offers Update anyway with stopped-server copy only when the census proved the server stopped (#52171).
  it('marks a deferral over a stopped incumbent', async () => {
    const deployed = {
      code: 'nephdevd_update_terminal_census_unavailable',
      reason: 'r',
      fullVersion: 'v2',
      forceable: true as const
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot is read only for a policy refusal
    const slot = {} as never
    const stopped: NephdevdTerminalCensus = {
      liveSessions: null,
      startedSinceActivation: null,
      daemonProtocolVersion: null,
      inProcessSessions: 0,
      incumbentStopped: true
    }
    const defer = (census: NephdevdTerminalCensus) =>
      wslNephdevdDeferredUpdate(slot, deployed, '1.0.0', { version: 'v1', census })
    expect(await defer(stopped)).toMatchObject({ incumbentStopped: true, forceable: true })
    expect(await defer({ ...stopped, incumbentStopped: undefined })).not.toHaveProperty(
      'incumbentStopped'
    )
  })

  // The row's Update anyway over a stopped server sends no uncounted flag (#52171 follow-up).
  it('passes a still-stopped server, but keeps every hold on one alive again at confirm', () => {
    const force = wslNephdevdDeployForce(
      'update',
      wslHostConnectOptions({ pastLiveTerminals: { incumbentVersion: 'v1' } }).pastLiveTerminals
    )
    const stopped: NephdevdTerminalCensus = {
      liveSessions: null,
      startedSinceActivation: null,
      daemonProtocolVersion: null,
      inProcessSessions: 0,
      incumbentStopped: true
    }
    const attachable = [CURRENT_NEPHDEVD_DAEMON_PROTOCOL.protocolVersion]
    expect(
      planNephdevdUpdate({
        record,
        candidateVersion: 'v2',
        census: stopped,
        candidateDaemonProtocol: CURRENT_NEPHDEVD_DAEMON_PROTOCOL,
        hostDaemonProtocols: attachable,
        ...(force === undefined ? {} : { force })
      })
    ).toMatchObject({ action: 'proceed', preservesLiveDaemon: true })
    // Alive again: its in-process terminals and running chats still hold the update.
    expect(plan({ ...liveCensus(0), inProcessSessions: 2 }, force)).toMatchObject({
      action: 'defer',
      code: 'nephdevd_update_ends_in_process_terminals'
    })
    expect(plan(liveCensus(2), force)).toMatchObject({ action: 'defer' })
  })
})
