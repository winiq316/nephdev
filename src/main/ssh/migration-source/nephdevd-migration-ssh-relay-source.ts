import { NEPHDEVD_MIGRATION_SSH_RELAY_SOURCE_KIND } from '../../../shared/nephdevd-migration/nephdevd-migration-source-kind'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { collectNephdevdMigrationSourceCatalog } from '../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-source-catalog'
import type { Store } from '../../persistence/loading-store/store'
import { createNephdevdMigrationManifest } from '../../persistence/migrating-nephdevd-catalog/source/catalog/nephdevd-migration-manifest-export'
import { IDENTITY_NEPHDEVD_MIGRATION_PATH_REWRITER } from '../../persistence/migrating-nephdevd-catalog/path-rewrite/nephdevd-migration-path-rewrite'
import type {
  NephdevdMigrationSource,
  NephdevdMigrationSourceCutoverPort
} from '../../managed-server/migration/cutover/nephdevd-migration-source'
import { assertNephdevdMigrationSourceUnchanged } from './nephdevd-migration-source-assertions'
import {
  fenceNephdevdMigrationSource,
  releaseNephdevdMigrationFence,
  resolveNephdevdMigrationFence
} from './nephdevd-migration-source-fence'
import {
  assessNephdevdMigrationTerminals,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from './nephdevd-migration-terminal-gate'
import type { SshTargetNephdevdClaims } from '../targets/ssh-target-nephdevd-claims'
import type { NephdevdMigrationPreflightStore } from '../targets/ssh-target-nephdevd-preflight'
import type { NephdevdMigrationPaneLeasePredicate } from './nephdevd-migration-bridged-panes'

type SshRelayCutoverDeps = {
  userDataPath: string
  store: NephdevdMigrationPreflightStore
  claims: SshTargetNephdevdClaims
  /** Rebuild copied stores for every check so later edits remain visible. */
  freshSource?: () => NephdevdMigrationPreflightStore
  signal?: AbortSignal
}

export function sshRelayMigrationCutoverPort(
  deps: SshRelayCutoverDeps
): NephdevdMigrationSourceCutoverPort {
  return {
    verifyFence: (cutover) =>
      assertNephdevdMigrationSourceUnchanged(
        { userDataPath: deps.userDataPath, store: deps.freshSource?.() ?? deps.store },
        cutover
      ),
    releaseFence: (cutover) => releaseNephdevdMigrationFence(deps, cutover)
  }
}

export function createSshRelayMigrationSource(
  deps: SshRelayCutoverDeps & {
    store: NephdevdMigrationPreflightStore &
      Pick<Store, 'getSshRemotePtyLeases' | 'markSshRemotePtyLease'>
    target: SshTarget
    /** Every relay endpoint on the host's account; without it exit can never be proven. */
    censusHost?: CensusHostRelayTerminals | null
    isBridgedPaneLease?: NephdevdMigrationPaneLeasePredicate
  }
): NephdevdMigrationSource {
  const { userDataPath, store, target } = deps
  return {
    ...sshRelayMigrationCutoverPort(deps),
    kind: NEPHDEVD_MIGRATION_SSH_RELAY_SOURCE_KIND,
    journalKey: target.id,
    collectCatalog: () => collectNephdevdMigrationSourceCatalog(store, target),
    exportManifest: (options = {}) =>
      createNephdevdMigrationManifest(store, target, {
        ...options,
        rewrite: IDENTITY_NEPHDEVD_MIGRATION_PATH_REWRITER
      }),
    assessTerminals: () => assessNephdevdMigrationTerminals(store, target.id, deps.censusHost),
    retireProvenExitedTerminals: (proof) => retireProvenExitedLeases(store, target.id, proof),
    resolveFence: () => resolveNephdevdMigrationFence(userDataPath, target),
    acquireFence: (args) =>
      fenceNephdevdMigrationSource({
        userDataPath,
        store,
        claims: deps.claims,
        targetId: target.id,
        isBridgedPaneLease: deps.isBridgedPaneLease,
        ...args
      })
  }
}
