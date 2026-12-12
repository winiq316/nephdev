import { test } from '../desktop/electron-fixtures/nephdev-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { focusActiveTerminalInput } from '../terminal/input/terminal'
import { getTerminalContent } from '../terminal/layout/terminal-pane-identity'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('launches an agent TUI with a live multiline composer', async ({ nephdevPage }) => {
  await waitForSessionReady(nephdevPage)
  await waitForActiveWorktree(nephdevPage)
  await ensureTerminalVisible(nephdevPage)
  await configureGoldenStubAgent(nephdevPage)
  await launchGoldenStubAgentFromNewTab(nephdevPage)

  const activeTab = nephdevPage.locator('[data-testid="sortable-tab"][data-active="true"]')
  await expect(activeTab).toHaveAttribute('data-tab-title', /Codex|Golden Stub Agent/i)

  await focusActiveTerminalInput(nephdevPage)
  await nephdevPage.keyboard.type('hello from e2e')
  await nephdevPage.keyboard.press('Shift+Enter')
  await nephdevPage.keyboard.type('second line')

  await expect
    .poll(() => getTerminalContent(nephdevPage), { timeout: 10_000 })
    .toContain('> hello from e2e\r\n  second line')
  expect(await getTerminalContent(nephdevPage)).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
})
