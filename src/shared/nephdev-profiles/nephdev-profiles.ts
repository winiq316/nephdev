import './constants'
import { NEPHDEV_BROWSER_PARTITION } from '../browser/browser-session-partition'
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { NephdevCloudCapabilities } from './nephdev-cloud-capabilities'
import type { NephdevManagedAuthGateState } from './nephdev-managed-policy'

export const NEPHDEV_PROFILE_INDEX_SCHEMA_VERSION = 1
export const DEFAULT_LOCAL_NEPHDEV_PROFILE_ID = 'local-default'
export const DEFAULT_LOCAL_NEPHDEV_PROFILE_NAME = 'Personal'
export {
  NEPHDEV_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  NEPHDEV_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from './nephdev-profile-channels'
const LEGACY_NEPHDEV_BROWSER_SESSION_PARTITION_PREFIX = 'persist:nephdev-browser-session-'

export type NephdevProfileAvatar = {
  kind: 'initials'
  initials: string
  color: 'neutral'
}

export type NephdevProfileKind = 'local' | 'cloud-linked'

export type NephdevProfileCloudSummary = {
  cloudProfileId: string
  userId: string
  email: string
  displayName?: string
  activeOrgId?: string
  activeOrgName?: string
  linkedAt: number
}

export type NephdevCloudOrgSummary = {
  orgId: string
  name: string
  role?: string
}

export type { NephdevCloudCapabilities, NephdevCloudCapabilityFlags } from './nephdev-cloud-capabilities'

export type NephdevCloudSessionPersistence = 'none' | 'encrypted' | 'memory-only' | 'dev-plaintext'

export type NephdevProfileAuthState = 'local' | 'unconfigured' | 'connected' | 'reconnect-required'

export type NephdevProfileAuthStatus = {
  activeProfileId: string
  configured: boolean
  state: NephdevProfileAuthState
  persistence: NephdevCloudSessionPersistence
  cloud?: NephdevProfileCloudSummary
  organizations?: NephdevCloudOrgSummary[]
  capabilities?: NephdevCloudCapabilities
  managedGate?: NephdevManagedAuthGateState
  credentialError?: string
  setupMessage?: string
}

export type NephdevProfileSummary = {
  id: string
  name: string
  avatar: NephdevProfileAvatar
  kind: NephdevProfileKind
  createdAt: number
  updatedAt: number
  lastOpenedAt: number
  cloud?: NephdevProfileCloudSummary
}

export type NephdevProfileIndex = {
  schemaVersion: number
  activeProfileId: string
  profiles: NephdevProfileSummary[]
}

export type NephdevProfileListState = {
  activeProfileId: string
  profiles: NephdevProfileSummary[]
}

export type NephdevProfileListResult = NephdevProfileListState & {
  // Gate the multi-profile switcher; default builds use one-profile account menus.
  multiProfileUi: boolean
}

export type CreateLocalNephdevProfileArgs = {
  name?: string
}

export type CreateLocalNephdevProfileResult = NephdevProfileListState & {
  profile: NephdevProfileSummary
}

export type CreateCloudLinkedNephdevProfileArgs = {
  orgId?: string
  name?: string
}

export type SwitchNephdevProfileArgs = {
  profileId: string
}

/** A committed switch or move always quits; relaunch-failed means the user must reopen NephDev. */
export type NephdevProfileAppExit = 'relaunching' | 'relaunch-failed'

export type SwitchNephdevProfileResult = {
  status: 'already-active' | NephdevProfileAppExit
}

export type TransferNephdevProfileProjectMode = 'move' | 'copy'

export type TransferNephdevProfileProjectArgs = {
  sourceProfileId: string
  targetProfileId: string
  repoId: string
  mode: TransferNephdevProfileProjectMode
}

export type FindNephdevProfileProjectsByPathArgs = {
  path: string
  connectionId?: string | null
  executionHostId?: ExecutionHostId | null
  excludeProfileId?: string | null
}

export type NephdevProfileProjectPresence = {
  profileId: string
  profileName: string
  profileKind: NephdevProfileKind
  repoId: string
  repoName: string
}

export type FindNephdevProfileProjectsByPathResult = {
  projects: NephdevProfileProjectPresence[]
}

export type TransferNephdevProfileProjectResult =
  | {
      status: 'transferred'
      mode: TransferNephdevProfileProjectMode
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      targetRepoId: string
      targetProjectId: string | null
      appExit?: NephdevProfileAppExit
    }
  | {
      status: 'duplicate-target'
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      duplicateRepoId: string
    }

/** A sign-in in flight; `link` is set only while the browser has not answered yet. */
export type NephdevCloudSignInProgress = { link: string | null }

export type ConnectCurrentNephdevProfileResult =
  | {
      status: 'connected'
      auth: NephdevProfileAuthStatus
      activeProfileId: string
      profiles: NephdevProfileSummary[]
    }
  | {
      status: 'unconfigured'
      auth: NephdevProfileAuthStatus
    }
  | {
      status: 'cancelled'
      auth: NephdevProfileAuthStatus
    }
  | {
      status: 'timed-out'
      auth: NephdevProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: NephdevProfileAuthStatus
      error: string
    }

export type CreateCloudLinkedNephdevProfileResult =
  | {
      status: 'created'
      auth: NephdevProfileAuthStatus
      activeProfileId: string
      profiles: NephdevProfileSummary[]
      profile: NephdevProfileSummary
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: NephdevProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: NephdevProfileAuthStatus
      error: string
    }

export type SignOutCurrentNephdevProfileResult = {
  status: 'signed-out'
  auth: NephdevProfileAuthStatus
  activeProfileId: string
  profiles: NephdevProfileSummary[]
}

export type SelectNephdevProfileOrgArgs = {
  orgId: string
}

export type SelectNephdevProfileOrgResult =
  | {
      status: 'selected'
      auth: NephdevProfileAuthStatus
      activeProfileId: string
      profiles: NephdevProfileSummary[]
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: NephdevProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: NephdevProfileAuthStatus
      error: string
    }

export type RefreshCurrentNephdevProfileAuthResult =
  | {
      status: 'refreshed'
      auth: NephdevProfileAuthStatus
      activeProfileId: string
      profiles: NephdevProfileSummary[]
    }
  | {
      status: 'local' | 'unconfigured' | 'reconnect-required'
      auth: NephdevProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: NephdevProfileAuthStatus
      error: string
    }

export function createDefaultLocalNephdevProfile(now: number): NephdevProfileSummary {
  return {
    id: DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
    name: DEFAULT_LOCAL_NEPHDEV_PROFILE_NAME,
    avatar: { kind: 'initials', initials: 'P', color: 'neutral' },
    kind: 'local',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now
  }
}

function profilePartitionHash(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function getNephdevProfileBrowserPartitionSegment(profileId: string): string {
  const safe = profileId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'profile'
  return `${safe}-${profilePartitionHash(profileId)}`
}

export function getNephdevProfileBrowserDefaultPartition(profileId: string): string {
  if (profileId === DEFAULT_LOCAL_NEPHDEV_PROFILE_ID) {
    return NEPHDEV_BROWSER_PARTITION
  }
  return `persist:nephdev-profile-${getNephdevProfileBrowserPartitionSegment(profileId)}-browser-default`
}

export function getNephdevProfileBrowserSessionPartition(
  profileId: string,
  browserSessionProfileId: string
): string {
  if (profileId === DEFAULT_LOCAL_NEPHDEV_PROFILE_ID) {
    return `${LEGACY_NEPHDEV_BROWSER_SESSION_PARTITION_PREFIX}${browserSessionProfileId}`
  }
  return `persist:nephdev-profile-${getNephdevProfileBrowserPartitionSegment(
    profileId
  )}-browser-session-${browserSessionProfileId}`
}
