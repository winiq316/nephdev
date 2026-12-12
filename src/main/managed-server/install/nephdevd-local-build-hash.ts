import { join } from 'node:path'
import { hashNephdevdLauncher } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-build-identity'
import { NEPHDEVD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'

export function computeLocalNephdevdBuildHash(localNephdevdDir: string): string {
  return hashNephdevdLauncher(join(localNephdevdDir, NEPHDEVD_LAUNCHER_FILENAME))
}
