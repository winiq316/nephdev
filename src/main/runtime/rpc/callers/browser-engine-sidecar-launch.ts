// An nephdevd's browser engine is an NephDev app it starts without pairing; nephdevd is the caller on its socket.
let launchedAsBrowserEngineSidecar = false

export function markBrowserEngineSidecarLaunch(): void {
  launchedAsBrowserEngineSidecar = true
}

/** True in an nephdevd's browser engine, whose runtime calls come from that nephdevd, not from agents. */
export function isBrowserEngineSidecarLaunch(): boolean {
  return launchedAsBrowserEngineSidecar
}
