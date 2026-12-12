import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  ConnectCurrentNephdevProfileResult,
  CreateCloudLinkedNephdevProfileResult,
  RefreshCurrentNephdevProfileAuthResult,
  SelectNephdevProfileOrgResult,
  SignOutCurrentNephdevProfileResult
} from '../../../../../shared/nephdev-profiles/nephdev-profiles'
import type { AppState } from '../../types'

export type NephdevProfilesAuthActions = {
  createCloudLinkedNephdevProfile: (args: {
    orgId?: string
    name?: string
  }) => Promise<CreateCloudLinkedNephdevProfileResult | null>
  connectCurrentNephdevProfile: () => Promise<ConnectCurrentNephdevProfileResult | null>
  refreshCurrentNephdevProfileAuth: () => Promise<RefreshCurrentNephdevProfileAuthResult | null>
  signOutCurrentNephdevProfile: (options?: {
    suppressSuccessToast?: boolean
  }) => Promise<SignOutCurrentNephdevProfileResult | null>
  selectNephdevProfileOrg: (orgId: string) => Promise<SelectNephdevProfileOrgResult | null>
}

export const createNephdevProfilesAuthActions: StateCreator<
  AppState,
  [],
  [],
  NephdevProfilesAuthActions
> = (set, get) => {
  let nextConnectAttempt = 0
  let appliedConnectAttempt = 0

  return {
    createCloudLinkedNephdevProfile: async (args) => {
      try {
        const result = await window.api.nephdevProfiles.createCloudLinked(args)
        set({
          nephdevProfileAuthStatus: result.auth,
          ...(result.status === 'created'
            ? {
                activeNephdevProfileId: result.activeProfileId,
                nephdevProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'created') {
          toast.success(
            translate('auto.store.slices.nephdev.profiles.319d7cf39b', 'Cloud profile created')
          )
        } else if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.nephdev.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.nephdev.profiles.f0c9e11a6d',
              'Failed to create cloud profile'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to create NephDev cloud profile:', err)
        toast.error(
          translate('auto.store.slices.nephdev.profiles.f0c9e11a6d', 'Failed to create cloud profile'),
          {
            description: err instanceof Error ? err.message : String(err)
          }
        )
        return null
      }
    },

    connectCurrentNephdevProfile: async () => {
      const attempt = ++nextConnectAttempt
      try {
        // Pending PKCE must not block retry; newer linked waits supersede older callbacks.
        const result = await window.api.nephdevProfiles.connectCurrent()
        if (attempt < appliedConnectAttempt) {
          return result
        }
        const alreadyConnected = get().nephdevProfileAuthStatus?.state === 'connected'
        set({
          nephdevProfileAuthStatus: result.auth,
          ...(result.status === 'connected'
            ? {
                activeNephdevProfileId: result.activeProfileId,
                nephdevProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'connected') {
          appliedConnectAttempt = attempt
          if (!alreadyConnected) {
            toast.success(
              translate('auto.store.slices.nephdev.profiles.9fcb07a796', 'Profile connected')
            )
          }
        } else if (result.status === 'unconfigured') {
          toast.error(
            translate(
              'auto.store.slices.nephdev.profiles.8b8fa73174',
              'NephDev Cloud sign-in is not configured'
            ),
            {
              description: result.auth.setupMessage
            }
          )
        } else if (result.status === 'timed-out' && !alreadyConnected) {
          toast.error(
            translate('auto.store.slices.nephdev.profiles.signInTimedOut', 'Sign-in timed out')
          )
        } else if (
          result.status === 'failed' &&
          !alreadyConnected &&
          result.auth.state !== 'connected'
        ) {
          toast.error(
            translate('auto.store.slices.nephdev.profiles.33290e88ed', 'Failed to connect profile'),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to connect NephDev profile:', err)
        if (
          attempt >= appliedConnectAttempt &&
          get().nephdevProfileAuthStatus?.state !== 'connected'
        ) {
          toast.error(
            translate('auto.store.slices.nephdev.profiles.33290e88ed', 'Failed to connect profile'),
            {
              description: err instanceof Error ? err.message : String(err)
            }
          )
        }
        return null
      }
    },

    refreshCurrentNephdevProfileAuth: async () => {
      try {
        const result = await window.api.nephdevProfiles.refreshAuth()
        set({
          nephdevProfileAuthStatus: result.auth,
          ...(result.status === 'refreshed'
            ? {
                activeNephdevProfileId: result.activeProfileId,
                nephdevProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.nephdev.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.nephdev.profiles.2f6c78a039',
              'Failed to refresh profile auth'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to refresh NephDev profile auth:', err)
        toast.error(
          translate('auto.store.slices.nephdev.profiles.2f6c78a039', 'Failed to refresh profile auth'),
          {
            description: err instanceof Error ? err.message : String(err)
          }
        )
        return null
      }
    },

    signOutCurrentNephdevProfile: async (options) => {
      nextConnectAttempt += 1
      appliedConnectAttempt = nextConnectAttempt
      try {
        const result = await window.api.nephdevProfiles.signOutCurrent()
        set({
          activeNephdevProfileId: result.activeProfileId,
          nephdevProfiles: result.profiles,
          nephdevProfileAuthStatus: result.auth
        })
        if (!options?.suppressSuccessToast && result.auth.state !== 'connected') {
          toast.success(
            translate('auto.store.slices.nephdev.profiles.a37b5e6d37', 'Signed out of NephDev')
          )
        }
        return result
      } catch (err) {
        console.error('Failed to sign out of NephDev profile:', err)
        toast.error(translate('auto.store.slices.nephdev.profiles.83600521e7', 'Failed to sign out'), {
          description: err instanceof Error ? err.message : String(err)
        })
        return null
      }
    },

    selectNephdevProfileOrg: async (orgId) => {
      try {
        const result = await window.api.nephdevProfiles.selectOrg({ orgId })
        set({
          nephdevProfileAuthStatus: result.auth,
          ...(result.status === 'selected'
            ? {
                activeNephdevProfileId: result.activeProfileId,
                nephdevProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.nephdev.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.nephdev.profiles.76deec8f58',
              'Failed to switch organization'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to switch NephDev profile org:', err)
        toast.error(
          translate('auto.store.slices.nephdev.profiles.76deec8f58', 'Failed to switch organization'),
          {
            description: err instanceof Error ? err.message : String(err)
          }
        )
        return null
      }
    }
  }
}
