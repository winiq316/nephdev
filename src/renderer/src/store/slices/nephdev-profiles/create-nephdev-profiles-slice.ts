import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  NephdevCloudSignInProgress,
  NephdevProfileAuthStatus,
  NephdevProfileSummary,
  SwitchNephdevProfileResult,
  TransferNephdevProfileProjectArgs,
  TransferNephdevProfileProjectResult
} from '../../../../../shared/nephdev-profiles/nephdev-profiles'
import type { AppState } from '../../types'
import {
  createNephdevProfilesAuthActions,
  type NephdevProfilesAuthActions
} from './nephdev-profiles-auth-actions'

export type NephdevProfilesSlice = NephdevProfilesAuthActions & {
  nephdevProfiles: NephdevProfileSummary[]
  activeNephdevProfileId: string | null
  nephdevProfileAuthStatus: NephdevProfileAuthStatus | null
  nephdevProfileAuthStatusError: string | null
  nephdevProfileSignInProgress: NephdevCloudSignInProgress | null
  nephdevProfilesMultiProfileUi: boolean
  nephdevProfilesLoading: boolean
  nephdevProfileSwitching: boolean
  fetchNephdevProfiles: () => Promise<void>
  fetchNephdevProfileAuthStatus: () => Promise<NephdevProfileAuthStatus | null>
  createLocalNephdevProfile: (name?: string) => Promise<NephdevProfileSummary | null>
  switchNephdevProfile: (profileId: string) => Promise<SwitchNephdevProfileResult | null>
  transferNephdevProfileProject: (
    args: TransferNephdevProfileProjectArgs
  ) => Promise<TransferNephdevProfileProjectResult | null>
}

function formatAuthStatusError(err: unknown): string {
  return err instanceof Error && err.message.trim().length > 0
    ? err.message
    : translate(
        'auto.store.slices.nephdev.profiles.authStatusFailed',
        'Could not verify your organization sign-in status.'
      )
}

export const createNephdevProfilesSlice: StateCreator<AppState, [], [], NephdevProfilesSlice> = (
  set,
  get,
  api
) => ({
  nephdevProfiles: [],
  activeNephdevProfileId: null,
  nephdevProfileAuthStatus: null,
  nephdevProfileAuthStatusError: null,
  nephdevProfileSignInProgress: null,
  nephdevProfilesMultiProfileUi: false,
  nephdevProfilesLoading: false,
  nephdevProfileSwitching: false,

  fetchNephdevProfiles: async () => {
    set({ nephdevProfilesLoading: true })
    try {
      const [state, authStatus] = await Promise.all([
        window.api.nephdevProfiles.list(),
        window.api.nephdevProfiles.authStatus()
      ])
      set({
        activeNephdevProfileId: state.activeProfileId,
        nephdevProfiles: state.profiles,
        nephdevProfilesMultiProfileUi: state.multiProfileUi,
        nephdevProfileAuthStatus: authStatus,
        nephdevProfileAuthStatusError: null,
        nephdevProfilesLoading: false
      })
    } catch (err) {
      console.error('Failed to fetch NephDev profiles:', err)
      set({
        nephdevProfilesLoading: false,
        ...(get().nephdevProfileAuthStatus === null
          ? { nephdevProfileAuthStatusError: formatAuthStatusError(err) }
          : {})
      })
    }
  },

  fetchNephdevProfileAuthStatus: async () => {
    try {
      const authStatus = await window.api.nephdevProfiles.authStatus()
      set({ nephdevProfileAuthStatus: authStatus, nephdevProfileAuthStatusError: null })
      return authStatus
    } catch (err) {
      console.error('Failed to fetch NephDev profile auth status:', err)
      set({ nephdevProfileAuthStatusError: formatAuthStatusError(err) })
      return null
    }
  },

  createLocalNephdevProfile: async (name) => {
    try {
      const state = await window.api.nephdevProfiles.createLocal({ name })
      set({
        activeNephdevProfileId: state.activeProfileId,
        nephdevProfiles: state.profiles
      })
      void get().fetchNephdevProfileAuthStatus()
      return state.profile
    } catch (err) {
      console.error('Failed to create NephDev profile:', err)
      toast.error(
        translate('auto.store.slices.nephdev.profiles.612f7f6861', 'Failed to create profile'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  },

  ...createNephdevProfilesAuthActions(set, get, api),

  switchNephdevProfile: async (profileId) => {
    if (!profileId || profileId === get().activeNephdevProfileId) {
      return { status: 'already-active' }
    }
    set({ nephdevProfileSwitching: true })
    try {
      const result = await window.api.nephdevProfiles.switchProfile({ profileId })
      if (result?.status !== 'relaunching' && result?.status !== 'relaunch-failed') {
        // Only a committed switch locks the switcher; stale already-active answers must unlock it.
        set({ nephdevProfileSwitching: false })
      }
      return result
    } catch (err) {
      console.error('Failed to switch NephDev profile:', err)
      set({ nephdevProfileSwitching: false })
      toast.error(
        translate('auto.store.slices.nephdev.profiles.7d4bc516ee', 'Failed to switch profile'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  },

  transferNephdevProfileProject: async (args) => {
    try {
      const result = await window.api.nephdevProfiles.transferProject(args)
      if (result.status === 'duplicate-target') {
        toast.error(
          translate(
            'auto.store.slices.nephdev.profiles.f518e89aa5',
            'Project already exists in that profile'
          )
        )
      }
      if (result.status === 'transferred' && result.appExit) {
        set({ nephdevProfileSwitching: true })
      }
      return result
    } catch (err) {
      console.error('Failed to transfer NephDev profile project:', err)
      toast.error(
        translate('auto.store.slices.nephdev.profiles.f03ae7f27b', 'Failed to transfer project'),
        {
          description: err instanceof Error ? err.message : String(err)
        }
      )
      return null
    }
  }
})
