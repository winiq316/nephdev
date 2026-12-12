import type { RefreshCurrentNephdevProfileAuthResult } from '../../../shared/nephdev-profiles/nephdev-profiles'
import { getNephdevCloudAuthConfig, isNephdevCloudDevAuthEnabled } from './profile-cloud-auth-config'
import { getNephdevProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import {
  refreshNephdevCloudCapabilities,
  uploadDesktopReportAfterCapabilityRefresh
} from './profile-cloud-client'
import { ensureActiveNephdevProfile } from '../profile-index-store'
import { refreshDevNephdevCloudProfile } from './profile-cloud-dev-service'
import {
  commitCloudSessionCapabilities,
  takeCloudSessionTicket,
  type CloudSessionTicket
} from '../cloud-session/profile-cloud-session-owner'
import { runWithFreshNephdevCloudSession } from '../cloud-session/profile-cloud-session-refresh'

export async function refreshCurrentNephdevProfileAuth(
  userDataPath: string
): Promise<RefreshCurrentNephdevProfileAuthResult> {
  const active = ensureActiveNephdevProfile(userDataPath)
  const auth = () => getNephdevProfileAuthStatusFromProfile(active, userDataPath)
  if (!active.profile.cloud) {
    return { status: 'local', auth: auth() }
  }
  if (isNephdevCloudDevAuthEnabled()) {
    const result = refreshDevNephdevCloudProfile(active, userDataPath)
    if (result.status !== 'updated') {
      return { status: 'reconnect-required', auth: auth() }
    }
    return {
      status: 'refreshed',
      auth: auth(),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles
    }
  }
  const configState = getNephdevCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured', auth: auth() }
  }
  try {
    const cloud = active.profile.cloud
    let ticket: CloudSessionTicket | undefined
    const operation = await runWithFreshNephdevCloudSession(
      configState.config,
      active,
      userDataPath,
      async (session) => {
        // Take the ticket after refresh because refreshing may relink the session.
        ticket = takeCloudSessionTicket(active.profile.id, userDataPath)
        return { session, refresh: await refreshNephdevCloudCapabilities(configState.config, session) }
      }
    )
    if (operation.status !== 'ok' || !ticket) {
      return { status: 'reconnect-required', auth: auth() }
    }
    const { refresh, session } = operation.value
    if (
      refresh.cloud &&
      (refresh.cloud.userId !== cloud.userId ||
        refresh.cloud.cloudProfileId !== cloud.cloudProfileId)
    ) {
      throw new Error('nephdev_cloud_identity_changed_during_capability_refresh')
    }
    const list = commitCloudSessionCapabilities(active.profile.id, userDataPath, ticket, refresh)
    if (!list) {
      return { status: 'reconnect-required', auth: auth() }
    }
    if (list.activeProfileId === active.profile.id) {
      // Reporting is separate so inventory outages do not affect sign-in or policy refresh.
      void uploadDesktopReportAfterCapabilityRefresh(
        configState.config,
        session,
        refresh.capabilities
      ).catch(() => undefined)
    }
    return {
      status: 'refreshed',
      auth: getNephdevProfileAuthStatusFromProfile(
        ensureActiveNephdevProfile(userDataPath),
        userDataPath
      ),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: auth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
