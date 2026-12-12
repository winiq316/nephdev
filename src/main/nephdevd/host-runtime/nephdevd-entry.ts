import process from 'node:process'
import { startBackendCore } from '../../backend/core-runtime'
import { resolveUserDataPath } from './nephdevd-app-paths'
import { prepareNephdevdCliLauncher } from '../serve-startup/nephdevd-cli-launcher'
import { installNephdevdHostAdapters, runNephdevdQuitHandlers } from './nephdevd-host-adapters'
import { prepareNephdevdSecretStoreAndMigrate } from '../credentials/nephdevd-secret-store-startup'
import type { NephdevdHandle, NephdevdOptions } from '../serve-startup/nephdevd-start-contract'
import { stampRuntimeSourceEnv } from '../../../shared/remote-runtime/host-catalog/runtime-source-env'
import { NEPHDEV_SERVE_SUPERVISED_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { trackManagedProviderRelayOwnership } from '../../provider-relay/provider-relay-ownership'

/** Resolve after transport readiness publishes the desktop-compatible serve payload. */
export async function startNephdevd(options: NephdevdOptions = {}): Promise<NephdevdHandle> {
  installNephdevdHostAdapters()
  trackManagedProviderRelayOwnership()
  // Worker-row writers read the boot id synchronously; prime it before any worker starts.
  void import('../../system/system-boot').then(({ readSystemBootId }) => readSystemBootId())
  // Inherited terminal identity must not fence nephdevd’s CLI children to the launching desktop.
  stampRuntimeSourceEnv(process.env, null)
  const userDataPath = resolveUserDataPath()
  // Override inherited data roots so CLI-shared Codex homes resolve on this host.
  process.env.NEPHDEV_USER_DATA_PATH = userDataPath
  return startBackendCore({
    userDataPath,
    supervised: process.env[NEPHDEV_SERVE_SUPERVISED_ENV] === '1',
    options,
    prepareCliLauncher: prepareNephdevdCliLauncher,
    prepareSecrets: prepareNephdevdSecretStoreAndMigrate,
    runQuitHandlers: runNephdevdQuitHandlers
  })
}
