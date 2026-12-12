// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest'
import { publishBots, stampBotHost } from '@/lib/bot-catalog-snapshot'
import { refreshBotHostNephdevAccount } from '@/lib/bot-host-nephdev-account'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { NephdevAccountServerStatus } from '../../../../../shared/nephdev-account-server-sign-in'
import type { NephdevProfileAuthStatus } from '../../../../../shared/nephdev-profiles/nephdev-profiles'
import { initialSlackSetupStep } from './slack-setup-step'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))

const localBot: Bot = {
  id: 'scout',
  name: 'Scout',
  hostId: 'local',
  folder: 'release',
  folderWorkspaceId: 'fw-release',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}
const bot = stampBotHost('runtime:build-box', localBot)
const email = 'owner@example.test'
const signedIn: NephdevAccountServerStatus = {
  state: 'signed-in',
  userId: 'owner',
  email,
  storage: { kind: 'os-keychain' }
}
const signedOut: NephdevAccountServerStatus = { state: 'signed-out', storage: { kind: 'os-keychain' } }
const desktopAuth: NephdevProfileAuthStatus = {
  state: 'connected',
  configured: true,
  activeProfileId: 'local',
  persistence: 'encrypted',
  cloud: { cloudProfileId: 'profile', userId: 'owner', email, linkedAt: 1 }
}

afterEach(() => {
  publishBots([])
  useAppStore.setState({ nephdevProfileAuthStatus: null })
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('offers all desktop workspaces using an account read sent after Slack setup starts', async () => {
  publishBots([
    { ...localBot, slack: { appId: 'A1', teamId: 'T1' } },
    { ...localBot, id: 'release', slack: { appId: 'A2', teamId: 'T2' } }
  ])
  useAppStore.setState({ nephdevProfileAuthStatus: desktopAuth })
  vi.stubGlobal('api', {
    nephdevProfiles: { authStatus: async () => desktopAuth }
  })
  const oldRead = Promise.withResolvers<NephdevAccountServerStatus>()
  vi.mocked(callRuntimeRpc).mockReturnValueOnce(oldRead.promise).mockResolvedValueOnce(signedIn)
  const earlier = refreshBotHostNephdevAccount(bot.hostId)
  const step = initialSlackSetupStep(bot, { state: 'not_created' }, undefined, undefined, undefined)
  oldRead.resolve(signedOut)
  await earlier

  expect(await step).toMatchObject({
    kind: 'pick',
    teamIds: ['T1', 'T2'],
    sharedAccountId: 'owner'
  })

  const newRead = Promise.withResolvers<NephdevAccountServerStatus>()
  vi.mocked(callRuntimeRpc).mockReturnValueOnce(newRead.promise)
  const retry = initialSlackSetupStep(
    bot,
    { state: 'not_created' },
    undefined,
    undefined,
    undefined
  )
  await vi.waitFor(() => expect(callRuntimeRpc).toHaveBeenCalledTimes(3))
  useAppStore.setState({
    nephdevProfileAuthStatus: { ...desktopAuth, state: 'local', cloud: undefined }
  })
  newRead.resolve(signedIn)

  expect(await retry).toMatchObject({ kind: 'token' })

  useAppStore.setState({ nephdevProfileAuthStatus: desktopAuth })
  vi.mocked(callRuntimeRpc).mockResolvedValueOnce({ ...signedIn, userId: undefined })
  expect(
    await initialSlackSetupStep(bot, { state: 'not_created' }, undefined, undefined, undefined)
  ).toMatchObject({ kind: 'token' })
})

it.each(['local auth', 'pending host read'] as const)(
  'starts no account read after setup closes during %s',
  async (closeDuring) => {
    publishBots([{ ...localBot, slack: { appId: 'A1', teamId: 'T1' } }])
    useAppStore.setState({ nephdevProfileAuthStatus: desktopAuth })
    const own = Promise.withResolvers<NephdevProfileAuthStatus>()
    const old = Promise.withResolvers<NephdevAccountServerStatus>()
    const rpc = vi.mocked(callRuntimeRpc).mockReturnValue(old.promise)
    vi.stubGlobal('api', { nephdevProfiles: { authStatus: () => own.promise } })
    const earlier =
      closeDuring === 'pending host read' ? refreshBotHostNephdevAccount(bot.hostId) : null
    const setup = new AbortController()
    const step = initialSlackSetupStep(
      bot,
      { state: 'not_created' },
      undefined,
      undefined,
      undefined,
      setup.signal
    )
    if (earlier) {
      own.resolve(desktopAuth)
      await own.promise
    }
    setup.abort()
    own.resolve(desktopAuth)
    old.resolve(signedIn)
    await earlier

    expect(await step).toMatchObject({ kind: 'token' })
    expect(rpc).toHaveBeenCalledTimes(earlier ? 1 : 0)
  }
)
