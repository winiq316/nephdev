import type {
  CreateCloudLinkedNephdevProfileArgs,
  NephdevProfileListState
} from '../../../shared/nephdev-profiles/nephdev-profiles'
import type { ActiveNephdevProfileState } from '../profile-index-store'
import { createCloudLinkedNephdevProfileRecord, linkNephdevProfileToCloud } from './profile-cloud-index'
import { readCloudSession, signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { createDevNephdevCloudSession } from './profile-cloud-dev-auth'

type DevCreateProfileResult =
  | {
      status: 'created'
      list: ReturnType<typeof createCloudLinkedNephdevProfileRecord>
    }
  | { status: 'reconnect-required' }

type DevMutationResult =
  | {
      status: 'updated'
      list: NephdevProfileListState
    }
  | { status: 'reconnect-required' }

export function connectDevNephdevCloudProfile(
  active: ActiveNephdevProfileState,
  userDataPath: string
): NephdevProfileListState {
  const session = createDevNephdevCloudSession({ localProfileId: active.profile.id })
  signInCloudSession(active.profile.id, userDataPath, session)
  return linkNephdevProfileToCloud(active.profile.id, session.cloud, userDataPath)
}

export function createDevCloudLinkedNephdevProfile(
  active: ActiveNephdevProfileState,
  userDataPath: string,
  args: CreateCloudLinkedNephdevProfileArgs
): DevCreateProfileResult {
  if (readCloudSession(active.profile.id, userDataPath).status !== 'found') {
    return { status: 'reconnect-required' }
  }
  const session = createDevNephdevCloudSession({ orgId: args.orgId })
  const list = createCloudLinkedNephdevProfileRecord(session.cloud, { name: args.name }, userDataPath)
  signInCloudSession(list.profile.id, userDataPath, session)
  return { status: 'created', list }
}

export function refreshDevNephdevCloudProfile(
  active: ActiveNephdevProfileState,
  userDataPath: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevNephdevCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId: active.profile.cloud.activeOrgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkNephdevProfileToCloud(active.profile.id, session.cloud, userDataPath)
  }
}

export function selectDevNephdevCloudOrg(
  active: ActiveNephdevProfileState,
  userDataPath: string,
  orgId: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevNephdevCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkNephdevProfileToCloud(active.profile.id, session.cloud, userDataPath)
  }
}
