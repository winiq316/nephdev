import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { nephdevdPendingActivationPath } from '../../../shared/remote-runtime/serve-supervisor/nephdevd-supervised-update-handoff'
import {
  classifyStandaloneNephdevdInstall,
  writePendingNephdevdActivationIntent
} from './nephdevd-remote-updater-eligibility'

const roots: string[] = []
afterEach(async () => {
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

async function basePackage(versionFile: string): Promise<{ installRoot: string; data: string }> {
  const root = await mkdtemp(join(tmpdir(), 'nephdevd-eligibility-'))
  roots.push(root)
  await mkdir(join(root, 'nephdev-server', 'bin'), { recursive: true })
  await mkdir(join(root, 'nephdev-server', 'nephdevd'))
  await writeFile(join(root, 'nephdev-server', 'bin', 'nephdev-ide'), '#!/bin/sh\n')
  await writeFile(join(root, 'nephdev-server', 'VERSION'), versionFile)
  return { installRoot: join(root, 'nephdev-server', 'nephdevd'), data: join(root, 'data') }
}

describe('classifyStandaloneNephdevdInstall', () => {
  const identity = 'nephdev 1.4.300\nnephdevd 0.1.0+aaaaaaaaaaaa\ntarget linux-x64-glibc\n'

  it('tells a Node package, a Bun package and an unreadable manifest apart', async () => {
    const node = await basePackage(`${identity}node 24.1.0\n`)
    const bun = await basePackage(`${identity}runtime standalone-bun\n`)
    const invalid = await basePackage(`${identity}runtime something-else\n`)

    await expect(classifyStandaloneNephdevdInstall(node.installRoot, node.data)).resolves.toBe(
      'node-tarball'
    )
    await expect(classifyStandaloneNephdevdInstall(bun.installRoot, bun.data)).resolves.toBe(
      'standalone-bun'
    )
    await expect(classifyStandaloneNephdevdInstall(invalid.installRoot, invalid.data)).resolves.toBe(
      'none'
    )
  })

  it('recognizes a slot only once this profile has activated or journaled it', async () => {
    const { data } = await basePackage(identity)
    const slot = join(data, '.nephdev-remote', 'nephdevd-0.1.0+bbbbbbbbbbbb')
    await mkdir(slot, { recursive: true })

    await expect(classifyStandaloneNephdevdInstall(slot, data)).resolves.toBe('none')
    await writeFile(join(data, '.nephdev-remote', 'nephdevd-active.json'), '{}')
    await expect(classifyStandaloneNephdevdInstall(slot, data)).resolves.toBe('activated-slot')

    // The server sees its own root with links resolved while the data root keeps its configured spelling.
    const alias = join(data, '..', 'data-alias')
    await symlink(data, alias, 'junction')
    await expect(classifyStandaloneNephdevdInstall(await realpath(slot), alias)).resolves.toBe(
      'activated-slot'
    )
  })
})

describe('writePendingNephdevdActivationIntent', () => {
  const intent = {
    schemaVersion: 1,
    candidateVersion: '0.1.0+aaaaaaaaaaaa',
    candidateAppVersion: '1.4.301',
    buildHash: '0123456789abcdef',
    fromVersion: '1.4.300',
    requestedAt: '2026-01-01T00:00:00.000Z',
    incumbentPid: 4242
  } as const

  it('publishes nothing when the host stops while the request is being written', async () => {
    const { data } = await basePackage('nephdev 1.4.300\n')
    const stop = new AbortController()

    const writing = writePendingNephdevdActivationIntent(data, intent, stop.signal)
    stop.abort(new Error('This server is stopping.'))

    await expect(writing).rejects.toThrow(/stopping/)
    expect(existsSync(nephdevdPendingActivationPath(data))).toBe(false)
    await expect(readdir(join(data, '.nephdev-remote'))).resolves.toEqual([])
  })

  it('withdraws the request when the stop lands after the publish check has answered', async () => {
    const { data } = await basePackage('nephdev 1.4.300\n')
    let reads = 0
    // Running at the publish check, stopped by the time the rename is done.
    const stop = {
      get aborted(): boolean {
        reads += 1
        return reads > 1
      },
      throwIfAborted(): void {
        if (reads > 1) {
          throw new Error('This server is stopping.')
        }
      }
    }

    await expect(writePendingNephdevdActivationIntent(data, intent, stop)).rejects.toThrow(/stopping/)

    await expect(readdir(join(data, '.nephdev-remote'))).resolves.toEqual([])
  })

  it('publishes the whole request when nothing stops it', async () => {
    const { data } = await basePackage('nephdev 1.4.300\n')

    await writePendingNephdevdActivationIntent(data, intent, new AbortController().signal)

    expect(JSON.parse(await readFile(nephdevdPendingActivationPath(data), 'utf8'))).toEqual({
      schemaVersion: 1,
      candidateVersion: '0.1.0+aaaaaaaaaaaa',
      candidateAppVersion: '1.4.301',
      buildHash: '0123456789abcdef',
      fromVersion: '1.4.300',
      requestedAt: '2026-01-01T00:00:00.000Z',
      incumbentPid: 4242
    })
  })
})
