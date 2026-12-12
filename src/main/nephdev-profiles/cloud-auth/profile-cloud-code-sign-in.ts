import type { ConnectCurrentNephdevProfileResult } from '../../../shared/nephdev-profiles/nephdev-profiles'
import type { NephdevCloudAuthConfig } from './profile-cloud-auth-config'
import { exchangeNephdevCloudAuthCode } from './profile-cloud-client'
import { beginCloudConnectAttempt } from './profile-cloud-connect-attempts'
import type { NephdevCloudAuthorizationCode } from './profile-cloud-pkce'
import { getCurrentNephdevProfileAuthStatus } from './profile-cloud-service'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import { ensureActiveNephdevProfile } from '../profile-index-store'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

/** Redeems a code whose browser leg ran on another device; the verifier never left this host. */
export async function signInCurrentNephdevProfileWithCode(
  userDataPath: string,
  config: NephdevCloudAuthConfig,
  code: NephdevCloudAuthorizationCode,
  guards: CloudSessionCommitGuards = {}
): Promise<ConnectCurrentNephdevProfileResult> {
  const active = ensureActiveNephdevProfile(userDataPath)
  const attempt = beginCloudConnectAttempt()
  const auth = () => getCurrentNephdevProfileAuthStatus(userDataPath)
  let exchange: Awaited<ReturnType<typeof exchangeNephdevCloudAuthCode>>
  try {
    exchange = await exchangeNephdevCloudAuthCode(config, {
      ...code,
      localProfileId: active.profile.id,
      // Created if missing: a first sign-in may come before anything else wrote it.
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
  } catch (error) {
    return {
      status: 'failed',
      auth: auth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
  const outcome = await commitExchangedCloudSession({
    config,
    profileId: active.profile.id,
    userDataPath,
    attempt,
    exchange,
    guards
  })
  if (outcome.status === 'cancelled') {
    return { status: 'cancelled', auth: auth() }
  }
  if (outcome.status === 'refused') {
    return { status: 'failed', auth: auth(), error: outcome.error }
  }
  return {
    status: 'connected',
    auth: auth(),
    activeProfileId: outcome.list.activeProfileId,
    profiles: outcome.list.profiles
  }
}
