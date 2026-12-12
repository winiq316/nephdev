// #33849: an ~/.ssh/config host whose IdentityFile uses OpenSSH tokens connects with that key, not a password prompt.
// NEPHDEV_E2E_NEPHDEVD_CONVERT_HOST=docker; NEPHDEV_E2E_NEPHDEVD_CONVERT_TEMPLATE must be built for the Docker host.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from './helpers/nephdev-app'
import { waitForSessionReady } from './helpers/store'
import { managedServer } from './helpers/nephdevd-convert-flow'
import { openSshHostSettings, seedIsolatedSshConfig } from './helpers/ssh-config-host-picker'
import {
  NEPHDEVD_CONVERT_HOST_ENV,
  startNephdevdConvertHost,
  type NephdevdConvertHost
} from './helpers/nephdevd-convert-host'

const HOST = process.env[NEPHDEVD_CONVERT_HOST_ENV]
const TEMPLATE_SOURCE = process.env.NEPHDEV_E2E_NEPHDEVD_CONVERT_TEMPLATE

test.skip(
  HOST !== 'docker' || !TEMPLATE_SOURCE,
  `Set ${NEPHDEVD_CONVERT_HOST_ENV}=docker and NEPHDEV_E2E_NEPHDEVD_CONVERT_TEMPLATE`
)
test.use({
  seedTestRepo: false,
  nephdevAppExtraEnv: { NEPHDEV_NEPHDEVD_TEMPLATE_PATH: TEMPLATE_SOURCE ?? '', SSH_AUTH_SOCK: '' }
})

let host: NephdevdConvertHost | null = null
let keyDir: string | null = null
test.afterEach(() => {
  host?.cleanup()
  host = null
  if (keyDir) {
    rmSync(keyDir, { recursive: true, force: true })
    keyDir = null
  }
})

test('an IdentityFile path with %r and %p tokens is the key Connect uses', async ({
  electronApp,
  nephdevPage
}, testInfo) => {
  // Starts a Docker host and installs NephDev's server there.
  test.setTimeout(6 * 60_000)
  host = startNephdevdConvertHost('docker', testInfo)
  keyDir = mkdtempSync(path.join(os.tmpdir(), 'nephdev-identity-tokens-'))
  // %r and %p expand to root and the mapped port; ssh -G prints them unexpanded.
  copyFileSync(host.input.identityFile!, path.join(keyDir, `id-root-${host.input.port}`))
  const alias = `nephdev-tokens-${host.input.port}`
  await seedIsolatedSshConfig(
    electronApp,
    [
      `Host ${alias}`,
      `  HostName ${host.input.host}`,
      `  Port ${host.input.port}`,
      '  User root',
      `  IdentityFile ${keyDir}/id-%r-%p`,
      '  IdentitiesOnly yes',
      ''
    ].join('\n')
  )
  await waitForSessionReady(nephdevPage)
  const targetId = await nephdevPage.evaluate(async (configHost) => {
    const { target } = await window.api.ssh.addTarget({
      target: {
        label: configHost,
        configHost,
        host: configHost,
        port: 22,
        username: '',
        source: 'ssh-config'
      }
    })
    return target.id
  }, alias)
  const section = await openSshHostSettings(nephdevPage)
  const card = section.locator(`[data-ssh-target-card][data-ssh-target-label="${alias}"]`)
  await card.hover()
  await card.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect
    .poll(() => managedServer(nephdevPage, targetId), { timeout: 4 * 60_000 })
    .toMatchObject({ kind: 'managed' })
  await expect(nephdevPage.getByRole('dialog', { name: 'SSH Password' })).toHaveCount(0)
})
