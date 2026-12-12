import type { Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { readNodeFileWithinLimit } from '../../shared/file-content/node-bounded-file-reader'
import { resolveHookCommandSourcePolicy } from '../../shared/workspace-setup/hooks/hook-command-source-policy'
import type { WorkspaceHookOwner } from '../../shared/workspace-setup/hooks/workspace-hook-owner'
import { parseNephdevYaml } from '../../shared/workspace-setup/nephdev-yaml'
import { MAX_NEPHDEV_YAML_BYTES } from '../../shared/workspace-setup/nephdev-yaml-file-limit'
import type { NephdevHooks } from '../../shared/workspace-setup/nephdev-yaml-hook-types'
import { getEffectiveHooksFromConfig } from './effective-hook-config'
import { nephdevYamlPath } from './hooks'

const MAX_CACHED_NEPHDEV_YAML_ENTRIES = 128

const cachedNephdevYamlHooks = new Map<string, { fingerprint: string; hooks: NephdevHooks | null }>()
const inFlightNephdevYamlLoads = new Map<string, Promise<NephdevHooks | null>>()

const statFingerprint = (s: Stats): string => `${s.mtimeMs}:${s.ctimeMs}:${s.size}:${s.ino}`

function rememberNephdevYamlHooks(path: string, fingerprint: string, hooks: NephdevHooks | null): void {
  cachedNephdevYamlHooks.delete(path)
  cachedNephdevYamlHooks.set(path, { fingerprint, hooks })
  if (cachedNephdevYamlHooks.size > MAX_CACHED_NEPHDEV_YAML_ENTRIES) {
    const oldest = cachedNephdevYamlHooks.keys().next().value
    if (oldest !== undefined) {
      cachedNephdevYamlHooks.delete(oldest)
    }
  }
}

export async function loadHooksAsync(repoPath: string): Promise<NephdevHooks | null> {
  const yamlPath = nephdevYamlPath(repoPath)
  let fileStats: Stats
  try {
    fileStats = await stat(yamlPath)
  } catch {
    cachedNephdevYamlHooks.delete(yamlPath)
    return null
  }
  if (!fileStats.isFile() || fileStats.size > MAX_NEPHDEV_YAML_BYTES) {
    cachedNephdevYamlHooks.delete(yamlPath)
    return null
  }
  const fingerprint = statFingerprint(fileStats)
  const cached = cachedNephdevYamlHooks.get(yamlPath)
  if (cached?.fingerprint === fingerprint) {
    rememberNephdevYamlHooks(yamlPath, cached.fingerprint, cached.hooks)
    return cached.hooks
  }
  // Key pending loads by path + stat fingerprint so edits during an in-flight read never serve stale hooks.
  const loadKey = `${yamlPath}\0${fingerprint}`
  const pending = inFlightNephdevYamlLoads.get(loadKey)
  if (pending) {
    return pending
  }
  const load = readNodeFileWithinLimit(yamlPath, MAX_NEPHDEV_YAML_BYTES, { regularFileOnly: true })
    .then(({ buffer, stats: readStats }) => {
      const hooks = parseNephdevYaml(buffer.toString('utf-8'))
      rememberNephdevYamlHooks(yamlPath, statFingerprint(readStats), hooks)
      return hooks
    })
    .catch(() => {
      cachedNephdevYamlHooks.delete(yamlPath)
      return null
    })
    .finally(() => {
      if (inFlightNephdevYamlLoads.get(loadKey) === load) {
        inFlightNephdevYamlLoads.delete(loadKey)
      }
    })
  inFlightNephdevYamlLoads.set(loadKey, load)
  return load
}

export async function hasEffectiveArchiveScriptAsync(
  repo: WorkspaceHookOwner,
  worktreePath?: string,
  options: { canReadFilesystem?: () => Promise<boolean> } = {}
): Promise<boolean> {
  const localArchive = repo.hookSettings?.scripts.archive?.trim()
  const policy = resolveHookCommandSourcePolicy(repo.hookSettings?.commandSourcePolicy, {
    hasLocalScript: Boolean(localArchive)
  })
  if (policy === 'local-only') {
    return Boolean(localArchive)
  }
  if (policy === 'run-both' && localArchive) {
    return true
  }
  if (options.canReadFilesystem && !(await options.canReadFilesystem())) {
    return false
  }
  const yamlHooks = await loadHooksAsync(worktreePath ?? repo.path)
  return Boolean(getEffectiveHooksFromConfig(repo, yamlHooks)?.scripts.archive)
}
