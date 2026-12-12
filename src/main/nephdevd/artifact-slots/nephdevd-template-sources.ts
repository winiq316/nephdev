import { dirname, join } from 'node:path'
import {
  NEPHDEVD_TEMPLATE_TARGETS_DIR,
  isNephdevdExecutableArtifact,
  nephdevdArtifactFilenames,
  nephdevdTemplateCommonFilenames,
  nephdevdTemplatePackagedRipgrep,
  nephdevdTemplateTargetFilenames
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import {
  nephdevdStandaloneArtifactFilenames,
  nephdevdStandaloneTemplateCommonFilenames,
  nephdevdStandaloneTemplateTargetFilenames
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-artifacts'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { ArtifactSource, ExpectedSha256 } from './nephdevd-artifact-source-verification'
import {
  isStandaloneBunTemplateManifest,
  resolveManifestTarget,
  type NephdevdTemplateManifest
} from './nephdevd-template-manifest'
import { NephdevdHostUnsupportedError } from '../diagnostics/nephdevd-host-unavailable'

export function resolveTemplateArtifactSources(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: NephdevdTemplateManifest,
  mobileWebAssets: readonly string[]
): ArtifactSource[] {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetDir = join(templateDir, NEPHDEVD_TEMPLATE_TARGETS_DIR, resolvedTarget)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new NephdevdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone NephDev server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new NephdevdHostUnsupportedError(`Packaged nephdevd template does not support ${target}`)
  }
  const packagedRipgrep = nephdevdTemplatePackagedRipgrep(
    manifest.schemaVersion,
    resolvedTarget,
    targetManifest.packagedRipgrep
  )
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const shared = manifest.packagedCommonPaths
  const targetFiles = new Set(
    standalone
      ? nephdevdStandaloneTemplateTargetFilenames(resolvedTarget)
      : nephdevdTemplateTargetFilenames(resolvedTarget)
  )
  const allFilenames = standalone
    ? nephdevdStandaloneArtifactFilenames(resolvedTarget, mobileWebAssets)
    : nephdevdArtifactFilenames(resolvedTarget, mobileWebAssets)
  const required = allFilenames.map((filename) => {
    const rel = shared && Object.hasOwn(shared, filename) ? shared[filename] : undefined
    const root =
      rel || filename === packagedRipgrep
        ? dirname(templateDir)
        : targetFiles.has(filename)
          ? targetDir
          : templateDir
    return {
      filename,
      path: join(root, ...(rel ?? filename).split('/')),
      executable: isNephdevdExecutableArtifact(filename)
    }
  })
  if (!targetManifest.browserName) {
    return required
  }
  return [
    ...required,
    {
      filename: targetManifest.browserName,
      path: join(
        targetManifest.packagedBrowser ? dirname(templateDir) : targetDir,
        targetManifest.browserName
      ),
      executable: true
    }
  ]
}

export function resolveExpectedTemplateSha256(
  target: NodeRuntimeTarget,
  manifest: NephdevdTemplateManifest,
  mobileWebAssets: readonly string[]
): Map<string, ExpectedSha256> {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new NephdevdHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone NephDev server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new NephdevdHostUnsupportedError(`Packaged nephdevd template does not support ${target}`)
  }
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const expected = new Map<string, ExpectedSha256>()
  const commonFiles = standalone
    ? nephdevdStandaloneTemplateCommonFilenames(mobileWebAssets)
    : nephdevdTemplateCommonFilenames(mobileWebAssets)
  for (const filename of commonFiles) {
    const sha256 = manifest.commonSha256[filename]
    if (!sha256) {
      throw new Error(`Packaged nephdevd template manifest omits ${filename}`)
    }
    expected.set(filename, { sha256, label: `nephdevd template ${filename}` })
  }
  const targetFiles = standalone
    ? nephdevdStandaloneTemplateTargetFilenames(resolvedTarget)
    : nephdevdTemplateTargetFilenames(resolvedTarget)
  for (const filename of targetFiles) {
    const sha256 = targetManifest.files[filename]
    if (!sha256) {
      throw new Error(`Packaged nephdevd template manifest omits ${target} ${filename}`)
    }
    expected.set(filename, { sha256, label: `${target} ${filename}` })
  }
  if (targetManifest.browserName && targetManifest.browserSha256) {
    if (expected.has(targetManifest.browserName)) {
      throw new Error(`Packaged nephdevd template ${target} browser name collides with a slot file`)
    }
    expected.set(targetManifest.browserName, {
      sha256: targetManifest.browserSha256,
      label: `${target} browser`
    })
  }
  return expected
}
