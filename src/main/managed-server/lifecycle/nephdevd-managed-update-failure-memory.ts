// Remember failures only for this session so restarting retries once.
export type NephdevdUpdateFailureHost = { kind: 'ssh' | 'wsl'; id: string }

export type NephdevdUpdateFailure = { code: string; reason: string }

const failedThisLaunch = new Map<string, NephdevdUpdateFailure>()

function key(host: NephdevdUpdateFailureHost): string {
  return `${host.kind}:${host.id}`
}

export function recordNephdevdUpdateFailedThisLaunch(
  host: NephdevdUpdateFailureHost,
  failure: NephdevdUpdateFailure
): void {
  failedThisLaunch.set(key(host), failure)
}

export function nephdevdUpdateFailureThisLaunch(
  host: NephdevdUpdateFailureHost
): NephdevdUpdateFailure | null {
  return failedThisLaunch.get(key(host)) ?? null
}

export function nephdevdUpdateFailedThisLaunch(host: NephdevdUpdateFailureHost): boolean {
  return failedThisLaunch.has(key(host))
}

export function clearNephdevdUpdateFailedThisLaunch(host: NephdevdUpdateFailureHost): void {
  failedThisLaunch.delete(key(host))
}
