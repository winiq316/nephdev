import { hostname } from 'node:os'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { getVersionChannel } from '../../../shared/updater/release-channel'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import type { NephdevCloudCapabilities } from '../../../shared/nephdev-profiles/nephdev-cloud-capabilities'
import { getDesktopReportingOrgIds } from '../../../shared/nephdev-profiles/nephdev-cloud-team-policy'
import type { NephdevCloudSessionIdentity } from '../cloud-session/profile-cloud-session-store'
import { getRequiredPluginFailureHeader } from '../../plugins/catalog/required-plugin-failures'
import { isDeviceManaged } from '../managed-policy/managed-policy-state'

let readUpdateStatus: (() => UpdateStatus) | undefined

export function setDesktopReportUpdateStatus(read: () => UpdateStatus): void {
  readUpdateStatus = read
}

function updateReportFields(status: UpdateStatus | undefined): string[] {
  if (status?.state === 'downloading') {
    return ['upd=downloading']
  }
  if (status?.state === 'downloaded') {
    if (
      status.teamRestart?.phase === 'manual' ||
      status.teamRestart?.phase === 'retry-next-launch'
    ) {
      return ['upd=failed-install', 'err=required_restart_failed']
    }
    return ['upd=ready']
  }
  if (
    (status?.state === 'available' && status.externallyManaged) ||
    (status?.state === 'error' &&
      (status.recovery?.reason === 'manual-install-required' ||
        status.messageCode === 'linuxPackageExternallyManaged'))
  ) {
    return ['upd=manual']
  }
  if (status?.state === 'error') {
    if (status.failurePhase === 'install') {
      const code = status.recovery?.reason ?? status.messageCode
      return ['upd=failed-install', `err=${code ?? 'update_install_failed'}`]
    }
    if (status.failurePhase === 'download') {
      return ['upd=failed-download']
    }
  }
  return ['upd=idle']
}

export function collectAuthorizedDesktopReport(
  capabilities: NephdevCloudCapabilities,
  identity: NephdevCloudSessionIdentity | undefined
): Record<string, string> | undefined {
  if (!getDesktopReportingOrgIds(capabilities).length || !hasAppEnvironment()) {
    return undefined
  }
  const version = getAppEnvironment().getVersion()
  const channel = getVersionChannel(version)
  const fields = [`v=${version}`, `os=${process.platform}-${process.arch}`]
  if (channel) {
    fields.push(`ch=${channel}`)
  }
  fields.push(...updateReportFields(readUpdateStatus?.()))
  const label = hostname().slice(0, 256).toWellFormed()
  if (label) {
    fields.push(`label=${encodeURIComponent(label)}`)
  }
  if (isDeviceManaged()) {
    fields.push('mdm=1')
  }
  const failures = getRequiredPluginFailureHeader(identity)
  return {
    'x-nephdev-client': fields.join('; '),
    'x-nephdev-app-version': version,
    ...(failures !== undefined ? { 'x-nephdev-required-plugin-failures': failures } : {})
  }
}
