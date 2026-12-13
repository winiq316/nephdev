import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearWorkspaceMemory,
  readWorkspaceMemory,
  readWorkspaceMemoryPromptContext,
  saveProjectMemoryNotes,
  saveWorkspaceCheckpoint
} from '../../shared/workspace-memory/workspace-memory-storage'
import { buildAgentSessionContinuationPrompt } from '../../shared/agent-session/conversation-context/agent-session-continuation'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('workspace memory persistence and cross-agent handoff', () => {
  it('persists two-tier project and workspace memory across agents and clears selectively', async () => {
    const storageRoot = await makeTempDir('nephdev-mem-store-')
    const workspaceDir = await makeTempDir('nephdev-mem-ws-')

    await saveProjectMemoryNotes(
      workspaceDir,
      ['Always use pnpm', 'always use pnpm', 'Keep dark charcoal N logo'],
      { storageRoot }
    )
    await saveWorkspaceCheckpoint(
      workspaceDir,
      {
        agent: 'claude',
        goal: 'Ship cross-agent memory',
        summary: 'Implemented storage core',
        decisions: ['Store under userData to avoid dirtying git status'],
        nextSteps: ['Wire CLI commands'],
        blockers: ['Avoid Node fs imports in src/shared'],
        filesChanged: ['src/main/workspace-memory/workspace-memory-storage.ts'],
        nowIso: '2026-12-13T10:00:00.000Z'
      },
      { storageRoot }
    )

    const loaded = await readWorkspaceMemory(workspaceDir, { storageRoot })
    expect(loaded.project.notes).toEqual(['Always use pnpm', 'Keep dark charcoal N logo'])
    expect(loaded.workspace.goal).toBe('Ship cross-agent memory')
    expect(loaded.workspace.handoffLog).toHaveLength(1)
    expect(loaded.workspace.handoffLog[0]?.agent).toBe('claude')

    const promptContext = await readWorkspaceMemoryPromptContext(workspaceDir, { storageRoot })
    expect(promptContext).toContain('## Project Memory')
    expect(promptContext).toContain('Ship cross-agent memory')
    expect(promptContext).toContain('Wire CLI commands')

    const handoffPrompt = buildAgentSessionContinuationPrompt(
      {
        sourceAgent: 'claude',
        capturedText: 'Assistant: Finished storage core.',
        sharedMemoryContext: promptContext
      },
      'focused'
    )
    expect(handoffPrompt).toContain('Shared NephDev workspace memory (cross-agent context):')
    expect(handoffPrompt).toContain('Wire CLI commands')

    const reviewPrompt = buildAgentSessionContinuationPrompt(
      {
        sourceAgent: 'claude',
        capturedText: 'Assistant: Finished storage core.',
        sharedMemoryContext: promptContext,
        handoffIntent: 'review'
      },
      'focused'
    )
    expect(reviewPrompt).toContain('independent code reviewer')
    expect(reviewPrompt).toContain('Shared NephDev workspace memory (cross-agent context):')

    // Clearing workspace memory preserves project-tier notes.
    await clearWorkspaceMemory(workspaceDir, { storageRoot })
    const afterClear = await readWorkspaceMemory(workspaceDir, { storageRoot })
    expect(afterClear.workspace.goal).toBe('')
    expect(afterClear.project.notes).toEqual(['Always use pnpm', 'Keep dark charcoal N logo'])
  })
})
