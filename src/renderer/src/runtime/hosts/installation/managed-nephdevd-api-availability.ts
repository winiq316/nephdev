import type { ManagedNephdevdPreloadApi } from '../../../../../preload/api/runtime/managed-nephdevd-api'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** Web fallback stubs cannot manage SSH hosts. */
export function getManagedNephdevdApi(): ManagedNephdevdPreloadApi | undefined {
  return isWebClientLocation() ? undefined : window.api.runtimeEnvironments.managedNephdevd
}
