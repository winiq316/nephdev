import type {
  ConnectCurrentNephdevProfileResult,
  CreateCloudLinkedNephdevProfileArgs,
  CreateCloudLinkedNephdevProfileResult,
  NephdevProfileAuthStatus,
  SelectNephdevProfileOrgResult,
  SignOutCurrentNephdevProfileResult
} from '../../../shared/nephdev-profiles/nephdev-profiles'
import { ensureActiveNephdevProfile } from '../profile-index-store'
import { getNephdevCloudAuthConfig, isNephdevCloudDevAuthEnabled } from './profile-cloud-auth-config'
import {
  invalidateCloudSessionChanges,
  readCloudSession,
  signInCloudSession,
  signOutCloudSession
} from '../cloud-session/profile-cloud-session-owner'
import {
  createNephdevCloudProfile,
  exchangeNephdevCloudAuthCode,
  revokeNephdevCloudSession
} from './profile-cloud-client'
import { beginNephdevCloudPkceFlow, type NephdevCloudBrowserReturn } from './profile-cloud-pkce'
import { nephdevCloudCallbackOutcomeOf } from './profile-cloud-callback-page'
import {
  createCloudLinkedNephdevProfileRecord,
  unlinkNephdevProfileFromCloud
} from './profile-cloud-index'
import { runWithFreshNephdevCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import {
  connectDevNephdevCloudProfile,
  createDevCloudLinkedNephdevProfile,
  selectDevNephdevCloudOrg
} from './profile-cloud-dev-service'
import { getNephdevProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import { selectCloudOrg } from '../cloud-org/profile-cloud-org-selection'
import {
  endNephdevCloudSignInProgress,
  setNephdevCloudSignInLink,
  startNephdevCloudSignInProgress
} from './profile-cloud-sign-in-progress'
import { clearRelayRegionPreferenceCache } from '../../runtime/mobile-cloud-relay/region-selection/relay-region-preference'

import './profile-cloud-capability-refresh'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import * as connectAttempts from './profile-cloud-connect-attempts'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

function invalidateOutstandingCloudConnectAttempts(): number {
  const epoch = connectAttempts.supersedeCloudConnectAttempts()
  endNephdevCloudSignInProgress()
  return epoch
}

export function getCurrentNephdevProfileAuthStatus(userDataPath: string): NephdevProfileAuthStatus {
  return getNephdevProfileAuthStatusFromProfile(ensureActiveNephdevProfile(userDataPath), userDataPath)
}

export async function connectCurrentNephdevProfile(
  userDataPath: string,
  openBrowser: (url: string) => Promise<void>,
  mayCommit?: CloudSessionCommitGuards['mayCommit']
): Promise<ConnectCurrentNephdevProfileResult> {
  const active = ensureActiveNephdevProfile(userDataPath)
  if (isNephdevCloudDevAuthEnabled()) {
    const list = connectDevNephdevCloudProfile(active, userDataPath)
    return {
      status: 'connected',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  }

  const configState = getNephdevCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
    }
  }

  const attempt = connectAttempts.beginCloudConnectAttempt()
  const browserWait = new AbortController()
  startNephdevCloudSignInProgress(attempt, () => browserWait.abort())
  let respondToBrowser: NephdevCloudBrowserReturn['respond'] | undefined
  const finish = (result: ConnectCurrentNephdevProfileResult): ConnectCurrentNephdevProfileResult => {
    respondToBrowser?.(nephdevCloudCallbackOutcomeOf(result))
    return result
  }
  try {
    const code = await beginNephdevCloudPkceFlow(configState.config, active.profile.id, {
      openBrowser,
      signal: browserWait.signal,
      onAuthorizeUrl: (link) => setNephdevCloudSignInLink(attempt, link)
    })
    respondToBrowser = code.respond
    // The browser came back, so its link is spent.
    setNephdevCloudSignInLink(attempt, null)
    if (connectAttempts.isCloudConnectAttemptSuperseded(attempt)) {
      return finish({ status: 'cancelled', auth: getCurrentNephdevProfileAuthStatus(userDataPath) })
    }
    const exchange = await exchangeNephdevCloudAuthCode(configState.config, {
      ...code,
      localProfileId: active.profile.id,
      // Created if missing: a first sign-in may come before anything else wrote it.
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
    const outcome = await commitExchangedCloudSession({
      config: configState.config,
      profileId: active.profile.id,
      userDataPath,
      attempt,
      exchange,
      guards: { mayCommit }
    })
    if (outcome.status === 'cancelled') {
      return finish({ status: 'cancelled', auth: getCurrentNephdevProfileAuthStatus(userDataPath) })
    }
    if (outcome.status === 'refused') {
      return finish({
        status: 'failed',
        auth: getCurrentNephdevProfileAuthStatus(userDataPath),
        error: outcome.error
      })
    }
    return finish({
      status: 'connected',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: outcome.list.activeProfileId,
      profiles: outcome.list.profiles
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (
      message === 'nephdev_cloud_auth_timeout' &&
      connectAttempts.isNewestCloudConnectAttempt(attempt)
    ) {
      return finish({ status: 'timed-out', auth: getCurrentNephdevProfileAuthStatus(userDataPath) })
    }
    if (
      message === 'nephdev_cloud_auth_timeout' ||
      message === 'nephdev_cloud_auth_denied' ||
      message === 'nephdev_cloud_auth_cancelled'
    ) {
      return finish({ status: 'cancelled', auth: getCurrentNephdevProfileAuthStatus(userDataPath) })
    }
    return finish({
      status: 'failed',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      error: message
    })
  } finally {
    endNephdevCloudSignInProgress(attempt)
  }
}

export async function signOutCurrentNephdevProfile(
  userDataPath: string
): Promise<SignOutCurrentNephdevProfileResult> {
  // Pending browser sign-ins must not relink after explicit sign-out.
  const signOutEpoch = invalidateOutstandingCloudConnectAttempts()
  const active = ensureActiveNephdevProfile(userDataPath)
  const configState = getNephdevCloudAuthConfig()
  const session = readCloudSession(active.profile.id, userDataPath)
  // Fence before network I/O so in-flight refreshes cannot save after sign-out.
  invalidateCloudSessionChanges(active.profile.id, userDataPath)
  if (!isNephdevCloudDevAuthEnabled() && configState.configured && session.status === 'found') {
    await revokeNephdevCloudSession(configState.config, session.session).catch(() => undefined)
  }
  if (connectAttempts.cloudConnectLinkEpoch() > signOutEpoch) {
    const current = ensureActiveNephdevProfile(userDataPath)
    return {
      status: 'signed-out',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: current.index.activeProfileId,
      profiles: current.index.profiles
    }
  }
  signOutCloudSession(active.profile.id, userDataPath)
  const list = unlinkNephdevProfileFromCloud(active.profile.id, userDataPath)
  try {
    clearRelayRegionPreferenceCache(userDataPath)
  } catch {
    // A leftover latency cache must not fail the sign-out itself.
  }
  return {
    status: 'signed-out',
    auth: getCurrentNephdevProfileAuthStatus(userDataPath),
    activeProfileId: list.activeProfileId,
    profiles: list.profiles
  }
}

export async function createCloudLinkedNephdevProfile(
  userDataPath: string,
  args: CreateCloudLinkedNephdevProfileArgs
): Promise<CreateCloudLinkedNephdevProfileResult> {
  const active = ensureActiveNephdevProfile(userDataPath)
  if (isNephdevCloudDevAuthEnabled()) {
    const result = createDevCloudLinkedNephdevProfile(active, userDataPath, args)
    if (result.status !== 'created') {
      return {
        status: 'reconnect-required',
        auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'created',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles,
      profile: result.list.profile
    }
  }

  const configState = getNephdevCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const operation = await runWithFreshNephdevCloudSession(
      configState.config,
      active,
      userDataPath,
      (session) => createNephdevCloudProfile(configState.config, session, args)
    )
    if (operation.status !== 'ok') {
      return {
        status: 'reconnect-required',
        auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    const created = operation.value
    const list = createCloudLinkedNephdevProfileRecord(
      created.cloud,
      { name: args.name },
      userDataPath
    )
    signInCloudSession(list.profile.id, userDataPath, created)
    return {
      status: 'created',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles,
      profile: list.profile
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function selectCurrentNephdevProfileOrg(
  userDataPath: string,
  orgId: string
): Promise<SelectNephdevProfileOrgResult> {
  const active = ensureActiveNephdevProfile(userDataPath)
  if (isNephdevCloudDevAuthEnabled()) {
    const result = selectDevNephdevCloudOrg(active, userDataPath, orgId)
    if (result.status !== 'updated') {
      return {
        status: 'reconnect-required',
        auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles
    }
  }

  const configState = getNephdevCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const list = await selectCloudOrg({
      config: configState.config,
      active,
      userDataPath,
      orgId
    })
    if (!list) {
      return {
        status: 'reconnect-required',
        auth: getNephdevProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: getCurrentNephdevProfileAuthStatus(userDataPath),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
