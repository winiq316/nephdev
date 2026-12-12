import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  NEPHDEVD_MOBILE_WEB_MANIFEST,
  NEPHDEVD_SERVER_TARGET_FILENAME,
  NEPHDEVD_VERSION,
  nephdevdArtifactFilenames,
  nephdevdMobileWebAssetFilenames
} from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-artifacts'
import { nephdevdStandaloneArtifactFilenames } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-artifacts'
import {
  COMPAT_SERVER_TARGETS,
  SERVER_TARGETS
} from '../../../shared/node-runtime/node-runtime-pin'
import { nephdevdAgentBrowserNativeName } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-agent-browser-name'

/** Hash installed bytes in the build's order; a version marker is not proof of delivery. */
export async function readNephdevdArtifactIdentity(directory: string): Promise<string> {
  const hash = createHash('sha256')
  for (const filename of await listNephdevdArtifactFilenames(directory)) {
    for await (const chunk of createReadStream(join(directory, filename))) {
      hash.update(chunk)
    }
  }
  return `${NEPHDEVD_VERSION}+${hash.digest('hex').slice(0, 12)}`
}

/** The installed files the artifact identity covers, in the build's order. */
export async function listNephdevdArtifactFilenames(directory: string): Promise<string[]> {
  const pathExists = (filename: string): Promise<boolean> =>
    access(join(directory, filename)).then(
      () => true,
      () => false
    )
  const standaloneBin = (await pathExists('nephdevd.exe'))
    ? 'nephdevd.exe'
    : (await pathExists('nephdevd'))
      ? 'nephdevd'
      : null
  if (standaloneBin) {
    if (await pathExists(NEPHDEVD_SERVER_TARGET_FILENAME)) {
      const target = z
        .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
        .parse((await readFile(join(directory, NEPHDEVD_SERVER_TARGET_FILENAME), 'utf8')).trim())
      const platform = target.startsWith('win32-')
        ? 'win32'
        : target.startsWith('darwin-')
          ? 'darwin'
          : 'linux'
      const browser = nephdevdAgentBrowserNativeName(
        platform,
        target.split('-')[1] ?? '',
        target.endsWith('-musl') ? 'musl' : 'glibc'
      )
      const mobileWebAssets = (await pathExists(NEPHDEVD_MOBILE_WEB_MANIFEST))
        ? nephdevdMobileWebAssetFilenames(
            await readFile(join(directory, NEPHDEVD_MOBILE_WEB_MANIFEST), 'utf8')
          )
        : null
      const filenames = nephdevdStandaloneArtifactFilenames(target, mobileWebAssets)
      if (await pathExists(browser)) {
        filenames.push(browser)
      }
      return filenames
    }
    const exeSuffix = standaloneBin.endsWith('.exe') ? '.exe' : ''
    const candidates = [
      standaloneBin,
      `bin/nephdev-terminal-host${exeSuffix}`,
      `bin/nephdev-sidecar${exeSuffix}`
    ]
    const present = await Promise.all(candidates.map(pathExists))
    return candidates.filter((_, index) => present[index])
  }
  const target = z
    .enum([...SERVER_TARGETS, ...COMPAT_SERVER_TARGETS])
    .parse((await readFile(join(directory, NEPHDEVD_SERVER_TARGET_FILENAME), 'utf8')).trim())
  const platform = target.startsWith('win32-')
    ? 'win32'
    : target.startsWith('darwin-')
      ? 'darwin'
      : 'linux'
  const browser = nephdevdAgentBrowserNativeName(
    platform,
    target.split('-')[1] ?? '',
    target.endsWith('-musl') ? 'musl' : 'glibc'
  )
  const filenames = nephdevdArtifactFilenames(
    target,
    nephdevdMobileWebAssetFilenames(await readFile(join(directory, NEPHDEVD_MOBILE_WEB_MANIFEST), 'utf8'))
  )
  if (existsSync(join(directory, browser))) {
    filenames.push(browser)
  }
  return filenames
}
