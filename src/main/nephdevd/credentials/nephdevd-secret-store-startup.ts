import { join } from 'node:path'
import { prepareNephdevdSecretStore } from '../host-runtime/nephdevd-host-adapters'

export async function prepareNephdevdSecretStoreAndMigrate(userDataPath: string): Promise<void> {
  const { getSecretStore } = await import('../../../shared/secure-storage/secret-store')
  const { reportSecretProtectionGap } = await import('../../host/secret-protection-report')
  const { migratePlaintextCredentials, nephdevdCredentialRoot } =
    await import('./nephdevd-plaintext-credential-migration')
  // Keep sealing keys outside disposable NEPHDEV_USER_DATA roots.
  if (await prepareNephdevdSecretStore(nephdevdCredentialRoot(), userDataPath)) {
    await migratePlaintextCredentials(getSecretStore())
  }
  reportSecretProtectionGap({ dataFile: join(userDataPath, 'nephdev-data.json') })
}
