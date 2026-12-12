import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WslNephdevdHostTarget } from '../../wsl/nephdevd/wsl-nephdevd-host-target'
import type { RemoteInstallTransport } from './remote-install-transport'
import type { NephdevdLaunchDetach } from './nephdevd-remote-launch'

/** Host target for in-place local Linux nephdevd management without SSH or WSL. */
export type LocalNephdevdHostTarget = {
  readonly kind: 'local'
  readonly id: string
  readonly label: string
}

/** Only id/label have the same meaning across host kinds. */
export type NephdevdHostTarget = SshTarget | WslNephdevdHostTarget | LocalNephdevdHostTarget

export function isWslNephdevdHostTarget(target: NephdevdHostTarget): target is WslNephdevdHostTarget {
  return 'kind' in target && target.kind === 'wsl'
}

export function isLocalNephdevdHostTarget(target: NephdevdHostTarget): target is LocalNephdevdHostTarget {
  return 'kind' in target && target.kind === 'local'
}

export type NephdevdHostTransport = RemoteInstallTransport & {
  readonly cleanupTransport?: NephdevdHostTransport
  getTarget(): NephdevdHostTarget
  /** Absent on SSH, which detaches with nohup. */
  readonly nephdevdLaunchDetach?: NephdevdLaunchDetach
  /** Pass client-only host facts at launch; SSH adds none. */
  readonly nephdevdLaunchEnv?: (
    launch: NephdevdLaunchEnvRequest
  ) => Promise<readonly NephdevdLaunchEnvEntry[]>
  /** The same host with `signal` also cancelling every command; its cleanup transport stays uncancelled. */
  readonly withOperationSignal?: (signal: AbortSignal) => NephdevdHostTransport
  /** POSIX transport whose every host command first runs the fence statement. */
  readonly withCommandFence?: (fence: string) => NephdevdHostTransport
}

/** The slot being launched; entries only its own build understands must check the version. */
export type NephdevdLaunchEnvRequest = { readonly fullVersion: string }

/** `keep-existing` applies the value only when the launching shell has none, so a user's own setting wins. */
export type NephdevdLaunchEnvEntry = readonly [name: string, value: string, mode?: 'keep-existing']
