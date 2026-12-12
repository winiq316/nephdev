import { compareAppVersions, isValidAppVersion } from '../app-lifecycle/identity/app-version'
import type { NephdevCloudCapabilities } from './nephdev-cloud-capabilities'
import type { NephdevProfileAuthStatus } from './nephdev-profiles'

import type { NephdevCloudTeamPolicy } from './nephdev-cloud-team-policy-schema'

export type { RequiredPluginRule, NephdevCloudTeamPolicy } from './nephdev-cloud-team-policy-schema'

export const NEPHDEV_CLOUD_TEAM_SETTINGS = 'team_settings'
export const NEPHDEV_CLOUD_DESKTOP_REPORTING = 'desktop.deviceReporting'

export const NEPHDEV_CLOUD_TEAM_POLICY_FLAGS = {
  mobileRelay: 'relay.use',
  bots: 'desktop.bots',
  computerUse: 'desktop.computerUse',
  browserUse: 'desktop.browserUse',
  keepAwake: 'desktop.keepAwake',
  artifactSharing: 'artifacts.share',
  plugins: 'desktop.plugins',
  officialPlugins: 'plugins.official',
  communityPlugins: 'plugins.community',
  allowMemberSources: 'plugins.memberSources'
} as const

export type NephdevCloudTeamFeatureFlag =
  (typeof NEPHDEV_CLOUD_TEAM_POLICY_FLAGS)[keyof typeof NEPHDEV_CLOUD_TEAM_POLICY_FLAGS]

export function getGoverningTeamCapabilities(
  capabilities: NephdevCloudCapabilities | undefined
): NephdevCloudCapabilities | undefined {
  return capabilities?.flags[NEPHDEV_CLOUD_TEAM_SETTINGS] === true &&
    capabilities.teamPolicy?.orgIds?.length
    ? capabilities
    : undefined
}

export function getDesktopReportingOrgIds(
  capabilities: NephdevCloudCapabilities | undefined
): string[] {
  if (capabilities?.flags[NEPHDEV_CLOUD_DESKTOP_REPORTING] !== true) {
    return []
  }
  const policy = getGoverningTeamCapabilities(capabilities)?.teamPolicy
  return policy?.reportingOrgIds?.filter((id) => policy.orgIds.includes(id)) ?? []
}

export function isNephdevCloudTeamFeatureBlocked(
  auth: NephdevProfileAuthStatus | null,
  flag: NephdevCloudTeamFeatureFlag
): boolean {
  return getNephdevCloudTeamCapabilities(auth)?.flags[flag] === false
}

export function getNephdevCloudTeamCapabilities(
  auth: NephdevProfileAuthStatus | null
): NephdevCloudCapabilities | undefined {
  return auth?.state === 'connected' && auth.cloud
    ? getGoverningTeamCapabilities(auth.capabilities)
    : undefined
}

/**
 * Whether the client is below the team policy's minimumVersion and must take the
 * required update even when local automatic updates are Off or disableUpdates is set.
 */
export function teamRequiresMinimumUpdateFor(
  policy: Pick<NephdevCloudTeamPolicy, 'minimumVersion'> | undefined,
  currentVersion: string | null
): boolean {
  return (
    policy?.minimumVersion !== undefined &&
    currentVersion !== null &&
    isValidAppVersion(currentVersion) &&
    compareAppVersions(currentVersion, policy.minimumVersion) < 0
  )
}

/**
 * Whether the team's disableUpdates veto applies to this client. Mirrors the main
 * process's isTeamUpdatesDisabled: a client below the policy's minimumVersion must
 * still be able to check for and take the required update.
 */
export function teamDisablesUpdatesFor(
  policy: Pick<NephdevCloudTeamPolicy, 'disableUpdates' | 'minimumVersion'> | undefined,
  currentVersion: string | null
): boolean {
  if (policy?.disableUpdates !== true) {
    return false
  }
  return !teamRequiresMinimumUpdateFor(policy, currentVersion)
}
