import { afterEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  allowsPlaintextNephdevCloudSession,
  getNephdevCloudAuthConfig,
  getNephdevPushGatewayUrl,
  isNephdevCloudDevAuthEnabled
} from './profile-cloud-auth-config'

const DEV_OVERRIDES = {
  NEPHDEV_CLOUD_API_URL: 'http://127.0.0.1:8787',
  NEPHDEV_CLOUD_CLIENT_ID: 'local-client',
  NEPHDEV_CLOUD_DEV_AUTH: '1',
  NEPHDEV_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
}

describe('NephDev cloud auth config read from the installed app environment', () => {
  afterEach(() => installFakeAppEnvironment())

  it('refuses dev auth, plaintext sessions and HTTP endpoints in a packaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(isNephdevCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(false)
    expect(allowsPlaintextNephdevCloudSession(DEV_OVERRIDES)).toBe(false)
    expect(getNephdevCloudAuthConfig(DEV_OVERRIDES)).toEqual({
      configured: false,
      setupMessage: 'NephDev Cloud sign-in is not configured for this build.'
    })
    expect(getNephdevPushGatewayUrl({ NEPHDEV_PUSH_GATEWAY_URL: 'http://127.0.0.1:9000' })).toBe(
      'https://push.onnephdev.dev'
    )
    expect(getNephdevCloudAuthConfig({})).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'https://login.onnephdev.dev', clientId: 'nephdev-desktop' }
    })
  })

  it('allows the dev overrides in an unpackaged host', () => {
    installFakeAppEnvironment({ isPackaged: () => false })

    expect(isNephdevCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(allowsPlaintextNephdevCloudSession(DEV_OVERRIDES)).toBe(true)
    expect(getNephdevCloudAuthConfig(DEV_OVERRIDES)).toMatchObject({
      configured: true,
      config: { apiBaseUrl: 'http://127.0.0.1:8787', clientId: 'local-client' }
    })
    expect(getNephdevCloudAuthConfig({})).toMatchObject({ configured: false })
  })

  it('ignores NEPHDEV_CLOUD_* env overrides in a packaged managed host', () => {
    installFakeAppEnvironment({ isPackaged: () => true })

    expect(
      getNephdevCloudAuthConfig(
        {
          NEPHDEV_CLOUD_API_URL: 'https://spoofed.example.com',
          NEPHDEV_CLOUD_CLIENT_ID: 'spoofed-client'
        },
        true,
        true
      )
    ).toMatchObject({
      configured: true,
      config: {
        apiBaseUrl: 'https://login.onnephdev.dev',
        authorizeEndpoint: 'https://login.onnephdev.dev/v1/desktop/auth/authorize',
        clientId: 'nephdev-desktop'
      }
    })
  })

  it('reads as unpackaged when no app environment is installed, as a bare Node import did', () => {
    // Test setup installs a fake environment, and there is no uninstall API.
    Reflect.deleteProperty(globalThis, Symbol.for('nephdev.host.appEnvironment'))
    expect(hasAppEnvironment()).toBe(false)

    expect(isNephdevCloudDevAuthEnabled(DEV_OVERRIDES)).toBe(true)
    expect(getNephdevCloudAuthConfig({})).toMatchObject({ configured: false })
  })
})
