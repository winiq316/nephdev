import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type {
  WslHostAddStage,
  WslHostDeferredUpdate,
  WslHostPastLiveTerminals
} from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { NephdevdHostTransport } from '../../managed-server/install/nephdevd-host-transport'
import type { InstallLockWait } from '../../managed-server/install/remote-install-lock'
import type { NephdevdUpdateIntent } from '../../managed-server/lifecycle/nephdevd-managed-update-decision'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import type { WslNephdevdHostTarget } from './wsl-nephdevd-host-target'
import type { readWslNephdevdIncumbent } from './wsl-nephdevd-incumbent'

export type WslNephdevdLaunch =
  | {
      outcome: 'ready'
      distro: string
      /** The Lxss registration GUID for the deployment record's `distroId`; null if unreadable. */
      distroId: string | null
      /** The Linux account nephdevd runs as, which the host's record pins; null if unreadable. */
      linuxUser: string | null
      /** The distro's default account when it isn't `linuxUser`, for the host's "runs as" note. */
      defaultLinuxUser: string | null
      /** The loopback port nephdevd bound inside the distro (another one when the preferred was taken). */
      port: number
      fullVersion: string
      pid: number | null
      readiness: ServeReadiness
      holder: 'adopted' | 'spawned' | 'unverifiable'
      /** The pinned account's readable key differed from the paired one before launch. */
      pairedKeyChanged?: true
      /** An nephdevd the record did not name (e.g. left by a failed Remove), now recorded. */
      adoptedInstance?: { version: string; pid: number }
      /** Set when `fullVersion` is the incumbent because the update must wait. */
      deferredUpdate?: WslHostDeferredUpdate
    }
  | ({ outcome: 'deferred'; distro: string } & WslHostDeferredUpdate)

export type WslNephdevdDeployOptions = {
  /** The WSL environment's id; keys host-scoped state (wake dedupe). Defaults per distro. */
  environmentId?: string
  label?: string
  /** Defaults to a connect. */
  intent?: NephdevdUpdateIntent
  /** With intent `update`: pass live terminals (or a confirmed uncounted census), only over this build. */
  pastLiveTerminals?: WslHostPastLiveTerminals
  signal?: AbortSignal
  /** Defaults to one created over `userData`; the app should pass its shared instance. */
  holder?: WslDistroHolder
  createTransport?: (target: WslNephdevdHostTarget) => NephdevdHostTransport & { dispose?(): void }
  readRegistryId?: (distro: string) => Promise<string | null>
  readIncumbent?: typeof readWslNephdevdIncumbent
  /** This desktop's enrolled pairing, which the incumbent's terminal count authenticates with. */
  pairedOffer?: PairingOffer | null
  /** The nephdevd template to deploy from; defaults to the packaged one (the C10 lane swaps it). */
  templateDir?: string
  /** Refuse (quietly) rather than install a server the distro lacks: the launch connect. */
  requireInstalled?: boolean
  /** A no-boot connect's running check (E9), re-read before any further wake. */
  requireRunning?: () => Promise<boolean>
  onInstallLockWait?: (wait: InstallLockWait | null) => void
  /** Each step of the launch as it starts, for an Add's progress. */
  onStage?: (stage: WslHostAddStage) => void
}

/** What a bridge connect passes straight through to its deploy. */
export type WslNephdevdConnectDeployOptions = Pick<
  WslNephdevdDeployOptions,
  'pastLiveTerminals' | 'requireInstalled'
>
