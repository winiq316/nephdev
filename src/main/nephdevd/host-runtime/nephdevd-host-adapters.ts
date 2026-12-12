import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { NEPHDEVD_CLI_PACKAGE_FILENAME } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import {
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import { createNodeServiceEnvironment } from '../../backend/node-service-environment'
import { setSecretStore } from '../../../shared/secure-storage/secret-store'
import { resolveNephdevdInstallRoot, resolveNephdevdPath } from './nephdevd-app-paths'
import { getNephdevdCliLauncherPath } from '../serve-startup/nephdevd-cli-launcher'
import { createNephdevdSecretStore, type NephdevdSecretStore } from '../credentials/nephdevd-secret-store'
import { setSpeechServiceFactories } from '../../speech/speech-runtime-service'
import { nephdevdSpeechServiceFactories } from './nephdevd-speech-services'

let quitRegisteredHandlers = (): void => {}

export function runNephdevdQuitHandlers(): void {
  quitRegisteredHandlers()
}

function createNodeAppEnvironment(): AppEnvironment {
  const host = createNodeServiceEnvironment({
    getPath: resolveNephdevdPath,
    getAppPath: () => resolveNephdevdInstallRoot(),
    getVersion: () => process.env.NEPHDEV_VERSION ?? '0.0.0-nephdevd',
    isPackaged: () => true,
    getCliLauncherPath: getNephdevdCliLauncherPath
  })
  quitRegisteredHandlers = host.runQuitHandlers
  return host.environment
}

let nephdevdSecretStore: NephdevdSecretStore | null = null

export async function prepareNephdevdSecretStore(
  keyDir: string,
  userDataPath: string
): Promise<boolean> {
  if (!nephdevdSecretStore) {
    throw new Error('nephdevd_secret_store_not_installed — call installNephdevdHostAdapters() first')
  }
  return nephdevdSecretStore.prepare({ keyDir, userDataPath })
}

/** Stamp the bundle’s own release so inherited desktop versions cannot misidentify this server. */
export function stampNephdevdAppVersion(installRoot: () => string = resolveNephdevdInstallRoot): void {
  let version: unknown
  try {
    const path = join(installRoot(), ...NEPHDEVD_CLI_PACKAGE_FILENAME.split('/'))
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    version = parsed && typeof parsed === 'object' && 'version' in parsed ? parsed.version : null
  } catch {
    return
  }
  if (typeof version === 'string' && version.length > 0) {
    process.env.NEPHDEV_APP_VERSION = version
  }
}

export function installNephdevdHostAdapters(): void {
  stampNephdevdAppVersion()
  setAppEnvironment(createNodeAppEnvironment())
  nephdevdSecretStore = createNephdevdSecretStore()
  setSecretStore(nephdevdSecretStore)
  setSpeechServiceFactories(nephdevdSpeechServiceFactories)
}
