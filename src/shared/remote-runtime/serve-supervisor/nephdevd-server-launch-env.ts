import { NEPHDEVD_IDLE_TIMEOUT_ENV } from '../nephdevd-lifecycle/nephdevd-idle-exit-env'
import { NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV } from './nephdevd-managed-launch-env'

/** WSL-host launch marker; SSH guests and WSLg retain their original PATH. */
export const NEPHDEVD_WSL_HOST_ENV = 'NEPHDEV_WSL_NEPHDEVD_HOST'

/** Desktop-provided registry ID; guests cannot read it themselves. */
export const NEPHDEVD_WSL_DISTRO_GUID_ENV = 'NEPHDEV_WSL_DISTRO_GUID'

/** The AppImage file `nephdev serve` runs from: nephdevd's slot has no Electron, so its browser helper launches this. */
export const NEPHDEV_SERVE_APPIMAGE_ENV = 'NEPHDEV_SERVE_APPIMAGE'

/**
 * What a client puts in a server's launch env. A user's own `nephdevd` started from one of the
 * server's shells is not that server, so every pane scrubs these.
 */
export const NEPHDEVD_SERVER_LAUNCH_ENV_KEYS = [
  // Not client-managed.
  NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV,
  // Keeps the default idle window.
  NEPHDEVD_IDLE_TIMEOUT_ENV,
  // Not a WSL host: no migration capabilities, no /mnt/c refusal, no account-push wait.
  NEPHDEVD_WSL_HOST_ENV,
  NEPHDEVD_WSL_DISTRO_GUID_ENV,
  // A user's own nephdevd must look up its own installed app.
  NEPHDEV_SERVE_APPIMAGE_ENV
] as const
