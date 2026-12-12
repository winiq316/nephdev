import { NephdevdBindAddressError } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-bind-address'
import { NephdevdBundledRuntimeError } from '../runtime-launch/nephdevd-bundled-runtime'
import { NephdevdInstanceLockError } from '../instance-lock/nephdevd-data-root-privacy'
import { ProfileStateAccessError } from '../../persistence/profile-state/access/profile-state-access-error'
import { NEPHDEVD_EXIT_CONFIGURATION } from './nephdevd-configuration-exit'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../../shared/app-lifecycle/launch/single-instance-exit-code'
import { NEPHDEVD_EXIT_TERMINALS_NOT_DURABLE } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { NephdevdTerminalsNotDurableError } from './nephdevd-serve-supervision'

export const NEPHDEVD_EXIT_FAILED = 1

export function resolveNephdevdExitCode(error: unknown): number {
  // Supervisors wait for an existing holder instead of abandoning the host.
  if (
    error instanceof NephdevdInstanceLockError &&
    error.code === 'nephdevd_instance_lock_holder_unverifiable'
  ) {
    return SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
  }
  if (error instanceof NephdevdTerminalsNotDurableError) {
    return NEPHDEVD_EXIT_TERMINALS_NOT_DURABLE
  }
  return error instanceof NephdevdInstanceLockError ||
    error instanceof NephdevdBindAddressError ||
    error instanceof NephdevdBundledRuntimeError ||
    error instanceof ProfileStateAccessError
    ? NEPHDEVD_EXIT_CONFIGURATION
    : NEPHDEVD_EXIT_FAILED
}
