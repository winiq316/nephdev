import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listNephdevdArtifactFilenames, readNephdevdArtifactIdentity } from './nephdevd-artifact-identity'
import { nephdevdStandaloneArtifactFilenames } from '../../../shared/remote-runtime/nephdevd-distribution/nephdevd-standalone-artifacts'
import { computeNephdevdFullVersion } from '../../../../config/scripts/nephdevd-distribution/server-bundle/nephdevd-artifact-version.mjs'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function seedStandaloneSlot(target: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nephdevd-standalone-identity-'))
  dirs.push(dir)
  for (const filename of nephdevdStandaloneArtifactFilenames(target, null)) {
    const filePath = join(dir, filename)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, filename === '.server-target' ? `${target}\n` : `content:${filename}\n`)
  }
  return dir
}

describe('standalone nephdevd artifact identity without mobile-web/manifest.json', () => {
  it('enumerates CLI, workers, native helpers, and assets when mobile-web manifest is absent', async () => {
    const dir = seedStandaloneSlot('linux-x64-glibc')
    const filenames = await listNephdevdArtifactFilenames(dir)

    expect(filenames).toContain('nephdevd')
    expect(filenames).toContain('out/cli/index.js')
    expect(filenames).toContain('out/package.json')
    expect(filenames).toContain('daemon-entry.js')
    expect(filenames).toContain('session-scanner-service-entry.js')
    expect(filenames).toContain('bin/nephdev-terminal-host')
    expect(filenames).toContain('bin/nephdev-sidecar')
    expect(filenames).toContain('bin/journal-file-lock')
    expect(filenames).toContain('bin/nephdev-provider-exec')
    expect(filenames).toContain('ripgrep/linux-x64/rg')
    expect(filenames).not.toContain('out/mobile-web/manifest.json')
  })

  it('includes Windows addons and ConPTY files when mobile-web manifest is absent', async () => {
    const dir = seedStandaloneSlot('win32-x64')
    const filenames = await listNephdevdArtifactFilenames(dir)

    expect(filenames).toContain('nephdevd.exe')
    expect(filenames).toContain('windows-process-tree.node')
    expect(filenames).toContain('windows-security.node')
    expect(filenames).toContain('windows-registry.node')
    expect(filenames).toContain('bin/nephdev.exe')
    expect(filenames).toContain('bin/conpty/conpty.dll')
    expect(filenames).toContain('bin/conpty/OpenConsole.exe')
  })

  it('matches computeNephdevdFullVersion and changes when a worker or CLI file changes', async () => {
    const dir = seedStandaloneSlot('darwin-arm64')
    const builtVersion = computeNephdevdFullVersion(dir, {
      target: 'darwin-arm64',
      agentBrowserFilename: null,
      standalone: true
    })
    const readVersion = await readNephdevdArtifactIdentity(dir)
    expect(readVersion).toBe(builtVersion)

    writeFileSync(join(dir, 'out/cli/index.js'), 'mutated-cli\n')
    const mutatedVersion = await readNephdevdArtifactIdentity(dir)
    expect(mutatedVersion).not.toBe(readVersion)
  })
})
