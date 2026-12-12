import type * as ChildProcess from 'node:child_process'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const spawnMock = vi.hoisted(() =>
  vi.fn((_command: string, _args: string[], _options: { env?: NodeJS.ProcessEnv }) => ({
    once: vi.fn(),
    unref: vi.fn()
  }))
)
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildProcess>()),
  spawn: spawnMock
}))

import { launchNephdevApp } from './launch'

describe('launchNephdevApp', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    spawnMock.mockClear()
  })

  it('keeps the WSL bridge caller context out of the app and its terminals', () => {
    vi.stubEnv('NEPHDEV_OPEN_COMMAND', '')
    vi.stubEnv('NEPHDEV_APP_EXECUTABLE', '/opt/nephdev/nephdev')
    vi.stubEnv('NEPHDEV_USER_DATA_PATH', '/tmp/nephdev-launch-test-profile')
    vi.stubEnv('NEPHDEV_CLI_CWD', '/home/me/repo')
    vi.stubEnv('NEPHDEV_CLI_WSL_DISTRO', 'Ubuntu')

    launchNephdevApp()

    expect(spawnMock).toHaveBeenCalledTimes(1)
    const { env } = spawnMock.mock.calls[0][2]
    expect(env).not.toHaveProperty('NEPHDEV_CLI_CWD')
    expect(env).not.toHaveProperty('NEPHDEV_CLI_WSL_DISTRO')
    expect(env?.NEPHDEV_USER_DATA_PATH).toBe(resolve('/tmp/nephdev-launch-test-profile'))
  })
})
