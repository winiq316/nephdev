import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { writeRollingFileBackup } from '../filesystem/rolling-file-backup'
import {
  bestEffortFsyncDirectorySync,
  fsyncFileSync
} from '../../shared/secure-storage/secure-file'
import {
  createDefaultLocalNephdevProfile,
  DEFAULT_LOCAL_NEPHDEV_PROFILE_ID,
  DEFAULT_LOCAL_NEPHDEV_PROFILE_NAME,
  NEPHDEV_PROFILE_INDEX_SCHEMA_VERSION,
  type CreateLocalNephdevProfileArgs,
  type CreateLocalNephdevProfileResult,
  type NephdevProfileIndex,
  type NephdevProfileListState,
  type NephdevProfileSummary
} from '../../shared/nephdev-profiles/nephdev-profiles'
import {
  getNephdevProfileDataFile,
  getNephdevProfileDirectory,
  getNephdevProfileIndexPath,
  getNephdevProfileStateDatabaseFile,
  hasNephdevProfileStateDatabase,
  getProfileUserDataPath
} from './profile-storage-paths'
import { copyLegacyStateToProfile } from './storage/profile-legacy-state-import'
import { supersedeCloudConnectAttempts } from './cloud-auth/profile-cloud-connect-attempts'
import { observeActiveTeamProfile } from './cloud-auth/active-team-capabilities'
import { profileStateJsonExportPaths } from '../persistence/profile-state/legacy-json/profile-state-export-path'
import { hasProfileStateAuthorityMarker } from '../persistence/profile-state/database/profile-state-authority-marker'
import { profileStateDatabaseBackups } from '../persistence/profile-state/backup/profile-state-backup-path'
import { normalizeProfileIndex, sanitizeProfileName } from './profile-index-schema'

export type ActiveNephdevProfileState = {
  index: NephdevProfileIndex
  profile: NephdevProfileSummary
  dataFile: string
  stateDatabaseFile: string
  profileDirectory: string
}

function readProfileIndexFile(indexPath: string): NephdevProfileIndex | null {
  try {
    return normalizeProfileIndex(JSON.parse(readFileSync(indexPath, 'utf-8')))
  } catch {
    return null
  }
}

type OwnedProfileIndexState = {
  indexPath: string
  index: NephdevProfileIndex | null
  ensuredProfileId: string | null
}

let owned: OwnedProfileIndexState | null = null

export function ownProfileIndexInThisProcess(userDataPath: string): void {
  owned = {
    indexPath: getNephdevProfileIndexPath(userDataPath),
    index: null,
    ensuredProfileId: null
  }
}

export function releaseProfileIndexInThisProcess(): void {
  owned = null
}

function getOwnedState(indexPath: string): OwnedProfileIndexState | null {
  return owned !== null && owned.indexPath === indexPath ? owned : null
}

export function readProfileIndex(indexPath: string): NephdevProfileIndex | null {
  const ownedState = getOwnedState(indexPath)
  if (ownedState?.index) {
    return ownedState.index
  }
  // Recover from backup rather than orphan other profiles by resetting a corrupt index.
  const index = readProfileIndexFile(indexPath) ?? readProfileIndexFile(`${indexPath}.bak`)
  if (ownedState && index) {
    ownedState.index = index
  }
  return index
}

function readExistingProfileIndex(indexPath: string): NephdevProfileIndex | null {
  const index = readProfileIndex(indexPath)
  if (!index && (existsSync(indexPath) || existsSync(`${indexPath}.bak`))) {
    throw new Error(`Could not read active profile index ${indexPath}`)
  }
  return index
}

export function writeProfileIndex(indexPath: string, index: NephdevProfileIndex): void {
  const ownedState = getOwnedState(indexPath)
  mkdirSync(dirname(indexPath), { recursive: true })
  // Never replace the recovery backup with a corrupt primary index.
  if (existsSync(indexPath) && readProfileIndexFile(indexPath)) {
    try {
      writeRollingFileBackup(indexPath, `${indexPath}.bak`)
    } catch {
      // Backup failure must not block the primary write.
    }
  }
  const tmpPath = `${indexPath}.tmp`
  writeFileSync(tmpPath, JSON.stringify(index, null, 2), 'utf-8')
  fsyncFileSync(tmpPath)
  renameSync(tmpPath, indexPath)
  if (ownedState) {
    ownedState.index = index
  }
  const active = index.profiles.find((profile) => profile.id === index.activeProfileId)
  if (active) {
    observeActiveTeamProfile(dirname(indexPath), active)
  }
  bestEffortFsyncDirectorySync(dirname(indexPath))
}

function createInitialProfileIndex(now = Date.now()): NephdevProfileIndex {
  const profile = createDefaultLocalNephdevProfile(now)
  return {
    schemaVersion: NEPHDEV_PROFILE_INDEX_SCHEMA_VERSION,
    activeProfileId: profile.id,
    profiles: [profile]
  }
}

export function loadOrCreateProfileIndex(userDataPath: string): NephdevProfileIndex {
  const indexPath = getNephdevProfileIndexPath(userDataPath)
  const index = readExistingProfileIndex(indexPath)
  if (index) {
    return index
  }
  const nextIndex = createInitialProfileIndex()
  writeProfileIndex(indexPath, nextIndex)
  return nextIndex
}

function getActiveProfile(index: NephdevProfileIndex): NephdevProfileSummary {
  return (
    index.profiles.find((profile) => profile.id === index.activeProfileId) ??
    index.profiles[0] ??
    createDefaultLocalNephdevProfile(Date.now())
  )
}

function buildActiveNephdevProfileState(
  index: NephdevProfileIndex,
  profile: NephdevProfileSummary,
  userDataPath: string
): ActiveNephdevProfileState {
  return {
    index,
    profile,
    dataFile: getNephdevProfileDataFile(profile.id, userDataPath),
    stateDatabaseFile: getNephdevProfileStateDatabaseFile(profile.id, userDataPath),
    profileDirectory: getNephdevProfileDirectory(profile.id, userDataPath)
  }
}

export function ensureActiveNephdevProfile(
  userDataPath = getProfileUserDataPath()
): ActiveNephdevProfileState {
  const indexPath = getNephdevProfileIndexPath(userDataPath)
  const ownedState = getOwnedState(indexPath)
  if (
    ownedState?.index &&
    ownedState.ensuredProfileId !== null &&
    ownedState.index.activeProfileId === ownedState.ensuredProfileId
  ) {
    const activeProfile = getActiveProfile(ownedState.index)
    if (activeProfile.id === ownedState.ensuredProfileId) {
      return buildActiveNephdevProfileState(ownedState.index, activeProfile, userDataPath)
    }
  }

  let index = readExistingProfileIndex(indexPath)
  let shouldWriteIndex = !existsSync(indexPath)

  if (!index) {
    index = createInitialProfileIndex()
    shouldWriteIndex = true
  }

  const activeProfile = getActiveProfile(index)
  if (activeProfile.id !== index.activeProfileId) {
    index = { ...index, activeProfileId: activeProfile.id }
    shouldWriteIndex = true
  }

  const profileDirectory = getNephdevProfileDirectory(activeProfile.id, userDataPath)
  mkdirSync(profileDirectory, { recursive: true })
  const profileDatabaseFile = getNephdevProfileStateDatabaseFile(activeProfile.id, userDataPath)
  const profileDataFile = getNephdevProfileDataFile(activeProfile.id, userDataPath)
  let hasRetainedProfileStateAuthority = false
  try {
    hasRetainedProfileStateAuthority =
      hasProfileStateAuthorityMarker(profileDatabaseFile) ||
      profileStateJsonExportPaths(profileDataFile).length > 0 ||
      profileStateDatabaseBackups(profileDatabaseFile).length > 0
  } catch {
    // An unreadable profile directory must never trigger a fallback copy of legacy state.
    hasRetainedProfileStateAuthority = true
  }
  if (
    activeProfile.id === DEFAULT_LOCAL_NEPHDEV_PROFILE_ID &&
    !hasNephdevProfileStateDatabase(activeProfile.id, userDataPath) &&
    !hasRetainedProfileStateAuthority
  ) {
    copyLegacyStateToProfile(userDataPath, activeProfile.id)
  }

  if (shouldWriteIndex) {
    writeProfileIndex(indexPath, index)
  }

  if (ownedState) {
    ownedState.ensuredProfileId = activeProfile.id
  }

  return buildActiveNephdevProfileState(index, activeProfile, userDataPath)
}

export function isDefaultLocalNephdevProfileId(profileId: string): boolean {
  return profileId === DEFAULT_LOCAL_NEPHDEV_PROFILE_ID
}

export function getNephdevProfileListState(
  userDataPath = getProfileUserDataPath()
): NephdevProfileListState {
  const { index } = ensureActiveNephdevProfile(userDataPath)
  return {
    activeProfileId: index.activeProfileId,
    profiles: index.profiles
  }
}

export function createLocalNephdevProfile(
  args: CreateLocalNephdevProfileArgs = {},
  userDataPath = getProfileUserDataPath()
): CreateLocalNephdevProfileResult {
  const index = loadOrCreateProfileIndex(userDataPath)
  const now = Date.now()
  const name = sanitizeProfileName(args.name)
  const profile: NephdevProfileSummary = {
    id: `local-${randomUUID()}`,
    name,
    avatar: {
      kind: 'initials',
      initials: (
        name.match(/[A-Za-z0-9]/)?.[0] ?? DEFAULT_LOCAL_NEPHDEV_PROFILE_NAME[0]
      ).toUpperCase(),
      color: 'neutral'
    },
    kind: 'local',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now
  }
  const nextIndex: NephdevProfileIndex = {
    ...index,
    profiles: [...index.profiles, profile]
  }
  mkdirSync(getNephdevProfileDirectory(profile.id, userDataPath), { recursive: true })
  writeProfileIndex(getNephdevProfileIndexPath(userDataPath), nextIndex)
  return {
    activeProfileId: nextIndex.activeProfileId,
    profiles: nextIndex.profiles,
    profile
  }
}

export function setActiveNephdevProfile(
  profileId: string,
  userDataPath = getProfileUserDataPath()
): NephdevProfileListState {
  const index = loadOrCreateProfileIndex(userDataPath)
  const now = Date.now()
  let found = false
  const profiles = index.profiles.map((profile) => {
    if (profile.id !== profileId) {
      return profile
    }
    found = true
    return {
      ...profile,
      updatedAt: now,
      lastOpenedAt: now
    }
  })
  if (!found) {
    throw new Error('unknown_nephdev_profile')
  }
  const nextIndex: NephdevProfileIndex = {
    ...index,
    activeProfileId: profileId,
    profiles
  }
  mkdirSync(getNephdevProfileDirectory(profileId, userDataPath), { recursive: true })
  // A sign-in still in flight belongs to the profile being left.
  supersedeCloudConnectAttempts()
  writeProfileIndex(getNephdevProfileIndexPath(userDataPath), nextIndex)
  return {
    activeProfileId: nextIndex.activeProfileId,
    profiles: nextIndex.profiles
  }
}
