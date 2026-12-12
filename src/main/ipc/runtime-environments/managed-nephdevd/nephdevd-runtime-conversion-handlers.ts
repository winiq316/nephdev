import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  NephdevdManagedConversionResult,
  NephdevdManagedPendingMigrationRow
} from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { listPendingManagedNephdevdMigrations } from '../../../managed-server/lifecycle/nephdevd-managed-migration-status'
import { convertSshTargetToManagedNephdevd } from '../../../managed-server/lifecycle/nephdevd-runtime-conversion'
import { conversionCollaborators } from '../../../managed-server/lifecycle/nephdevd-runtime-conversion-wiring'
import { requiredString } from './nephdevd-runtime-lifecycle-handlers'

export function registerNephdevdRuntimeConversionHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:convertSshHostToManagedNephdevd',
    (
      _event,
      args: { sshTargetId: string; name: string }
    ): Promise<NephdevdManagedConversionResult> => {
      return convertSshTargetToManagedNephdevd(getUserDataPath(), {
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        name: requiredString(args?.name, 'Server name'),
        ...conversionCollaborators()
      })
    }
  )
  ipc.handle(
    'runtimeEnvironments:listPendingNephdevdMigrations',
    (): NephdevdManagedPendingMigrationRow[] => listPendingManagedNephdevdMigrations(getUserDataPath())
  )
}
