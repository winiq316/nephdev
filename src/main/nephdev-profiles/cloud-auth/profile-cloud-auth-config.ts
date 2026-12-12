import {
  cleanCloudServiceUrl as cleanUrl,
  cleanCloudServiceOrigin as cleanOrigin
} from '../../../shared/network/cloud-service-url'
import { resolvePushGatewayOrigin } from '../../runtime/push/push-gateway-origin'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isDeviceManaged } from '../managed-policy/managed-policy-state'

export type NephdevCloudAuthConfig = {
  apiBaseUrl: string
  authorizeEndpoint: string
  sessionEndpoint: string
  refreshEndpoint: string
  capabilitiesEndpoint: string
  profileEndpoint: string
  orgEndpoint: string
  logoutEndpoint: string
  relayTokenEndpoint: string
  connectorTokenEndpoint: string
  relayDirectorUrl: string
  clientId: string
  scope: string
}

const DEFAULT_SCOPE = 'openid profile email offline_access'
const PRODUCTION_API_BASE_URL = 'https://login.onnephdev.dev'
const PRODUCTION_CLIENT_ID = 'nephdev-desktop'
const PRODUCTION_RELAY_DIRECTOR_URL = 'https://relay.onnephdev.dev'

// Packaged main omits NODE_ENV; use packaged status to gate development auth overrides.
// No installed environment (a bare Node import) reads as unpackaged, as Electron's absent `app` did.
export function isPackagedNephdevBuild(): boolean {
  return hasAppEnvironment() && getAppEnvironment().isPackaged()
}

function endpoint(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl}/`).toString()
}

export function getNephdevCloudAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedNephdevBuild(),
  managed: boolean = isDeviceManaged()
): { configured: true; config: NephdevCloudAuthConfig } | { configured: false; setupMessage: string } {
  // Packaged managed builds pin first-party endpoints so local env vars cannot spoof nephdev-cloud.
  const effectiveEnv: NodeJS.ProcessEnv = packaged && managed ? {} : env
  // Plain HTTP token endpoints are development-only.
  const allowLoopbackHttp = !packaged
  const cleanEndpointUrl = (value: string | undefined): string | null =>
    cleanUrl(value, allowLoopbackHttp)
  const configuredApiBaseUrl = effectiveEnv.NEPHDEV_CLOUD_API_URL?.trim()
  // Packaged builds need defaults; first-party endpoints and public client IDs are not secrets.
  const apiBaseUrl = configuredApiBaseUrl
    ? cleanEndpointUrl(configuredApiBaseUrl)
    : packaged
      ? PRODUCTION_API_BASE_URL
      : null
  const clientId =
    effectiveEnv.NEPHDEV_CLOUD_CLIENT_ID?.trim() || (packaged ? PRODUCTION_CLIENT_ID : undefined)
  if (!apiBaseUrl || !clientId) {
    return {
      configured: false,
      setupMessage: 'NephDev Cloud sign-in is not configured for this build.'
    }
  }

  const authBaseUrl = cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_AUTH_URL) ?? apiBaseUrl
  return {
    configured: true,
    config: {
      apiBaseUrl,
      authorizeEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_AUTHORIZE_URL) ??
        endpoint(authBaseUrl, '/v1/desktop/auth/authorize'),
      sessionEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_SESSION_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/session'),
      refreshEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_REFRESH_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/refresh'),
      capabilitiesEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_CAPABILITIES_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/capabilities'),
      profileEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_PROFILE_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/profile'),
      orgEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_ORG_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/org'),
      logoutEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_LOGOUT_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/logout'),
      relayTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_RELAY_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/relay-token'),
      connectorTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.NEPHDEV_CLOUD_CONNECTOR_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/connector-token'),
      relayDirectorUrl:
        cleanOrigin(effectiveEnv.NEPHDEV_RELAY_URL, allowLoopbackHttp) ??
        PRODUCTION_RELAY_DIRECTOR_URL,
      clientId,
      scope: effectiveEnv.NEPHDEV_CLOUD_AUTH_SCOPE?.trim() || DEFAULT_SCOPE
    }
  }
}

/** Host-key authentication keeps phone push available without a signed-in account. */
export function getNephdevPushGatewayUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedNephdevBuild()
): string {
  return resolvePushGatewayOrigin(env, packaged)
}

export function allowsPlaintextNephdevCloudSession(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedNephdevBuild()
): boolean {
  return (
    env.NEPHDEV_CLOUD_ALLOW_PLAINTEXT_SESSION === '1' && env.NODE_ENV !== 'production' && !packaged
  )
}

export function isNephdevCloudDevAuthEnabled(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedNephdevBuild()
): boolean {
  return env.NEPHDEV_CLOUD_DEV_AUTH === '1' && env.NODE_ENV !== 'production' && !packaged
}
