import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { NephdevAccountService } from '../../nephdev-profiles/nephdev-account-service'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type * as ProfileStoragePaths from '../../nephdev-profiles/profile-storage-paths'

const paths = vi.hoisted(() => ({ userData: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => paths.userData },
  ipcMain: { handle: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false }
}))
// The real profile-state initializer runs; only where it writes and the profile index are faked.
vi.mock('../../nephdev-profiles/profile-storage-paths', async (importActual) => ({
  ...(await importActual<typeof ProfileStoragePaths>()),
  getProfileUserDataPath: () => paths.userData
}))
vi.mock('../../nephdev-profiles/profile-index-store', () => ({
  createLocalNephdevProfile: () => ({ profile: { id: 'created-local' } }),
  getNephdevProfileListState: () => ({ activeProfileId: 'current', profiles: [] }),
  setActiveNephdevProfile: () => {}
}))
vi.mock('../../nephdev-profiles/managed-policy/managed-policy-state', () => ({
  isSignInRequiredByManagedPolicy: () => false
}))

import { registerNephdevProfileActionHandlers } from './nephdev-profile-action-handlers'
import { readPersistedState } from '../../persistence/persistence-test-harness'
import { getNephdevProfileDataFile } from '../../nephdev-profiles/profile-storage-paths'

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function register(creator: Partial<GlobalSettings>): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers read only getSettings.
  const store = { getSettings: () => creator } as unknown as Store
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: createCloudLinked is the only member the cloud-linked handler calls.
  const account = {
    createCloudLinked: async (_args: unknown, initialize: (profileId: string) => void) => {
      initialize('created-cloud')
      return { status: 'created' }
    }
  } as unknown as NephdevAccountService
  const registrar: IpcHandleRegistrar = {
    handle: (channel, handler) => {
      handlers.set(channel, handler)
    }
  }
  registerNephdevProfileActionHandlers(store, account, {}, registrar)
  return handlers
}

function savedAvailability(profileId: string): boolean | undefined {
  return readPersistedState(getNephdevProfileDataFile(profileId, paths.userData), profileId).settings
    .workspaceBoardAvailable
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the create handlers ignore the event.
const EVENT = {} as IpcMainInvokeEvent

describe('profiles created over IPC inherit the creator’s Workspace board', () => {
  beforeEach(() => {
    paths.userData = mkdtempSync(join(tmpdir(), 'nephdev-profile-ipc-board-'))
  })

  afterEach(() => {
    rmSync(paths.userData, { recursive: true, force: true })
  })

  it('keeps the board for profiles an existing person creates, locally or cloud-linked', async () => {
    const handlers = register({ workspaceBoardAvailable: true })
    handlers.get('nephdevProfiles:createLocal')!(EVENT)
    await handlers.get('nephdevProfiles:createCloudLinked')!(EVENT, {})
    expect(savedAvailability('created-local')).toBe(true)
    expect(savedAvailability('created-cloud')).toBe(true)
  })

  it('keeps the board when the creator predates the stamp (fail-open)', () => {
    const handlers = register({})
    handlers.get('nephdevProfiles:createLocal')!(EVENT)
    expect(savedAvailability('created-local')).toBe(true)
  })

  it('leaves profiles a new person creates without the board', async () => {
    const handlers = register({ workspaceBoardAvailable: false })
    handlers.get('nephdevProfiles:createLocal')!(EVENT)
    await handlers.get('nephdevProfiles:createCloudLinked')!(EVENT, {})
    expect(savedAvailability('created-local')).toBe(false)
    expect(savedAvailability('created-cloud')).toBe(false)
  })
})
