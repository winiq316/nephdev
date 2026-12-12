import { ipcRenderer } from 'electron'
import type {
  NephdevUninstallFinishAction,
  NephdevUninstallPlan,
  NephdevUninstallRunStepArgs
} from '../../../shared/uninstall/nephdev-uninstall-types'
import type { PreloadApi } from '../../api-types'

export const nephdevUninstallApi = {
  getPlan: (): Promise<NephdevUninstallPlan> => ipcRenderer.invoke('nephdevUninstall:getPlan'),
  runStep: (args: NephdevUninstallRunStepArgs): Promise<NephdevUninstallPlan> =>
    ipcRenderer.invoke('nephdevUninstall:runStep', args),
  finish: (action: NephdevUninstallFinishAction): Promise<void> =>
    ipcRenderer.invoke('nephdevUninstall:finish', action)
} satisfies PreloadApi['nephdevUninstall']
