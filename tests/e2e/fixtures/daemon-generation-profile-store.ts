import path from 'node:path'
import { installNephdevdHostAdapters } from '../../../src/main/nephdevd/host-runtime/nephdevd-host-adapters'
import type { Store } from '../../../src/main/persistence/loading-store/store'
import { createProfileStateStore } from '../../../src/main/persistence/profile-state/startup/profile-state-store-factory'

export function createDaemonGenerationProfileStore(directory: string): Store {
  installNephdevdHostAdapters()
  // The bundled fixture has no profile writer worker; use the synchronous SQLite authority.
  return createProfileStateStore({
    dataFile: path.join(directory, 'nephdev-data.json'),
    databaseFile: path.join(directory, 'profile-state.sqlite'),
    profileId: 'legacy-close-fixture'
  }).store
}
