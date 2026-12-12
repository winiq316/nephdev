import { describe, expect, it } from 'vitest'
import { prepareMcpCommandLaunch } from './mcp-command-launch'

describe('prepareMcpCommandLaunch NEPHDEV_USER_DATA_PATH boundary', () => {
  it('preserves NEPHDEV_USER_DATA_PATH only for opted-in structured-session launches', () => {
    const server = { command: process.execPath, args: ['server.js'], env: {} }
    const sealedBase = {
      NEPHDEV_STRUCTURED_SESSION: '1',
      NEPHDEV_AGENT_SESSION_ID: 'chat-1',
      NEPHDEV_USER_DATA_PATH: '/custom/nephdev-profile',
      ELECTRON_RUN_AS_NODE: '1',
      NEPHDEV_MCP_STDIO_TARGET: '{"command":"node"}'
    }

    const bridged = prepareMcpCommandLaunch(server, process.cwd(), {
      platform: 'linux',
      baseEnv: sealedBase,
      preserveUserDataPath: true
    })
    expect(bridged.env.NEPHDEV_USER_DATA_PATH).toBe('/custom/nephdev-profile')
    expect(bridged.env.NEPHDEV_AGENT_SESSION_ID).toBe('chat-1')
    expect(bridged.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(bridged.env.NEPHDEV_MCP_STDIO_TARGET).toBeUndefined()

    // Default callers (nephdev mcp connect / exec) and non-structured shells still strip it.
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), { platform: 'linux', baseEnv: sealedBase }).env
        .NEPHDEV_USER_DATA_PATH
    ).toBeUndefined()
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), {
        platform: 'linux',
        baseEnv: { NEPHDEV_USER_DATA_PATH: '/custom/nephdev-profile', NEPHDEV_STRUCTURED_SESSION: '' },
        preserveUserDataPath: true
      }).env.NEPHDEV_USER_DATA_PATH
    ).toBeUndefined()
  })

  it('matches structured marker and NEPHDEV_USER_DATA_PATH case-insensitively on Windows', () => {
    const server = { command: 'C:\\node\\node.exe', args: ['server.js'], env: {} }
    const winBase = {
      nephdev_structured_session: '1',
      nephdev_user_data_path: 'C:\\Users\\alice\\AppData\\Roaming\\nephdev-dev',
      nephdev_mcp_stdio_target_0: 'chunk'
    }

    const kept = prepareMcpCommandLaunch(server, 'C:\\work', {
      platform: 'win32',
      baseEnv: winBase,
      preserveUserDataPath: true
    })
    expect(kept.env.nephdev_user_data_path).toBe('C:\\Users\\alice\\AppData\\Roaming\\nephdev-dev')
    expect(kept.env.nephdev_mcp_stdio_target_0).toBeUndefined()

    const overridden = prepareMcpCommandLaunch(
      { ...server, env: { NEPHDEV_USER_DATA_PATH: 'C:\\explicit\\profile' } },
      'C:\\work',
      { platform: 'win32', baseEnv: winBase, preserveUserDataPath: true }
    )
    expect(overridden.env.NEPHDEV_USER_DATA_PATH).toBe('C:\\explicit\\profile')
    expect(overridden.env.nephdev_user_data_path).toBeUndefined()
  })
})
