import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  appendProjectMemoryNotes,
  createEmptyProjectSharedMemory,
  createEmptyWorkspaceTaskMemory,
  formatWorkspaceMemoryForPrompt,
  mergeWorkspaceCheckpoint,
  parseProjectSharedMemory,
  parseWorkspaceTaskMemory,
  type CombinedWorkspaceMemory,
  type ProjectSharedMemory,
  type WorkspaceCheckpointPatch,
  type WorkspaceTaskMemory
} from '../../shared/workspace-memory/workspace-memory-model'

const execFileAsync = promisify(execFile)

export type WorkspaceMemoryStorageOptions = {
  storageRoot?: string
}

export function resolveDefaultWorkspaceMemoryRoot(): string {
  const override = process.env.NEPHDEV_MEMORY_DIR?.trim()
  if (override) {
    return path.resolve(override)
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'NephDev', 'workspace-memory')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'NephDev', 'workspace-memory')
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdgConfig, 'NephDev', 'workspace-memory')
}

function hashKey(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

function normalizePathKey(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Shares project-tier memory across git worktrees of the same repo while supporting plain folder workspaces. */
export async function resolveWorkspaceMemoryScope(workspacePath: string): Promise<{
  workspacePath: string
  projectKey: string
  projectHash: string
  workspaceHash: string
}> {
  const normalizedWorkspace = path.resolve(workspacePath)
  let projectKey = normalizePathKey(normalizedWorkspace)
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', normalizedWorkspace, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { timeout: 2000 }
    )
    const commonDir = stdout.trim()
    if (commonDir) {
      projectKey = normalizePathKey(commonDir)
    }
  } catch {
    // Non-git folder workspaces cleanly use their own normalized path as projectKey.
  }

  return {
    workspacePath: normalizedWorkspace,
    projectKey,
    projectHash: hashKey(projectKey),
    workspaceHash: hashKey(normalizePathKey(normalizedWorkspace))
  }
}

async function detectGitChangedFiles(workspacePath: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', workspacePath, 'status', '--short'], {
      timeout: 2000
    })
    return stdout
      .split(/\r?\n/)
      .map((line) => line.slice(3).trim())
      .filter(Boolean)
      .slice(0, 20)
  } catch {
    return []
  }
}

async function readJsonFileSafe(filePath: string): Promise<unknown> {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    return parsed
  } catch {
    return null
  }
}

async function writeJsonFileAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await mkdir(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tmpPath, filePath)
}

function resolveMemoryFilePaths(
  storageRoot: string,
  projectHash: string,
  workspaceHash: string
): { projectFile: string; workspaceFile: string } {
  const projectDir = path.join(storageRoot, projectHash)
  return {
    projectFile: path.join(projectDir, 'project.json'),
    workspaceFile: path.join(projectDir, 'workspaces', `${workspaceHash}.json`)
  }
}

export async function readWorkspaceMemory(
  workspacePath: string,
  options?: WorkspaceMemoryStorageOptions
): Promise<CombinedWorkspaceMemory> {
  const root = options?.storageRoot ?? resolveDefaultWorkspaceMemoryRoot()
  const scope = await resolveWorkspaceMemoryScope(workspacePath)
  const { projectFile, workspaceFile } = resolveMemoryFilePaths(
    root,
    scope.projectHash,
    scope.workspaceHash
  )
  const [rawProject, rawWorkspace] = await Promise.all([
    readJsonFileSafe(projectFile),
    readJsonFileSafe(workspaceFile)
  ])
  return {
    project: parseProjectSharedMemory(rawProject, scope.projectKey),
    workspace: parseWorkspaceTaskMemory(rawWorkspace, scope.workspacePath)
  }
}

export async function readWorkspaceMemoryPromptContext(
  workspacePath: string,
  options?: WorkspaceMemoryStorageOptions & { maxChars?: number }
): Promise<string | null> {
  const memory = await readWorkspaceMemory(workspacePath, options)
  return formatWorkspaceMemoryForPrompt(memory, options?.maxChars)
}

export async function saveWorkspaceCheckpoint(
  workspacePath: string,
  patch: WorkspaceCheckpointPatch,
  options?: WorkspaceMemoryStorageOptions
): Promise<WorkspaceTaskMemory> {
  const root = options?.storageRoot ?? resolveDefaultWorkspaceMemoryRoot()
  const scope = await resolveWorkspaceMemoryScope(workspacePath)
  const { workspaceFile } = resolveMemoryFilePaths(root, scope.projectHash, scope.workspaceHash)
  const existing = parseWorkspaceTaskMemory(
    await readJsonFileSafe(workspaceFile),
    scope.workspacePath
  )
  const filesChanged =
    patch.filesChanged && patch.filesChanged.length > 0
      ? patch.filesChanged
      : await detectGitChangedFiles(scope.workspacePath)
  const updated = mergeWorkspaceCheckpoint(existing, {
    ...patch,
    filesChanged
  })
  await writeJsonFileAtomic(workspaceFile, updated)
  return updated
}

export async function saveProjectMemoryNotes(
  workspacePath: string,
  notes: readonly string[],
  options?: WorkspaceMemoryStorageOptions
): Promise<ProjectSharedMemory> {
  const root = options?.storageRoot ?? resolveDefaultWorkspaceMemoryRoot()
  const scope = await resolveWorkspaceMemoryScope(workspacePath)
  const { projectFile } = resolveMemoryFilePaths(root, scope.projectHash, scope.workspaceHash)
  const existing = parseProjectSharedMemory(await readJsonFileSafe(projectFile), scope.projectKey)
  const updated = appendProjectMemoryNotes(existing, notes)
  await writeJsonFileAtomic(projectFile, updated)
  return updated
}

export async function clearWorkspaceMemory(
  workspacePath: string,
  options?: WorkspaceMemoryStorageOptions & { includeProject?: boolean }
): Promise<CombinedWorkspaceMemory> {
  const root = options?.storageRoot ?? resolveDefaultWorkspaceMemoryRoot()
  const scope = await resolveWorkspaceMemoryScope(workspacePath)
  const { projectFile, workspaceFile } = resolveMemoryFilePaths(
    root,
    scope.projectHash,
    scope.workspaceHash
  )
  await rm(workspaceFile, { force: true })
  if (options?.includeProject) {
    await rm(projectFile, { force: true })
  }
  const project = options?.includeProject
    ? createEmptyProjectSharedMemory(scope.projectKey)
    : parseProjectSharedMemory(await readJsonFileSafe(projectFile), scope.projectKey)
  return {
    project,
    workspace: createEmptyWorkspaceTaskMemory(scope.workspacePath)
  }
}
