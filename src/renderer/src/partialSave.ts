/**
 * Saves a session while it is still changing.
 *
 * An answer that streams for a minute is only on disk at its two ends today, so
 * a quit or a crash in between loses every word. This throttles a save of the
 * live snapshot to one per window, and it never lets a second write start while
 * the first is in flight: a slow disk must not turn a stream into a pile of
 * concurrent whole-session writes.
 *
 * Only the latest snapshot per key is kept: an older frame is worth less than
 * the one that replaced it. `cancel` is for the final save — a pending partial
 * must not land after it and put the answer back into its streaming state.
 *
 * Pure on purpose: the clock, the timers and the write are injected, so the
 * throttle can be tested without waiting two seconds per window.
 */

export interface PartialSaveTimers {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const defaultTimers: PartialSaveTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as number)
}

export interface PartialSaveOptions<T> {
  /** The shortest gap between the starts of two writes. */
  windowMs: number
  write: (value: T) => Promise<unknown> | unknown
  now?: () => number
  timers?: PartialSaveTimers
  /** A failed partial save is not fatal: the final save still carries the turn. */
  onError?: (error: unknown) => void
}

export interface PartialSaves<T> {
  /** The newest value for `key`; an earlier one still waiting is replaced. */
  request(key: string, value: T): void
  /** Drops a waiting value. A write already started cannot be recalled. */
  cancel(key: string): void
  /** Nothing waiting, nothing in flight, no timer armed. */
  idle(): boolean
  /** Resolves once nothing is waiting or in flight. */
  settle(): Promise<void>
}

export function createPartialSaves<T>(options: PartialSaveOptions<T>): PartialSaves<T> {
  const now = options.now ?? Date.now
  const timers = options.timers ?? defaultTimers
  const pending = new Map<string, T>()
  let inFlight = false
  let lastStart = Number.NEGATIVE_INFINITY
  let timer: unknown = null
  let waiters: (() => void)[] = []

  function settleIfIdle(): void {
    if (inFlight || pending.size || timer !== null) return
    const done = waiters
    waiters = []
    for (const resolve of done) resolve()
  }

  function pump(): void {
    if (inFlight || !pending.size) {
      settleIfIdle()
      return
    }
    const wait = lastStart + options.windowMs - now()
    if (wait > 0) {
      // One timer for the whole throttle: the newest snapshot is what it writes.
      if (timer === null)
        timer = timers.set(() => {
          timer = null
          pump()
        }, wait)
      return
    }
    const first = pending.entries().next().value
    if (!first) return
    const [key, value] = first
    pending.delete(key)
    inFlight = true
    lastStart = now()
    const done = () => {
      inFlight = false
      pump()
    }
    Promise.resolve()
      .then(() => options.write(value))
      .then(done, (error) => {
        options.onError?.(error)
        done()
      })
  }

  return {
    request(key, value) {
      pending.set(key, value)
      pump()
    },
    cancel(key) {
      pending.delete(key)
      if (!pending.size && !inFlight && timer !== null) {
        timers.clear(timer)
        timer = null
      }
      settleIfIdle()
    },
    idle() {
      return !inFlight && !pending.size && timer === null
    },
    settle() {
      if (!inFlight && !pending.size && timer === null) return Promise.resolve()
      return new Promise((resolve) => {
        waiters.push(resolve)
      })
    }
  }
}
