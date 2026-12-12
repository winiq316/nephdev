import { test } from '../desktop/electron-fixtures/nephdev-app'
import { expect } from '@stablyai/playwright-test'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_EXIT_MARKER,
  launchGoldenStubAgentFromNewTab
} from './golden-stub-agent'
import {
  ensureTerminalVisible,
  waitForActiveWorktree,
  waitForSessionReady
} from '../desktop/renderer-probes/store'
import { waitForRestoredTerminalInputReady } from '../terminal/readiness/restored-terminal-input-readiness'
import { focusActiveTerminalInput, waitForActivePanePtyId } from '../terminal/input/terminal'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'
import { createTerminalTabFromMenu } from '../terminal/layout/terminal-tab-menu'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

// Split the marker so terminal input echo cannot impersonate successful shell execution.
function buildSplitMarkerEcho(prefix: string, suffix: string): { command: string; marker: string } {
  const command =
    process.platform === 'win32'
      ? `Write-Output ('${prefix}' + '${suffix}')`
      : `echo "${prefix}""${suffix}"`
  return { command, marker: `${prefix}${suffix}` }
}

test('opens a clean live shell after an agent exits', async ({ nephdevPage }) => {
  await waitForSessionReady(nephdevPage)
  await waitForActiveWorktree(nephdevPage)
  await ensureTerminalVisible(nephdevPage)
  await configureGoldenStubAgent(nephdevPage)
  await launchGoldenStubAgentFromNewTab(nephdevPage)

  await nephdevPage.keyboard.type('exit')
  await nephdevPage.keyboard.press('Enter')
  await waitForTerminalOutput(nephdevPage, GOLDEN_STUB_EXIT_MARKER, 15_000)

  const tabsBeforeShell = await nephdevPage.locator('[data-testid="sortable-tab"]').count()
  await createTerminalTabFromMenu(nephdevPage)
  await expect(nephdevPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
  const shellPtyId = await waitForActivePanePtyId(nephdevPage)
  // A bound pane can precede transport readiness; wait or marker keystrokes may be dropped.
  expect(await waitForRestoredTerminalInputReady(nephdevPage, shellPtyId)).toBe(true)

  const afterAgent = buildSplitMarkerEcho('after-', 'agent')
  await focusActiveTerminalInput(nephdevPage)
  await nephdevPage.keyboard.type(afterAgent.command)
  await nephdevPage.keyboard.press('Enter')
  await waitForTerminalOutput(nephdevPage, afterAgent.marker, 15_000)

  const afterShiftEnter = buildSplitMarkerEcho('after-shift-', 'enter')
  await nephdevPage.keyboard.press('Shift+Enter')
  await nephdevPage.keyboard.type(afterShiftEnter.command)
  await nephdevPage.keyboard.press('Enter')
  await waitForTerminalOutput(nephdevPage, afterShiftEnter.marker, 15_000)
  await expect(nephdevPage.locator('[data-testid="sortable-tab"]')).toHaveCount(tabsBeforeShell + 1)
})
