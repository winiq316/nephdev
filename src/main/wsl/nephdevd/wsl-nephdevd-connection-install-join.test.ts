// #49559: a connect that may install never inherits the launch connect's install refusal.
import { describe, expect, it, vi } from 'vitest'
import type { NephdevdHostTransport } from '../../managed-server/install/nephdevd-host-transport'
import type { WslNephdevdDeployOptions, WslNephdevdLaunch } from './wsl-nephdevd-launch-contract'
import { WslNephdevdNotInstalledError } from './wsl-nephdevd-connection-errors'
import { WslNephdevdConnectionManager } from './wsl-nephdevd-connection'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed deploy never uses it
const transport = {} as NephdevdHostTransport
const running = async (): Promise<boolean> => true

function managerWithDeploys() {
  const launchGate = Promise.withResolvers<void>()
  const deploys: WslNephdevdDeployOptions[] = []
  const deployAndLaunch = vi.fn(
    async (distro: string, options: WslNephdevdDeployOptions): Promise<WslNephdevdLaunch> => {
      deploys.push(options)
      if (options.requireInstalled) {
        await launchGate.promise
        throw new WslNephdevdNotInstalledError(distro)
      }
      // The joiner's own connect would install here; it fails so the test needs no bridge.
      throw new Error('own connect ran')
    }
  )
  const manager = new WslNephdevdConnectionManager({
    deployAndLaunch,
    createTransport: () => transport
  })
  return { manager, deploys, release: () => launchGate.resolve() }
}

describe('joining the launch connect', () => {
  it('runs its own connect once the launch connect refuses to install', async () => {
    const { manager, deploys, release } = managerWithDeploys()
    const launch = manager.ensure('Ubuntu', { requireRunning: running, requireInstalled: true })
    const focus = manager.ensure('Ubuntu', { requireRunning: running })
    await vi.waitFor(() => expect(deploys).toHaveLength(1))
    release()
    await expect(launch).rejects.toBeInstanceOf(WslNephdevdNotInstalledError)
    await expect(focus).rejects.toThrow('own connect ran')
    expect(deploys.map((options) => options.requireInstalled)).toEqual([true, undefined])
  })

  it('lets another launch connect share the refusal', async () => {
    const { manager, deploys, release } = managerWithDeploys()
    const first = manager.ensure('Ubuntu', { requireRunning: running, requireInstalled: true })
    const second = manager.ensure('Ubuntu', { requireRunning: running, requireInstalled: true })
    release()
    await expect(first).rejects.toBeInstanceOf(WslNephdevdNotInstalledError)
    await expect(second).rejects.toBeInstanceOf(WslNephdevdNotInstalledError)
    expect(deploys).toHaveLength(1)
  })
})
