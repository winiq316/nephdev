/** Startup phase timing for the real-distro lane; inert unless its launch env sets the variable. */
export const NEPHDEVD_STARTUP_TIMING_ENV = 'NEPHDEV_E2E_NEPHDEVD_STARTUP_TIMING'

export const NEPHDEVD_STARTUP_TIMING_PREFIX = '[nephdevd] startup timing '

/** Each phase's start and end, in ms since this process started. */
type NephdevdStartupPhase = [name: string, startMs: number, endMs: number]

export function createNephdevdStartupTiming(
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = () => performance.now(),
  write: (line: string) => void = (line) => console.error(line),
  onPhaseStart?: (name: string) => void
) {
  const enabled = env[NEPHDEVD_STARTUP_TIMING_ENV] === '1'
  const phases: NephdevdStartupPhase[] = []
  return {
    async time<T>(name: string, run: () => Promise<T>): Promise<T> {
      onPhaseStart?.(name)
      if (!enabled) {
        return run()
      }
      const startMs = now()
      try {
        return await run()
      } finally {
        phases.push([name, Math.round(startMs), Math.round(now())])
      }
    },
    /** One stderr line, so it lands in the slot log and never in the readiness stdout. */
    report(): void {
      if (enabled) {
        write(
          `${NEPHDEVD_STARTUP_TIMING_PREFIX}${JSON.stringify({ readyMs: Math.round(now()), phases })}`
        )
      }
    }
  }
}

export function createNephdevdStartupTimingForHost(onPhaseStart?: (name: string) => void) {
  return createNephdevdStartupTiming(undefined, undefined, undefined, onPhaseStart)
}
