// Proof-rig entry only, never built into a release: the server entry plus the updater wiring that
// production startup does not have yet. P12 moves this registration into the real entry.
import process from 'node:process'
import { NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV } from '../../../../shared/remote-runtime/serve-supervisor/nephdevd-managed-launch-env'
import { NEPHDEV_SERVE_APPIMAGE_ENV } from '../../../../shared/remote-runtime/serve-supervisor/nephdevd-server-launch-env'
import { resolveUserDataPath } from '../../host-runtime/nephdevd-app-paths'
import { setNephdevdBeforeStartHook } from '../../serve-startup/nephdevd-command-startup'
import { configureNephdevdRemoteUpdaterForLaunch } from '../nephdevd-remote-updater-eligibility'

setNephdevdBeforeStartHook((launch) =>
  configureNephdevdRemoteUpdaterForLaunch(
    {
      platform: process.platform,
      arch: process.arch,
      supervisorOwned: launch.supervisorOwned,
      managed: Boolean(process.env[NEPHDEVD_MANAGED_ACTIVATION_ROOT_ENV]),
      appImage: Boolean(process.env[NEPHDEV_SERVE_APPIMAGE_ENV])
    },
    {
      userDataPath: resolveUserDataPath(),
      installRoot: launch.installRoot,
      getShutdownTrigger: launch.getShutdownTrigger
    }
  )
)
// After the registration: the entry starts the server as it loads.
void import('../../main')
