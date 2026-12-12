import { expect, it } from 'vitest'
import { stripRetiredGlobalSettings } from './terminal-settings-migrations'

it("drops only an Antigravity Command whose program is NephDev's deleted agy copy", () => {
  const nephdevCopies = [
    '/Users/me/Library/Application\\ Support/nephdev/agent-runtimes/agy/1.5.16/agy',
    '"/home/me/.config/nephdev/agent-runtimes/agy/1.5.16/agy" --verbose',
    'NO_COLOR=1 /home/me/.config/nephdev/agent-runtimes/agy/1.5.16/agy',
    '& "C:\\Users\\me\\AppData\\Roaming\\nephdev\\agent-runtimes\\agy\\1.5.16\\agy.exe"'
  ]
  for (const antigravity of nephdevCopies) {
    const stored = {
      agentCmdOverrides: { antigravity, claude: '/opt/claude' },
      antigravityManagedAgyEnabled: false,
      antigravityUsageEnabled: false,
      experimentalTerminalAttention: true,
      experimentalRustTerminalHost: true
    }
    expect(stripRetiredGlobalSettings(stored)).toEqual({
      agentCmdOverrides: { claude: '/opt/claude' }
    })
  }
  for (const antigravity of [
    '/Users/me/.local/bin/agy',
    'agy --log-file /tmp/agent-runtimes/agy/1.5.16/agy'
  ]) {
    const own = { agentCmdOverrides: { antigravity } }
    expect(stripRetiredGlobalSettings(own)).toEqual(own)
  }
})

it('drops the retired first-bot card skip flag and keeps Enable bots as saved', () => {
  for (const botsEnabled of [true, false]) {
    const stored = { botsEnabled, botsOnboardingCardHidden: true }
    expect(stripRetiredGlobalSettings(stored)).toEqual({ botsEnabled })
  }
})
