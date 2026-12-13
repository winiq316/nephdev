import { createInterface } from 'node:readline'
import {
  clearWorkspaceMemory,
  readWorkspaceMemory,
  saveProjectMemoryNotes,
  saveWorkspaceCheckpoint
} from '../../shared/workspace-memory/workspace-memory-storage'
import { formatWorkspaceMemoryForPrompt } from '../../shared/workspace-memory/workspace-memory-model'

type JsonRpcRequest = {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: unknown
}

const MCP_PROTOCOL_VERSION = '2024-11-05'

const MEMORY_MCP_TOOLS = [
  {
    name: 'memory_get_workspace_state',
    description:
      'Read NephDev two-tier shared memory (project notes + current workspace checkpoint and recent agent handoffs) so you can continue where another agent stopped.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Optional workspace directory path (defaults to cwd).'
        },
        promptOnly: {
          type: 'boolean',
          description: 'If true, return compact markdown prompt text instead of full JSON.'
        }
      }
    }
  },
  {
    name: 'memory_save_checkpoint',
    description:
      'Save a structured handoff checkpoint for the current workspace so another agent can seamlessly continue your work.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Optional workspace directory path (defaults to cwd).'
        },
        agent: {
          type: 'string',
          description: 'Agent name (e.g. claude, codex, gemini, antigravity).'
        },
        goal: { type: 'string', description: 'Current high-level goal.' },
        summary: { type: 'string', description: 'Concise summary of what was just done.' },
        decisions: { type: 'array', items: { type: 'string' }, description: 'Key decisions made.' },
        completed: {
          type: 'array',
          items: { type: 'string' },
          description: 'Completed milestones.'
        },
        nextSteps: { type: 'array', items: { type: 'string' }, description: 'Exact next steps.' },
        blockers: {
          type: 'array',
          items: { type: 'string' },
          description: 'Open blockers or dead ends to avoid repeating.'
        }
      }
    }
  },
  {
    name: 'memory_save_project_note',
    description:
      'Save persistent project-level memory notes shared across all git worktrees of this repository.',
    inputSchema: {
      type: 'object',
      required: ['notes'],
      properties: {
        path: {
          type: 'string',
          description: 'Optional workspace directory path (defaults to cwd).'
        },
        notes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Project conventions, preferences, or architecture notes.'
        }
      }
    }
  },
  {
    name: 'memory_clear_workspace',
    description:
      'Clear current workspace task memory (keeping project notes unless includeProject is true).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Optional workspace directory path (defaults to cwd).'
        },
        includeProject: { type: 'boolean', description: 'Also clear project-level notes.' }
      }
    }
  }
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readOptionalStringList(
  record: Record<string, unknown>,
  key: string
): string[] | undefined {
  const value = record[key]
  if (!Array.isArray(value)) {
    return undefined
  }
  const items = value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
  return items.length > 0 ? items : undefined
}

function writeResponse(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`)
}

async function handleToolCall(
  toolName: string,
  rawArgs: unknown,
  defaultWorkspacePath: string
): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> {
  const args = isRecord(rawArgs) ? rawArgs : {}
  const workspacePath = readOptionalString(args, 'path') ?? defaultWorkspacePath

  if (toolName === 'memory_get_workspace_state') {
    const memory = await readWorkspaceMemory(workspacePath)
    const promptOnly = args.promptOnly === true
    const text = promptOnly
      ? (formatWorkspaceMemoryForPrompt(memory) ?? 'No shared workspace memory recorded yet.')
      : JSON.stringify(memory, null, 2)
    return { content: [{ type: 'text', text }] }
  }

  if (toolName === 'memory_save_checkpoint') {
    const updated = await saveWorkspaceCheckpoint(workspacePath, {
      agent: readOptionalString(args, 'agent'),
      goal: readOptionalString(args, 'goal'),
      summary: readOptionalString(args, 'summary'),
      decisions: readOptionalStringList(args, 'decisions'),
      completed: readOptionalStringList(args, 'completed'),
      nextSteps: readOptionalStringList(args, 'nextSteps'),
      blockers: readOptionalStringList(args, 'blockers')
    })
    return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] }
  }

  if (toolName === 'memory_save_project_note') {
    const notes = readOptionalStringList(args, 'notes')
    if (!notes) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Provide a non-empty `notes` string array.' }]
      }
    }
    const updated = await saveProjectMemoryNotes(workspacePath, notes)
    return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] }
  }

  if (toolName === 'memory_clear_workspace') {
    const cleared = await clearWorkspaceMemory(workspacePath, {
      includeProject: args.includeProject === true
    })
    return { content: [{ type: 'text', text: JSON.stringify(cleared, null, 2) }] }
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown tool: ${toolName}` }]
  }
}

export async function serveWorkspaceMemoryMcp(defaultWorkspacePath: string): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of rl) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      writeResponse({ id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    if (!isRecord(parsed)) {
      continue
    }
    const req: JsonRpcRequest = parsed
    const id = req.id ?? null
    const method = typeof req.method === 'string' ? req.method : ''

    if (method === 'notifications/initialized') {
      continue
    }
    if (method === 'ping') {
      writeResponse({ id, result: {} })
      continue
    }
    if (method === 'initialize') {
      writeResponse({
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'nephdev-memory', version: '1.0.0' }
        }
      })
      continue
    }
    if (method === 'tools/list') {
      writeResponse({ id, result: { tools: MEMORY_MCP_TOOLS } })
      continue
    }
    if (method === 'tools/call') {
      const params = isRecord(req.params) ? req.params : {}
      const toolName = typeof params.name === 'string' ? params.name : ''
      try {
        const result = await handleToolCall(toolName, params.arguments, defaultWorkspacePath)
        writeResponse({ id, result })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        writeResponse({
          id,
          result: { isError: true, content: [{ type: 'text', text: message }] }
        })
      }
      continue
    }
    if (req.id !== undefined) {
      writeResponse({ id, error: { code: -32601, message: `Method not found: ${method}` } })
    }
  }
}
