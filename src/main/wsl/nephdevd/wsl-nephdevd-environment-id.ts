import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslNephdevdHostTarget } from './wsl-nephdevd-host-target'

const WSL_NEPHDEVD_ENVIRONMENT_ID_PREFIX = 'wsl:'

/** Every registered WSL host's environment id. */
export function defaultWslNephdevdEnvironmentId(distro: string): string {
  return `${WSL_NEPHDEVD_ENVIRONMENT_ID_PREFIX}${wslDistroHolderKey(distro)}`
}

/** Synchronous, for callers that only hold an environment id. */
export function isWslNephdevdEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(WSL_NEPHDEVD_ENVIRONMENT_ID_PREFIX)
}

/** The deploy target for a distro; an explicit environment id or label wins. */
export function wslNephdevdHostTarget(
  distro: string,
  options: { environmentId?: string; label?: string }
): WslNephdevdHostTarget {
  return {
    kind: 'wsl',
    id: options.environmentId ?? defaultWslNephdevdEnvironmentId(distro),
    distro,
    label: options.label ?? distro
  }
}
