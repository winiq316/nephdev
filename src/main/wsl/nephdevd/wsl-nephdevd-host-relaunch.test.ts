import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NephdevdTerminalCensus } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-terminal-census'
import type { NephdevdSlotOptions } from '../../managed-server/activation/nephdevd-recovery-slot'
import type { NephdevdRemoteContext } from '../../managed-server/install/nephdevd-remote-context'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WslNephdevdHostTarget } from './wsl-nephdevd-host-target'
import type { WslNephdevdIncumbent } from './wsl-nephdevd-incumbent'

const { stopIncumbent, wakeStoppedManagedNephdevd } = vi.hoisted(() => ({
  stopIncumbent: vi.fn(),
  wakeStoppedManagedNephdevd: vi.fn()
}))
// The real fenced stop runs; only the lock, record and remote stop are faked.
vi.mock('../../managed-server/activation/nephdevd-activation-lock', () => ({
  withNephdevdActivationLock: async (_slot: unknown, run: (lock: unknown) => unknown) =>
    await run({ retain: () => {} })
}))
vi.mock('../../managed-server/activation/nephdevd-activation-record-store', () => ({
  readNephdevdActivationRecord: async () => ({ active: '1.4.269' })
}))
vi.mock(import('../../managed-server/lifecycle/nephdevd-managed-remote-stop'), async (original) => ({
  ...(await original()),
  readRemoteNephdevdManagedStopTarget: async () => ({
    state: 'ready',
    fencedManagedStop: true,
    context: {
      version: '1.4.269',
      runtimeId: 'test-runtime',
      instance: {
        pid: 1,
        startedAtMs: 2000,
        nonce: 'test-start',
        lockPath: '/home/qa/.nephdev/nephdevd.lock'
      }
    }
  })
}))
vi.mock('../../managed-server/lifecycle/nephdevd-rollback-terminal-barrier', () => ({
  stopIncumbentBehindTerminalBarrier: stopIncumbent
}))
vi.mock('../../managed-server/lifecycle/nephdevd-managed-wake', () => ({ wakeStoppedManagedNephdevd }))

const { relaunchAsWslHost } = await import('./wsl-nephdevd-host-relaunch')

const IDLE: NephdevdTerminalCensus = {
  liveSessions: 0,
  startedSinceActivation: 0,
  daemonProtocolVersion: null,
  inProcessSessions: 0,
  chatSessions: 0,
  answered: true
}

let environment = 0

function relaunch(census: NephdevdTerminalCensus, recounted: NephdevdTerminalCensus = census) {
  const incumbent: WslNephdevdIncumbent = {
    census,
    readiness: null,
    recount: async () => ({ ...recounted, admissionClosedUntil: 60_000 }),
    releaseAdmission: async () => {}
  }
  // Restarts are remembered per environment for the session; keep cases independent.
  environment += 1
  return relaunchAsWslHost({
    environmentId: `wsl-${environment}`,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed incumbent read and stop never touch the context.
    context: {} as NephdevdRemoteContext<WslNephdevdHostTarget>,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked lock, record, stop and wake never read the slot.
    slot: {} as NephdevdSlotOptions,
    fullVersion: '1.4.269',
    paired: null,
    moveRunning: false,
    readIncumbent: async () => incumbent,
    reprobe: async () => ({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the relaunch only passes readiness through.
      readiness: {} as ServeReadiness,
      launch: 'wsl-host' as const
    })
  })
}

describe('relaunchAsWslHost', () => {
  beforeEach(() => {
    stopIncumbent.mockReset()
    wakeStoppedManagedNephdevd.mockReset()
    stopIncumbent.mockResolvedValue({ state: 'retired' })
    wakeStoppedManagedNephdevd.mockResolvedValue({ outcome: 'started' })
  })

  it('restarts a server with no terminals and no chats', async () => {
    const result = await relaunch(IDLE)
    expect(result).toMatchObject({ ready: true, deferredUpdate: null })
    expect(stopIncumbent).toHaveBeenCalledTimes(1)
    expect(wakeStoppedManagedNephdevd).toHaveBeenCalledTimes(1)
  })

  it('keeps a server running a native chat with no terminals', async () => {
    const result = await relaunch({ ...IDLE, chatSessions: 1 })
    expect(result).toMatchObject({
      ready: true,
      deferredUpdate: { reason: expect.stringContaining('1 chat runs on it') }
    })
    expect(stopIncumbent).not.toHaveBeenCalled()
  })

  it('treats a server that cannot report its chats as running one', async () => {
    const { chatSessions: _, ...older } = IDLE
    for (const census of [older, { ...IDLE, chatSessions: null }]) {
      const result = await relaunch(census)
      expect(result).toMatchObject({
        ready: true,
        deferredUpdate: { reason: expect.stringContaining('could not tell whether a chat runs') }
      })
    }
    expect(stopIncumbent).not.toHaveBeenCalled()
  })

  it('keeps the server when a chat starts before the fenced recount', async () => {
    const result = await relaunch(IDLE, { ...IDLE, chatSessions: 2 })
    expect(result).toMatchObject({
      ready: true,
      deferredUpdate: { reason: expect.stringContaining('2 chats run on it') }
    })
    expect(stopIncumbent).not.toHaveBeenCalled()
    expect(wakeStoppedManagedNephdevd).not.toHaveBeenCalled()
  })
})
