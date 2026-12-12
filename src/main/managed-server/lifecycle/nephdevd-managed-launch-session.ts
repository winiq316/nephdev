import type { NephdevdManagedRestartResult } from '../../../shared/remote-runtime/nephdevd-lifecycle/nephdevd-managed-runtime'
import {
  nephdevdLaunchSshSessionProbeCommand,
  parseNephdevdLaunchSshSession,
  recordsNephdevdLaunchSshSession,
  type NephdevdLaunchSshSession
} from '../install/nephdevd-launch-ssh-session'
import { withManagedNephdevdLifecycle } from './nephdevd-managed-lifecycle'
import {
  managedNephdevdInstallDir,
  managedNephdevdSlot,
  requireManagedNephdevdEnvironment,
  requireManagedNephdevdInfrastructure,
  resolveLinkedNephdevdContext
} from './nephdevd-managed-runtime-context'
import { resolveNephdevdRemoteContext } from '../install/nephdevd-remote-context'

import { rebuildNephdevdManagedTunnel } from './nephdevd-managed-tunnel'
import { wakeStoppedManagedNephdevd } from './nephdevd-managed-wake'
import { nephdevdSlotDir } from '../activation/nephdevd-recovery-slot'
import { execNephdevdRemote } from '../install/nephdevd-remote-runtime-control'
import { collectManagedTerminalCensus } from './nephdevd-terminal-census-client'
import { updateTerminalCounts } from '../activation/nephdevd-fenced-stop'
import { stopIdleNephdevdForRestart } from './nephdevd-idle-restart-stop'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'

export async function readManagedNephdevdLaunchSshSession(
  userDataPath: string,
  environmentId: string
): Promise<NephdevdLaunchSshSession> {
  const { deployment } = await requireManagedNephdevdEnvironment(userDataPath, environmentId)
  const { connectionManager, targetStore } = requireManagedNephdevdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  // Background checks must not reconnect hosts the user left.
  const connection =
    target && connectionManager.getState(target.id)?.status === 'connected'
      ? (connectionManager.getConnection(target.id) ?? null)
      : null
  if (!target || !connection) {
    return 'unverifiable'
  }
  const context = await resolveNephdevdRemoteContext(target, connection)
  if (!recordsNephdevdLaunchSshSession(context.host)) {
    return 'not-applicable'
  }
  const active = context.activationRecord.active
  if (!active) {
    return 'not-recorded'
  }
  return parseNephdevdLaunchSshSession(
    await execNephdevdRemote(
      { conn: context.connection, host: context.host },
      nephdevdLaunchSshSessionProbeCommand(
        context.host,
        managedNephdevdInstallDir(context, active),
        context.userDataDir
      )
    )
  )
}

/** Restart only without terminals: surviving daemons retain the old SSH-session attribution. */
export async function restartManagedNephdevdEnvironment(
  userDataPath: string,
  selector: string
): Promise<NephdevdManagedRestartResult> {
  return await withManagedNephdevdLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedNephdevdContext(environment, deployment)
      if (!context.activationRecord.active) {
        const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
        return {
          outcome: 'not-restarted',
          reason: translate(
            'settings.recoverServer.errors.noActivatedServer',
            'This host has no activated NephDev server.'
          )
        }
      }
      const counts = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(
          userDataPath,
          environment,
          context.activationRecord,
          undefined,
          options
        )
      )
      // Reject live terminals before waiting for the host lock.
      const census = await counts.countFirst()
      if (census.liveSessions !== 0) {
        return {
          outcome: 'terminals-running',
          liveSessions: census.liveSessions,
          liveRelays: census.liveRelays
        }
      }
      const slot = managedNephdevdSlot(context, deployment.remotePort)
      const stopped = await stopIdleNephdevdForRestart(slot, counts)
      if (stopped.state === 'terminals-running') {
        return {
          outcome: 'terminals-running',
          liveSessions: stopped.liveSessions,
          liveRelays: stopped.liveRelays
        }
      }
      if (stopped.state === 'kept') {
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      // Wake even when daemon retirement failed: the stopped server cannot serve clients.
      const wake = await wakeStoppedManagedNephdevd(slot)
      if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
        const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
        return {
          outcome: 'not-restarted',
          reason:
            wake.outcome === 'recovery-refused'
              ? wake.reason
              : translate(
                  'settings.recoverServer.errors.stoppedButDidNotStart',
                  'This host’s NephDev server stopped but did not start again ({{outcome}}); reconnect to start it.',
                  { outcome: wake.outcome }
                )
        }
      }
      // Restart may bind a different port than the existing forward.
      await rebuildNephdevdManagedTunnel(userDataPath, environment.id)
      const dir = nephdevdSlotDir(slot, stopped.version)
      if (stopped.state === 'daemon-kept') {
        // A retained daemon keeps old attribution, so preserve the warning.
        return { outcome: 'not-restarted', reason: stopped.reason }
      }
      const session = parseNephdevdLaunchSshSession(
        await execNephdevdRemote(
          slot,
          nephdevdLaunchSshSessionProbeCommand(slot.host, dir, slot.userDataDir)
        )
      )
      if (session === 'exited') {
        const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
        return {
          outcome: 'not-restarted',
          reason: translate(
            'settings.recoverServer.errors.restartedEndedSshSession',
            'This host’s NephDev server restarted, but its terminals still belong to an SSH session that has ended: its terminal daemon was still running, or this connection opens a new SSH session for each command. Turn on SSH connection reuse for this host if it is off, then restart again.'
          )
        }
      }
      return { outcome: 'restarted', environmentId: environment.id }
    }
  )
}
