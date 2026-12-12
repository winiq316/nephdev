import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'
import {
  NEPHDEV_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  NEPHDEV_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '../../../shared/nephdev-profiles/nephdev-profile-channels'
import type {
  NephdevCloudSignInProgress,
  NephdevProfileListResult,
  SwitchNephdevProfileResult,
  TransferNephdevProfileProjectResult
} from '../../../shared/nephdev-profiles/nephdev-profiles'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

export const nephdevProfilesApi = {
  initialManagedDevice: process.argv.includes('--nephdev-managed-device'),
  list: () => ipcRenderer.invoke('nephdevProfiles:list'),
  authStatus: () => ipcRenderer.invoke('nephdevProfiles:authStatus'),
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(NEPHDEV_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(NEPHDEV_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: (
    callback: (progress: NephdevCloudSignInProgress | null) => void
  ): (() => void) => {
    const listener = (_event: unknown, progress: NephdevCloudSignInProgress | null): void =>
      callback(progress)
    ipcRenderer.on(NEPHDEV_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(NEPHDEV_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
  },
  createLocal: (args) => ipcRenderer.invoke('nephdevProfiles:createLocal', args),
  createCloudLinked: (args) => ipcRenderer.invoke('nephdevProfiles:createCloudLinked', args),
  switchProfile: (args) =>
    prepareAndInvokeAppRestart(
      window,
      (): Promise<SwitchNephdevProfileResult> => ipcRenderer.invoke('nephdevProfiles:switch', args),
      awaitBeforeUnloadCheckpoint,
      (result) => result.status !== 'already-active'
    ),
  transferProject: async (args) => {
    const invoke = (): Promise<TransferNephdevProfileProjectResult> =>
      ipcRenderer.invoke('nephdevProfiles:transferProject', args)
    if (args.mode !== 'move') {
      return invoke()
    }
    const current: NephdevProfileListResult = await ipcRenderer.invoke('nephdevProfiles:list')
    if (args.sourceProfileId !== current.activeProfileId) {
      return invoke()
    }
    return prepareAndInvokeAppRestart(
      window,
      invoke,
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'transferred' && result.appExit !== undefined
    )
  },
  findProjectProfiles: (args) => ipcRenderer.invoke('nephdevProfiles:findProjectProfiles', args),
  connectCurrent: () => ipcRenderer.invoke('nephdevProfiles:connectCurrent'),
  signInProgress: () => ipcRenderer.invoke('nephdevProfiles:signInProgress'),
  cancelSignIn: () => ipcRenderer.invoke('nephdevProfiles:cancelSignIn'),
  refreshAuth: () => ipcRenderer.invoke('nephdevProfiles:refreshAuth'),
  signOutCurrent: () => ipcRenderer.invoke('nephdevProfiles:signOutCurrent'),
  selectOrg: (args) => ipcRenderer.invoke('nephdevProfiles:selectOrg', args),
  openCloudConsole: (args) => ipcRenderer.invoke('nephdevProfiles:openCloudConsole', args),
  accountDeletionPreview: () => ipcRenderer.invoke('nephdevProfiles:accountDeletionPreview'),
  accountDeletionStart: (args) => ipcRenderer.invoke('nephdevProfiles:accountDeletionStart', args)
} satisfies PreloadApi['nephdevProfiles']
