import type { PreloadApi } from '../../../../../preload/api-types'
import {
  DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
  createDefaultLocalNephdevProfile
} from '../../../../../shared/nephdev-profiles/nephdev-profiles'
import { noopUnsubscribe } from '../web-storage'

export function createWebNephdevProfilesApi(): Partial<PreloadApi> {
  const webNephdevProfileAuthStatus = () =>
    Promise.resolve({
      activeProfileId: DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
      configured: false,
      state: 'unconfigured' as const,
      persistence: 'none' as const,
      setupMessage: 'NephDev Cloud sign-in is not available in the browser fallback.'
    })
  return {
    nephdevProfiles: {
      list: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
          profiles: [createDefaultLocalNephdevProfile(0)],
          multiProfileUi: false
        }),
      authStatus: webNephdevProfileAuthStatus,
      onAuthStatusChanged: () => noopUnsubscribe,
      onSignInProgressChanged: () => noopUnsubscribe,
      createLocal: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
          profiles: [createDefaultLocalNephdevProfile(0)],
          profile: createDefaultLocalNephdevProfile(0)
        }),
      createCloudLinked: async () => ({
        status: 'unconfigured',
        auth: await webNephdevProfileAuthStatus()
      }),
      switchProfile: () => Promise.resolve({ status: 'already-active' }),
      transferProject: (args) =>
        Promise.resolve({
          status: 'duplicate-target',
          sourceProfileId: args.sourceProfileId,
          targetProfileId: args.targetProfileId,
          sourceRepoId: args.repoId,
          duplicateRepoId: args.repoId
        }),
      findProjectProfiles: async () => ({ projects: [] }),
      connectCurrent: async () => ({
        status: 'unconfigured',
        auth: await webNephdevProfileAuthStatus()
      }),
      signInProgress: async () => null,
      cancelSignIn: async () => {},
      refreshAuth: async () => ({
        status: 'unconfigured',
        auth: await webNephdevProfileAuthStatus()
      }),
      signOutCurrent: async () => ({
        status: 'signed-out',
        auth: await webNephdevProfileAuthStatus(),
        activeProfileId: DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
        profiles: [createDefaultLocalNephdevProfile(0)]
      }),
      selectOrg: async () => ({
        status: 'unconfigured',
        auth: await webNephdevProfileAuthStatus()
      }),
      openCloudConsole: async () => ({ status: 'unconfigured' }),
      accountDeletionPreview: async () => ({ status: 'unconfigured' }),
      accountDeletionStart: async () => ({
        status: 'failed',
        error: '',
        errorCode: 'unconfigured'
      })
    }
  }
}
