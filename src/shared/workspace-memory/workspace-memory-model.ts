export type WorkspaceMemoryHandoffEntry = {
  timestamp: string
  agent: string
  summary: string
  filesChanged?: string[]
  nextStep?: string
}

export type WorkspaceTaskMemory = {
  version: 1
  workspacePath: string
  updatedAt: string
  goal: string
  decisions: string[]
  completed: string[]
  nextSteps: string[]
  blockers: string[]
  handoffLog: WorkspaceMemoryHandoffEntry[]
}

export type ProjectSharedMemory = {
  version: 1
  projectKey: string
  updatedAt: string
  notes: string[]
}

export type CombinedWorkspaceMemory = {
  project: ProjectSharedMemory
  workspace: WorkspaceTaskMemory
}

export type WorkspaceCheckpointPatch = {
  agent?: string
  goal?: string
  summary?: string
  decisions?: readonly string[]
  completed?: readonly string[]
  nextSteps?: readonly string[]
  blockers?: readonly string[]
  filesChanged?: readonly string[]
  nowIso?: string
}

const MAX_LIST_ITEMS = 30
const MAX_PROJECT_NOTES = 50
const MAX_HANDOFF_ENTRIES = 10
const DEFAULT_PROMPT_CHAR_LIMIT = 4000

export function createEmptyWorkspaceTaskMemory(workspacePath: string): WorkspaceTaskMemory {
  return {
    version: 1,
    workspacePath,
    updatedAt: '',
    goal: '',
    decisions: [],
    completed: [],
    nextSteps: [],
    blockers: [],
    handoffLog: []
  }
}

export function createEmptyProjectSharedMemory(projectKey: string): ProjectSharedMemory {
  return {
    version: 1,
    projectKey,
    updatedAt: '',
    notes: []
  }
}

function mergeUniqueStrings(
  existing: readonly string[],
  incoming: readonly string[] | undefined,
  maxItems: number
): string[] {
  if (!incoming || incoming.length === 0) {
    return [...existing]
  }
  const seen = new Set(existing.map((item) => item.trim().toLowerCase()))
  const merged = [...existing]
  for (const raw of incoming) {
    const trimmed = raw.trim()
    if (!trimmed) {
      continue
    }
    const key = trimmed.toLowerCase()
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    merged.push(trimmed)
  }
  return merged.slice(-maxItems)
}

export function mergeWorkspaceCheckpoint(
  current: WorkspaceTaskMemory,
  patch: WorkspaceCheckpointPatch
): WorkspaceTaskMemory {
  const timestamp = patch.nowIso ?? new Date().toISOString()
  const goal = patch.goal?.trim() ? patch.goal.trim() : current.goal
  const decisions = mergeUniqueStrings(current.decisions, patch.decisions, MAX_LIST_ITEMS)
  const completed = mergeUniqueStrings(current.completed, patch.completed, MAX_LIST_ITEMS)
  const nextSteps =
    patch.nextSteps && patch.nextSteps.length > 0
      ? mergeUniqueStrings([], patch.nextSteps, MAX_LIST_ITEMS)
      : [...current.nextSteps]
  const blockers = mergeUniqueStrings(current.blockers, patch.blockers, MAX_LIST_ITEMS)

  const summary = patch.summary?.trim() ?? ''
  const filesChanged = patch.filesChanged
    ?.map((file) => file.trim())
    .filter(Boolean)
    .slice(0, 20)
  const handoffLog = [...current.handoffLog]
  if (summary) {
    const entry: WorkspaceMemoryHandoffEntry = {
      timestamp,
      agent: patch.agent?.trim() || 'agent',
      summary,
      ...(filesChanged && filesChanged.length > 0 ? { filesChanged } : {}),
      ...(nextSteps[0] ? { nextStep: nextSteps[0] } : {})
    }
    handoffLog.push(entry)
  }

  return {
    version: 1,
    workspacePath: current.workspacePath,
    updatedAt: timestamp,
    goal,
    decisions,
    completed,
    nextSteps,
    blockers,
    handoffLog: handoffLog.slice(-MAX_HANDOFF_ENTRIES)
  }
}

export function appendProjectMemoryNotes(
  current: ProjectSharedMemory,
  notes: readonly string[],
  nowIso?: string
): ProjectSharedMemory {
  return {
    version: 1,
    projectKey: current.projectKey,
    updatedAt: nowIso ?? new Date().toISOString(),
    notes: mergeUniqueStrings(current.notes, notes, MAX_PROJECT_NOTES)
  }
}

export function hasAnyWorkspaceMemory(memory: CombinedWorkspaceMemory): boolean {
  const { project, workspace } = memory
  return (
    project.notes.length > 0 ||
    workspace.goal.length > 0 ||
    workspace.decisions.length > 0 ||
    workspace.completed.length > 0 ||
    workspace.nextSteps.length > 0 ||
    workspace.blockers.length > 0 ||
    workspace.handoffLog.length > 0
  )
}

export function formatWorkspaceMemoryMarkdown(memory: CombinedWorkspaceMemory): string {
  const { project, workspace } = memory
  const sections: string[] = []

  if (project.notes.length > 0) {
    sections.push(
      ['## Project Memory (shared across worktrees)', ...project.notes.map((n) => `- ${n}`)].join(
        '\n'
      )
    )
  }

  if (workspace.goal) {
    sections.push(`## Current Goal\n${workspace.goal}`)
  }

  if (workspace.nextSteps.length > 0) {
    sections.push(['## Next Steps', ...workspace.nextSteps.map((s) => `- ${s}`)].join('\n'))
  }

  if (workspace.decisions.length > 0) {
    sections.push(['## Decisions Made', ...workspace.decisions.map((d) => `- ${d}`)].join('\n'))
  }

  if (workspace.completed.length > 0) {
    sections.push(['## Completed', ...workspace.completed.map((c) => `- ${c}`)].join('\n'))
  }

  if (workspace.blockers.length > 0) {
    sections.push(
      ['## Blockers / Avoid Repeating', ...workspace.blockers.map((b) => `- ${b}`)].join('\n')
    )
  }

  if (workspace.handoffLog.length > 0) {
    const recent = workspace.handoffLog.slice(-5).map((entry) => {
      const files =
        entry.filesChanged && entry.filesChanged.length > 0
          ? ` (files: ${entry.filesChanged.slice(0, 6).join(', ')})`
          : ''
      return `- [${entry.timestamp}] (${entry.agent}) ${entry.summary}${files}`
    })
    sections.push(['## Recent Agent Handoffs', ...recent].join('\n'))
  }

  return sections.join('\n\n')
}

export function formatWorkspaceMemoryForPrompt(
  memory: CombinedWorkspaceMemory,
  maxChars = DEFAULT_PROMPT_CHAR_LIMIT
): string | null {
  if (!hasAnyWorkspaceMemory(memory)) {
    return null
  }
  const rendered = formatWorkspaceMemoryMarkdown(memory).trim()
  if (!rendered) {
    return null
  }
  if (rendered.length <= maxChars) {
    return rendered
  }
  return `${rendered.slice(0, Math.max(0, maxChars - 18)).trimEnd()}\n…(memory trimmed)`
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseWorkspaceTaskMemory(
  raw: unknown,
  fallbackWorkspacePath: string
): WorkspaceTaskMemory {
  if (!isRecord(raw)) {
    return createEmptyWorkspaceTaskMemory(fallbackWorkspacePath)
  }
  const handoffLog: WorkspaceMemoryHandoffEntry[] = Array.isArray(raw.handoffLog)
    ? raw.handoffLog
        .filter(isRecord)
        .map((item) => {
          const filesChanged = asStringArray(item.filesChanged)
          return {
            timestamp: typeof item.timestamp === 'string' ? item.timestamp : '',
            agent: typeof item.agent === 'string' ? item.agent : 'agent',
            summary: typeof item.summary === 'string' ? item.summary : '',
            ...(filesChanged.length > 0 ? { filesChanged } : {}),
            ...(typeof item.nextStep === 'string' && item.nextStep.trim()
              ? { nextStep: item.nextStep.trim() }
              : {})
          }
        })
        .filter((entry) => entry.summary.trim().length > 0)
        .slice(-MAX_HANDOFF_ENTRIES)
    : []

  return {
    version: 1,
    workspacePath:
      typeof raw.workspacePath === 'string' && raw.workspacePath.trim()
        ? raw.workspacePath
        : fallbackWorkspacePath,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    goal: typeof raw.goal === 'string' ? raw.goal : '',
    decisions: asStringArray(raw.decisions).slice(-MAX_LIST_ITEMS),
    completed: asStringArray(raw.completed).slice(-MAX_LIST_ITEMS),
    nextSteps: asStringArray(raw.nextSteps).slice(-MAX_LIST_ITEMS),
    blockers: asStringArray(raw.blockers).slice(-MAX_LIST_ITEMS),
    handoffLog
  }
}

export function parseProjectSharedMemory(
  raw: unknown,
  fallbackProjectKey: string
): ProjectSharedMemory {
  if (!isRecord(raw)) {
    return createEmptyProjectSharedMemory(fallbackProjectKey)
  }
  return {
    version: 1,
    projectKey:
      typeof raw.projectKey === 'string' && raw.projectKey.trim()
        ? raw.projectKey
        : fallbackProjectKey,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    notes: asStringArray(raw.notes).slice(-MAX_PROJECT_NOTES)
  }
}
