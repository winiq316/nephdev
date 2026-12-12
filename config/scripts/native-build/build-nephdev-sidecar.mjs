import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildRustBinary, parseGlibcFloorArg, rustBinaryFingerprint } from './rust-binary-build.mjs'

const SIDECAR_SPEC = {
  crateName: 'nephdev-sidecar',
  wrapperScript: 'config/scripts/native-build/build-nephdev-sidecar.mjs',
  fallbackLabel: 'Node watcher'
}

export function nephdevSidecarFingerprint(
  root,
  platform,
  arch,
  targetTriple = 'host',
  glibcFloor = 'desktop'
) {
  return rustBinaryFingerprint(SIDECAR_SPEC, root, platform, arch, targetTriple, glibcFloor)
}

export function buildNephdevSidecar(
  output,
  arch = process.arch,
  { platform = process.platform, optional = false, glibcFloor = 'desktop' } = {}
) {
  return buildRustBinary(SIDECAR_SPEC, output, arch, { platform, optional, glibcFloor })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const binName = process.platform === 'win32' ? 'nephdev-sidecar.exe' : 'nephdev-sidecar'
  buildNephdevSidecar(
    resolve('native/nephdev-sidecar/.build', `${process.platform}-${process.arch}`, binName),
    process.arch,
    { glibcFloor: parseGlibcFloorArg() }
  )
}
