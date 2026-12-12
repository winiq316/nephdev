import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  NephdevCloudSignInProgress,
  NephdevProfileAuthStatus,
  NephdevProfileListResult
} from '../../../shared/nephdev-profiles/nephdev-profiles'
import { getNephdevProfileListState } from '../../nephdev-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../nephdev-profiles/profile-ui-scope'
import type { NephdevAccountService } from '../../nephdev-profiles/nephdev-account-service'
import { onNephdevCloudSessionInvalidated } from '../../nephdev-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastNephdevProfileAuthStatusChanged,
  broadcastNephdevProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './nephdev-profile-auth-status-broadcast'
import {
  getNephdevCloudSignInProgress,
  onNephdevCloudSignInProgressChanged
} from '../../nephdev-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterNephdevProfileHandlersOptions } from './nephdev-profile-action-handlers'

const NEPHDEV_PROFILE_ACTION_IPC_CHANNELS = [
  'nephdevProfiles:createLocal',
  'nephdevProfiles:switch',
  'nephdevProfiles:transferProject',
  'nephdevProfiles:findProjectProfiles',
  'nephdevProfiles:connectCurrent',
  'nephdevProfiles:cancelSignIn',
  'nephdevProfiles:createCloudLinked',
  'nephdevProfiles:refreshAuth',
  'nephdevProfiles:signOutCurrent',
  'nephdevProfiles:selectOrg',
  'nephdevProfiles:openCloudConsole'
] as const

const NEPHDEV_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS = [
  'nephdevProfiles:accountDeletionPreview',
  'nephdevProfiles:accountDeletionStart'
] as const

export function registerNephdevProfileHandlers(
  store: Store,
  nephdevAccount: NephdevAccountService,
  options: RegisterNephdevProfileHandlersOptions = {}
): void {
  ipcMain.handle('nephdevProfiles:list', (): NephdevProfileListResult => ({
    ...getNephdevProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))

  ipcMain.handle('nephdevProfiles:authStatus', (): NephdevProfileAuthStatus =>
    nephdevAccount.getAuthStatus()
  )

  ipcMain.handle('nephdevProfiles:signInProgress', (): NephdevCloudSignInProgress | null =>
    getNephdevCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  onNephdevCloudSessionInvalidated(broadcastNephdevProfileAuthStatusChanged)
  broadcastTeamPolicyChanges()
  onNephdevCloudSignInProgressChanged(broadcastNephdevProfileSignInProgressChanged)

  registerLazyIpcHandleGroup(NEPHDEV_PROFILE_ACTION_IPC_CHANNELS, async (ipc) => {
    const { registerNephdevProfileActionHandlers } = await import('./nephdev-profile-action-handlers')
    registerNephdevProfileActionHandlers(store, nephdevAccount, options, ipc)
  })

  registerLazyIpcHandleGroup(NEPHDEV_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS, async (ipc) => {
    const { registerNephdevProfileAccountDeletionHandlers } =
      await import('./nephdev-profile-account-deletion-handlers')
    registerNephdevProfileAccountDeletionHandlers(nephdevAccount, ipc)
  })
}
