/** Managed launches alone enable idle exit and name the activation fence that keeps updates/rollbacks alive.
 * Dependency-free so the nephdevd launcher can read it. */
export const NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV = 'NEPHDEV_NEPHDEVD_MANAGED_ACTIVATION_ROOT'

/** Host login env naming a machine's own managed-server data on a shared home; clones copy /etc/machine-id. */
export const NEPHDEV_MACHINE_NAME_ENV = 'NEPHDEV_MACHINE_NAME'
