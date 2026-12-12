import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  NEPHDEVD_MOBILE_WEB_MANIFEST,
  NEPHDEVD_VERSION,
  nephdevdArtifactFilenames
} from '../../../../src/shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts.ts'
import { nephdevdStandaloneArtifactFilenames } from '../../../../src/shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-artifacts.ts'
import { readNephdevdMobileWebAssetFilenames } from './nephdevd-mobile-web-bundle.mjs'

/** The runtime enters through `.runtime-node`'s executableSha256 string, never its bytes (design D2). */
export function computeNephdevdFullVersion(
  artifactDir,
  { target, agentBrowserFilename, standalone = false }
) {
  const hash = createHash('sha256')
  const filenames = standalone
    ? nephdevdStandaloneArtifactFilenames(
        target,
        existsSync(join(artifactDir, NEPHDEVD_MOBILE_WEB_MANIFEST))
          ? readNephdevdMobileWebAssetFilenames(artifactDir)
          : null
      )
    : nephdevdArtifactFilenames(target, readNephdevdMobileWebAssetFilenames(artifactDir))
  for (const filename of filenames) {
    const artifactPath = join(artifactDir, filename)
    if (!existsSync(artifactPath)) {
      const manifestFile = standalone
        ? 'src/shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-artifacts.ts'
        : 'src/shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts.ts'
      throw new Error(
        `nephdevd declares ${filename} in ${standalone ? 'STANDALONE_COMMON_FILES' : 'NEPHDEVD_ARTIFACTS'} ` +
          `but never emitted it. Add the build step, or drop it from ${manifestFile}.`
      )
    }
    hash.update(readFileSync(artifactPath))
  }
  if (agentBrowserFilename && existsSync(join(artifactDir, agentBrowserFilename))) {
    hash.update(readFileSync(join(artifactDir, agentBrowserFilename)))
  }
  return `${NEPHDEVD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}
