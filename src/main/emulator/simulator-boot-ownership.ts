import type { EmulatorShutdownOptions } from './backends/emulator-backend'
import { ensureSimulatorBooted, shutdownSimulatorDevice } from './simctl-simulator-devices'

/** The one record of which simulators NephDev booted, kept per device rather than per session: a
 *  re-attach or an overlapping attach finds the simulator already Booted, yet NephDev still owns it. */
export class SimulatorBootOwnership {
  private readonly bootedByNephdev = new Set<string>()

  async boot(udid: string): Promise<void> {
    if (await ensureSimulatorBooted(udid)) {
      this.bootedByNephdev.add(udid)
    }
  }

  /** Recycles a wedged boot without changing who owns the simulator. */
  async reboot(udid: string): Promise<void> {
    await shutdownSimulatorDevice(udid)
    await ensureSimulatorBooted(udid)
  }

  async shutdown(udid: string, options: EmulatorShutdownOptions = {}): Promise<void> {
    if (options.onlyIfBootedByNephdev && !this.bootedByNephdev.has(udid)) {
      return
    }
    await shutdownSimulatorDevice(udid)
    this.bootedByNephdev.delete(udid)
  }
}
