import { wslNephdevdVerifyRetryDelayMs } from './wsl-nephdevd-reconnect-backoff'
import type { WslNephdevdConnection } from './wsl-nephdevd-connection-types'
import type {
  Supervised,
  Trigger,
  WslNephdevdLivenessDependencies,
  WslNephdevdTimer
} from './wsl-nephdevd-liveness-state'
import type { WslNephdevdWatch } from './wsl-nephdevd-watch'

export function defaultSchedule(delayMs: number, task: () => void): WslNephdevdTimer {
  const timer = setTimeout(task, delayMs)
  timer.unref?.()
  return { cancel: () => clearTimeout(timer) }
}

/** `onChange(false)` on a real resume only: subscribing reports the current state at once. */
export function subscribeWake(
  subscribePower: WslNephdevdLivenessDependencies['subscribePower'],
  onChange: (suspended: boolean) => void
): () => void {
  let subscribed = false
  const unsubscribe = subscribePower?.({
    onSuspend: () => onChange(true),
    onResume: () => {
      if (subscribed) {
        onChange(false)
      }
    }
  })
  subscribed = true
  return unsubscribe ?? (() => {})
}

/** A backoff wait that `disarm` ends early through `wakeWait`. */
export function cancellableWait(
  entry: Supervised,
  schedule: (delayMs: number, task: () => void) => WslNephdevdTimer,
  delayMs: number
): Promise<void> {
  return new Promise<void>((resolve) => {
    entry.wakeWait = resolve
    entry.timer = schedule(delayMs, resolve)
  }).finally(() => {
    entry.timer = null
    entry.wakeWait = null
  })
}

export async function ensureHolderQuietly(
  ensureHolder: WslNephdevdLivenessDependencies['ensureHolder'],
  distro: string
): Promise<void> {
  try {
    await ensureHolder?.(distro)
  } catch (error) {
    console.warn(`[wsl] holder re-ensure for ${distro} failed:`, error)
  }
}

/** A held watch that proves the port answers for it; a fresh one probes; a retired listener proves nothing. */
export async function probeNephdevdPort(
  entry: Supervised,
  connection: WslNephdevdConnection | null,
  attach: (connection: WslNephdevdConnection) => Promise<WslNephdevdWatch['signal']>
): Promise<WslNephdevdWatch['signal']> {
  if (!connection) {
    return 'refused'
  }
  return entry.watch?.proving() ? 'ready' : attach(connection)
}

/** What a liveness tick's running read needs to know about why it runs and what still proves nephdevd. */
export function livenessRunningTarget(
  entry: Supervised,
  trigger: Trigger
): Parameters<WslNephdevdLivenessDependencies['readRunning']>[0] {
  return { distro: entry.distro, trigger, watchProving: entry.watch?.proving() === true }
}

/** While no watch proves nephdevd (no desktop socket open), a full verify runs this often instead. */
export const WSL_NEPHDEVD_IDLE_VERIFY_MS = 30_000

/** The next liveness tick: the heartbeat while a watch proves nephdevd, a sooner full verify while none does. */
export function scheduleSupervisedHeartbeat(
  entry: Supervised,
  schedule: (delayMs: number, task: () => void) => WslNephdevdTimer,
  now: () => number,
  heartbeatMs: number,
  trigger: (trigger: Trigger) => void
): void {
  entry.timer?.cancel()
  entry.lastBeatMs = now()
  const delayMs = entry.watch?.proving()
    ? heartbeatMs
    : Math.min(heartbeatMs, WSL_NEPHDEVD_IDLE_VERIFY_MS)
  entry.timer = schedule(delayMs, () => {
    entry.timer = null
    // Long-overdue ticks imply process/VM suspension; reverify all evidence.
    const late = now() - entry.lastBeatMs > delayMs * 2
    trigger(late ? { source: 'verify' } : 'heartbeat')
  })
}

/** Holds a new watch unless a later connect superseded this one or already holds one. */
export async function attachSupervisedWatch(
  entry: Supervised,
  openWatch: () => Promise<WslNephdevdWatch>,
  onExit: (code: number | null) => void,
  onIdle: () => void = () => {}
): Promise<WslNephdevdWatch['signal']> {
  const generation = entry.generation
  const watch = await openWatch()
  if (watch.signal !== 'ready') {
    return watch.signal
  }
  if (entry.generation !== generation || entry.watch) {
    watch.close()
    return 'ready'
  }
  entry.watch = watch
  watch.onExit((code) => {
    if (entry.watch === watch) {
      entry.watch = null
      onExit(code)
    }
  })
  watch.onIdle?.(() => {
    if (entry.watch === watch) {
      onIdle()
    }
  })
  return 'ready'
}

export function scheduleSupervisedVerify(
  entry: Supervised,
  schedule: (delayMs: number, task: () => void) => WslNephdevdTimer,
  verify: () => void
): void {
  entry.timer?.cancel()
  const delayMs = wslNephdevdVerifyRetryDelayMs(entry.verifyStreak)
  entry.verifyStreak += 1
  entry.timer = schedule(delayMs, () => {
    entry.timer = null
    verify()
  })
}
