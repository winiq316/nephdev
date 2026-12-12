import type {
  NephdevHooks,
  RepoHookSettings,
  SetupRunPolicy
} from '../../workspace-setup/nephdev-yaml-hook-types'
import type { SetupConfig } from '../../workspace-setup/hooks/nephdev-hook-setup-config'
export type GroupHookCheckResult = {
  status?: 'ok' | 'error'
  hasHooks: boolean
  hooks: NephdevHooks | null
  mayNeedUpdate: boolean
  unavailable?: 'wsl-distro-stopped' | 'wsl-distro-unverifiable'
  hookSettings?: RepoHookSettings
  setupRunPolicy: SetupRunPolicy
  setupConfig: SetupConfig | null
}
