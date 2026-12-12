import type { ProjectSecretDeclaration } from '../project/project-config-types'

export type SetupRunPolicy = 'ask' | 'run-by-default' | 'skip-by-default'
export type SetupAgentStartupPolicy = 'start-immediately' | 'wait-for-setup'
export type HookCommandSourcePolicy = 'shared-only' | 'local-only' | 'run-both'

export type NephdevProjectCommand = {
  name: string
  command: string
  description?: string
  port?: number
  icon?: string
}

export type NephdevHooks = {
  scripts: {
    setup?: string // Runs after worktree is created
    initialize?: string // Runs on fresh checkout / cloud snapshot build
    refresh?: string // Runs when a cached checkout moves to a newer commit
    archive?: string // Runs before worktree is archived
  }
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
  issueCommand?: string // Shared default command for linked GitHub issues
  defaultTabs?: NephdevDefaultTabTemplate[] // Terminal tabs to create once for a new worktree
  commands?: NephdevProjectCommand[] // Named on-demand project commands (test, lint, dev, etc.)
  secrets?: ProjectSecretDeclaration[] // Portable secret names only (never values or vault refs)
  environmentRecipes?: NephdevVmRecipe[] // Project-scoped per-workspace environment recipes
  environmentRecipeDiagnostics?: NephdevVmRecipeDiagnostic[] // Non-fatal validation issues from environmentRecipes
  worktree?: NephdevWorktreeDefaults // Project-scoped defaults applied when a worktree is created
}

export type NephdevWorktreeDefaults = {
  // Share large rebuildable directories such as node_modules across worktrees instead of copying installs.
  sharedDirectories?: string[]
  // Copy untracked files matching these relative paths/patterns (e.g. .env.local) into new worktrees.
  include?: string[]
}

export type NephdevDefaultTabTemplate = {
  title?: string
  color?: string
  command?: string
}

export type EphemeralVmCheckoutMode = 'nephdev-worktree' | 'provisioned-root'

export type NephdevVmRecipe = {
  id: string
  name: string
  create: string
  checkoutMode?: EphemeralVmCheckoutMode
  description?: string
  suspend?: string
  resume?: string
  destroy?: string
  destroyDisabled?: boolean
  // Per-mode wall-clock limits; nephdev.yaml accepts one number for every mode or a per-mode map.
  timeoutSeconds?: NephdevVmRecipeTimeoutSeconds
  // Opt-in allowlist of NephDev's environment variables the scripts receive (plus a safe base set).
  // Omitted means scripts inherit the full environment.
  passEnv?: string[]
}

export type NephdevVmRecipeLifecycleMode = 'create' | 'suspend' | 'resume' | 'destroy'

export type NephdevVmRecipeTimeoutSeconds = Partial<Record<NephdevVmRecipeLifecycleMode, number>>

export type NephdevVmRecipeDiagnostic = {
  index: number
  field?: string
  message: string
}

export type RepoHookSettings = {
  // Retain the old hook-UI mode so persisted state reads without migration.
  mode: 'auto' | 'override'
  setupRunPolicy?: SetupRunPolicy
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
  commandSourcePolicy?: HookCommandSourcePolicy
  scripts: {
    setup: string
    archive: string
  }
}

export type PersistedTrustedNephdevHookEntry = {
  contentHash: string
  approvedAt: number
  /** Earlier approvals, newest first, so switching between branches' scripts doesn't re-prompt. */
  previousContentHashes?: string[]
}

export type PersistedTrustedNephdevHookRepo = {
  all?: {
    approvedAt: number
  }
  setup?: PersistedTrustedNephdevHookEntry
  initialize?: PersistedTrustedNephdevHookEntry
  refresh?: PersistedTrustedNephdevHookEntry
  commands?: PersistedTrustedNephdevHookEntry
  archive?: PersistedTrustedNephdevHookEntry
  issueCommand?: PersistedTrustedNephdevHookEntry
  vmRecipe?: PersistedTrustedNephdevHookEntry
}

export type PersistedTrustedNephdevHooks = Record<string, PersistedTrustedNephdevHookRepo>
