import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  CreateLocalNephdevProfileArgs,
  CreateLocalNephdevProfileResult,
  CreateCloudLinkedNephdevProfileArgs,
  CreateCloudLinkedNephdevProfileResult,
  FindNephdevProfileProjectsByPathArgs,
  FindNephdevProfileProjectsByPathResult,
  NephdevProfileAppExit,
  RefreshCurrentNephdevProfileAuthResult,
  SwitchNephdevProfileArgs,
  SwitchNephdevProfileResult,
  TransferNephdevProfileProjectArgs,
  TransferNephdevProfileProjectResult,
  ConnectCurrentNephdevProfileResult,
  SelectNephdevProfileOrgArgs,
  SelectNephdevProfileOrgResult,
  SignOutCurrentNephdevProfileResult
} from '../../../shared/nephdev-profiles/nephdev-profiles'
import {
  createLocalNephdevProfile,
  getNephdevProfileListState,
  setActiveNephdevProfile
} from '../../nephdev-profiles/profile-index-store'
import { initializeNewNephdevProfileState } from '../../nephdev-profiles/storage/new-profile-state'
import { getProfileUserDataPath } from '../../nephdev-profiles/profile-storage-paths'
import { transferNephdevProfileProject } from '../../nephdev-profiles/project-transfer/profile-project-transfer'
import { transferActiveProfileProject } from '../../nephdev-profiles/project-transfer/profile-active-transfer'
import { findNephdevProfileProjectsByPath } from '../../nephdev-profiles/catalog/profile-project-presence'
import {
  flushActiveProfileBeforeFileMutation,
  flushActiveProfileBeforeRelaunch
} from '../../nephdev-profiles/storage/profile-persistence-deadline'
import { normalizeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { NephdevAccountService } from '../../nephdev-profiles/nephdev-account-service'
import {
  isNephdevCloudConsoleSection,
  type NephdevCloudConsoleOpenResult
} from '../../../shared/nephdev-cloud-console'
import { cancelNephdevCloudSignIn } from '../../nephdev-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { isSignInRequiredByManagedPolicy } from '../../nephdev-profiles/managed-policy/managed-policy-state'
import { profileIdFromArgs } from './nephdev-profile-id-arg'
import { scheduleProfileRelaunch } from './nephdev-profile-relaunch'
import { transferProjectArgsFromUnknown } from './nephdev-profile-project-transfer-args'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

export type RegisterNephdevProfileHandlersOptions = {
  onBeforeRelaunch?: () => void | Promise<void>
  onRelaunchCommitted?: () => void
}

function findProjectsByPathArgsFromUnknown(args: unknown): FindNephdevProfileProjectsByPathArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_nephdev_profile_project_path')
  }
  const candidate = args as FindNephdevProfileProjectsByPathArgs
  const path = typeof candidate.path === 'string' ? candidate.path.trim() : ''
  if (!path) {
    throw new Error('invalid_nephdev_profile_project_path')
  }
  let executionHostId: FindNephdevProfileProjectsByPathArgs['executionHostId'] = null
  if (candidate.executionHostId !== null && candidate.executionHostId !== undefined) {
    if (typeof candidate.executionHostId !== 'string') {
      throw new Error('invalid_nephdev_profile_project_path')
    }
    executionHostId = normalizeExecutionHostId(candidate.executionHostId)
    if (!executionHostId) {
      throw new Error('invalid_nephdev_profile_project_path')
    }
  }
  return {
    path,
    connectionId:
      typeof candidate.connectionId === 'string' ? candidate.connectionId.trim() || null : null,
    executionHostId,
    excludeProfileId:
      typeof candidate.excludeProfileId === 'string'
        ? candidate.excludeProfileId.trim() || null
        : null
  }
}

function orgIdFromUnknown(args: unknown): string {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_nephdev_profile_org_selection')
  }
  const orgId = (args as SelectNephdevProfileOrgArgs).orgId?.trim()
  if (!orgId) {
    throw new Error('invalid_nephdev_profile_org_selection')
  }
  return orgId
}

function createCloudLinkedProfileArgsFromUnknown(args: unknown): CreateCloudLinkedNephdevProfileArgs {
  if (!args || typeof args !== 'object') {
    return {}
  }
  const candidate = args as CreateCloudLinkedNephdevProfileArgs
  const orgId = typeof candidate.orgId === 'string' ? candidate.orgId.trim() : undefined
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : undefined
  return {
    ...(orgId ? { orgId } : {}),
    ...(name ? { name } : {})
  }
}

async function runBeforeProfileRelaunch(
  options: RegisterNephdevProfileHandlersOptions
): Promise<void> {
  try {
    // The active profile or its writer already changed before this hook.
    options.onRelaunchCommitted?.()
    await options.onBeforeRelaunch?.()
  } catch (error) {
    console.warn(
      '[nephdev-profiles] Pre-relaunch cleanup failed; continuing profile switch:',
      error instanceof Error ? error.name : typeof error
    )
  }
}

export function registerNephdevProfileActionHandlers(
  store: Store,
  nephdevAccount: NephdevAccountService,
  options: RegisterNephdevProfileHandlersOptions = {},
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'nephdevProfiles:createLocal',
    (_event, args?: CreateLocalNephdevProfileArgs): CreateLocalNephdevProfileResult => {
      if (isSignInRequiredByManagedPolicy()) {
        throw new Error('local_profile_disabled_by_managed_policy')
      }
      const result = createLocalNephdevProfile(args)
      initializeNewNephdevProfileState(
        result.profile.id,
        store.getSettings().telemetry,
        undefined,
        store.getSettings()
      )
      return result
    }
  )

  ipc.handle(
    'nephdevProfiles:switch',
    async (event, args: SwitchNephdevProfileArgs): Promise<SwitchNephdevProfileResult> => {
      const profileId = profileIdFromArgs(args)
      const current = getNephdevProfileListState()
      if (profileId === current.activeProfileId) {
        return { status: 'already-active' }
      }
      if (isSignInRequiredByManagedPolicy()) {
        const target = current.profiles.find((profile) => profile.id === profileId)
        if (!target || target.kind === 'local' || !target.cloud) {
          throw new Error('local_profile_disabled_by_managed_policy')
        }
      }

      // Flush the source profile before switching the startup index; keep its writer alive through relaunch cleanup.
      await flushActiveProfileBeforeRelaunch(store)
      setActiveNephdevProfile(profileId)
      await runBeforeProfileRelaunch(options)

      return {
        status: scheduleProfileRelaunch('profile-switch', event.sender, 'profile-switched')
      }
    }
  )

  ipc.handle(
    'nephdevProfiles:transferProject',
    async (
      event,
      rawArgs: TransferNephdevProfileProjectArgs
    ): Promise<TransferNephdevProfileProjectResult> => {
      const args = transferProjectArgsFromUnknown(rawArgs)
      const current = getNephdevProfileListState()
      if (args.targetProfileId === current.activeProfileId) {
        throw new Error('active_target_nephdev_profile_transfer_requires_relaunch')
      }
      if (args.mode === 'move' && args.sourceProfileId === current.activeProfileId) {
        // Finish transfer before relaunch side effects so validation failure cannot strand the app quitting.
        const result = await transferActiveProfileProject(
          args,
          getProfileUserDataPath(),
          store,
          async () => {
            await runBeforeProfileRelaunch(options)
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
        )
        if (result.status === 'transferred') {
          await runBeforeProfileRelaunch(options)
          let appExit: NephdevProfileAppExit
          try {
            setActiveNephdevProfile(args.targetProfileId)
          } finally {
            // The source has already changed and its writer cannot resume.
            appExit = scheduleProfileRelaunch('profile-transfer', event.sender, 'project-moved')
          }
          return { ...result, appExit }
        }
        return result
      }
      if (args.sourceProfileId !== current.activeProfileId) {
        await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
        return transferNephdevProfileProject(args, getProfileUserDataPath())
      }
      const maintenance = await flushActiveProfileBeforeFileMutation(store)
      try {
        return transferNephdevProfileProject(args, getProfileUserDataPath())
      } finally {
        await maintenance.resume()
      }
    }
  )

  ipc.handle(
    'nephdevProfiles:findProjectProfiles',
    (_event, rawArgs: FindNephdevProfileProjectsByPathArgs): FindNephdevProfileProjectsByPathResult =>
      findNephdevProfileProjectsByPath(
        findProjectsByPathArgsFromUnknown(rawArgs),
        getProfileUserDataPath()
      )
  )

  ipc.handle('nephdevProfiles:connectCurrent', (): Promise<ConnectCurrentNephdevProfileResult> =>
    nephdevAccount.connect()
  )

  ipc.handle('nephdevProfiles:cancelSignIn', (): void => cancelNephdevCloudSignIn())

  ipc.handle(
    'nephdevProfiles:createCloudLinked',
    async (
      _event,
      rawArgs?: CreateCloudLinkedNephdevProfileArgs
    ): Promise<CreateCloudLinkedNephdevProfileResult> =>
      nephdevAccount.createCloudLinked(createCloudLinkedProfileArgsFromUnknown(rawArgs), (profileId) =>
        initializeNewNephdevProfileState(
          profileId,
          store.getSettings().telemetry,
          undefined,
          store.getSettings()
        )
      )
  )

  ipc.handle('nephdevProfiles:refreshAuth', (): Promise<RefreshCurrentNephdevProfileAuthResult> =>
    nephdevAccount.refreshAuth()
  )

  ipc.handle('nephdevProfiles:signOutCurrent', (): Promise<SignOutCurrentNephdevProfileResult> =>
    nephdevAccount.signOut()
  )

  ipc.handle(
    'nephdevProfiles:selectOrg',
    async (_event, rawArgs: SelectNephdevProfileOrgArgs): Promise<SelectNephdevProfileOrgResult> =>
      nephdevAccount.selectOrg(orgIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'nephdevProfiles:openCloudConsole',
    async (_event, rawArgs: unknown): Promise<NephdevCloudConsoleOpenResult> => {
      const section =
        typeof rawArgs === 'object' && rawArgs !== null && 'section' in rawArgs
          ? rawArgs.section
          : undefined
      if (!isNephdevCloudConsoleSection(section)) {
        return { status: 'failed', error: 'invalid_nephdev_cloud_console_section' }
      }
      return nephdevAccount.openConsole(section)
    }
  )
}
