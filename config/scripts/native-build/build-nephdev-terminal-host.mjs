import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildRustBinary, parseGlibcFloorArg, rustBinaryFingerprint } from './rust-binary-build.mjs'

const TERMINAL_HOST_SPEC = {
  crateName: 'nephdev-terminal-host',
  wrapperScript: 'config/scripts/native-build/build-nephdev-terminal-host.mjs',
  fallbackLabel: 'Node daemon'
}

export function nephdevTerminalHostFingerprint(
  root,
  platform,
  arch,
  targetTriple = 'host',
  glibcFloor = 'desktop'
) {
  return rustBinaryFingerprint(TERMINAL_HOST_SPEC, root, platform, arch, targetTriple, glibcFloor)
}

export function buildNephdevTerminalHost(
  output,
  arch = process.arch,
  { platform = process.platform, optional = false, glibcFloor = 'desktop' } = {}
) {
  return buildRustBinary(TERMINAL_HOST_SPEC, output, arch, { platform, optional, glibcFloor })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const binName = process.platform === 'win32' ? 'nephdev-terminal-host.exe' : 'nephdev-terminal-host'
  buildNephdevTerminalHost(
    resolve('native/nephdev-terminal-host/.build', `${process.platform}-${process.arch}`, binName),
    process.arch,
    { glibcFloor: parseGlibcFloorArg() }
  )
}
