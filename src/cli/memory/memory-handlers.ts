import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  clearWorkspaceMemory,
  readWorkspaceMemory,
  saveProjectMemoryNotes,
  saveWorkspaceCheckpoint
} from '../../shared/workspace-memory/workspace-memory-storage'
import {
  formatWorkspaceMemoryForPrompt,
  formatWorkspaceMemoryMarkdown
} from '../../shared/workspace-memory/workspace-memory-model'
import { serveWorkspaceMemoryMcp } from './memory-mcp-server'

function readStringFlag(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name)
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readRepeatedFlag(flags: Map<string, string | boolean>, name: string): string[] {
  const value = flags.get(name)
  if (typeof value !== 'string' || !value.trim()) {
    return []
  }
  return value
    .split(REPEATED_FLAG_SEPARATOR)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function writeJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
}

export const MEMORY_HANDLERS: Record<string, CommandHandler> = {
  'memory read': async (ctx) => {
    const workspacePath = readStringFlag(ctx.flags, 'path') ?? ctx.cwd
    const memory = await readWorkspaceMemory(workspacePath)
    if (ctx.json) {
      writeJson(memory)
      return
    }
    const output = ctx.flags.has('prompt')
      ? (formatWorkspaceMemoryForPrompt(memory) ?? '')
      : formatWorkspaceMemoryMarkdown(memory)
    if (!output) {
      process.stdout.write('No shared NephDev memory recorded for this workspace yet.\n')
      return
    }
    process.stdout.write(`${output}\n`)
  },

  'memory checkpoint': async (ctx) => {
    const workspacePath = readStringFlag(ctx.flags, 'path') ?? ctx.cwd
    const updated = await saveWorkspaceCheckpoint(workspacePath, {
      agent: readStringFlag(ctx.flags, 'agent'),
      goal: readStringFlag(ctx.flags, 'goal'),
      summary: readStringFlag(ctx.flags, 'summary'),
      decisions: readRepeatedFlag(ctx.flags, 'decision'),
      completed: readRepeatedFlag(ctx.flags, 'completed'),
      nextSteps: readRepeatedFlag(ctx.flags, 'next'),
      blockers: readRepeatedFlag(ctx.flags, 'blocker')
    })
    if (ctx.json) {
      writeJson(updated)
      return
    }
    process.stdout.write(`Saved workspace checkpoint (${updated.updatedAt}).\n`)
  },

  'memory project': async (ctx) => {
    const workspacePath = readStringFlag(ctx.flags, 'path') ?? ctx.cwd
    const notes = readRepeatedFlag(ctx.flags, 'note')
    if (notes.length === 0) {
      throw new RuntimeClientError('invalid_argument', 'Provide at least one --note "<text>".')
    }
    const updated = await saveProjectMemoryNotes(workspacePath, notes)
    if (ctx.json) {
      writeJson(updated)
      return
    }
    process.stdout.write(
      `Saved ${notes.length} project memory note(s) (${updated.notes.length} total).\n`
    )
  },

  'memory clear': async (ctx) => {
    const workspacePath = readStringFlag(ctx.flags, 'path') ?? ctx.cwd
    const includeProject = ctx.flags.has('all')
    const cleared = await clearWorkspaceMemory(workspacePath, { includeProject })
    if (ctx.json) {
      writeJson(cleared)
      return
    }
    process.stdout.write(
      includeProject
        ? 'Cleared workspace and project memory.\n'
        : 'Cleared workspace task memory (project memory kept).\n'
    )
  },

  'memory mcp': async (ctx) => {
    const workspacePath = readStringFlag(ctx.flags, 'path') ?? ctx.cwd
    await serveWorkspaceMemoryMcp(workspacePath)
  }
}
