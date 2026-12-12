import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveCompatibilityCliCommand,
  resolvePackagedWindowsCompatibilityCommand
} from './runtime-compatibility'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('resolvePackagedWindowsCompatibilityCommand', () => {
  it('accepts the packaged launcher path a shared tool process publishes', () => {
    vi.stubEnv('NEPHDEV_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv(
      'NEPHDEV_CLI_COMMAND',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\nephdev\\resources\\bin\\nephdev.exe'
    )
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('nephdev')
  })

  it('accepts a POSIX nephdev-ide path', () => {
    vi.stubEnv('NEPHDEV_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('NEPHDEV_CLI_COMMAND', '/opt/stably-nephdev/nephdev-ide')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('nephdev-ide')
  })

  it('accepts mixed-case Windows executable basenames', () => {
    vi.stubEnv('NEPHDEV_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('NEPHDEV_CLI_COMMAND', 'C:\\Program Files\\NephDev\\resources\\bin\\NephDev.exe')
    expect(resolvePackagedWindowsCompatibilityCommand()).toBe('nephdev')
  })

  it('still refuses anything that is not the NephDev launcher', () => {
    vi.stubEnv('NEPHDEV_WINDOWS_PACKAGED_CLI_LAUNCHER', '1')
    vi.stubEnv('NEPHDEV_CLI_COMMAND', 'C:\\Tools\\nephdev-dev.exe')
    expect(() => resolvePackagedWindowsCompatibilityCommand()).toThrow(
      'did not provide a valid resume command'
    )
  })
})

describe('resolveCompatibilityCliCommand', () => {
  it('names a dev launcher path as nephdev-dev', () => {
    vi.stubEnv('NEPHDEV_CLI_COMMAND', '/home/alice/nephdev/out/nephdev-dev')
    expect(resolveCompatibilityCliCommand()).toBe('nephdev-dev')
  })
})
