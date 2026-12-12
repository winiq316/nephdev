import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { NephdevdManagedRuntimeStatus } from '../../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import { createManagedNephdevdEnvironment } from '../../../managed-server/lifecycle/nephdevd-runtime-deployment'
import { getManagedNephdevdRuntimeStatus } from '../../../managed-server/lifecycle/nephdevd-runtime-status'

export function registerNephdevdRuntimeLifecycleHandlers(
  options: {
    getUserDataPath: () => string
  },
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:deployNephdevd',
    async (_event, args: { name: string; sshTargetId: string; force?: boolean }) =>
      createManagedNephdevdEnvironment(options.getUserDataPath(), {
        name: requiredString(args?.name, 'Server name'),
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        force: args?.force === true
      })
  )
  ipc.handle(
    'runtimeEnvironments:getNephdevdStatus',
    (_event, args: { selector: string }): Promise<NephdevdManagedRuntimeStatus> =>
      getManagedNephdevdRuntimeStatus(
        options.getUserDataPath(),
        requiredString(args?.selector, 'Server')
      )
  )
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`)
  }
  return value.trim()
}
