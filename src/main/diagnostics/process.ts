/**
 * The main process's own failures, logged without changing what happens to
 * them (docs/plan/debug-harness.md §D).
 *
 * A `process.on('uncaughtException')` listener is not a free observation: it
 * turns a crash into a handled error, and Node only raises a rejection
 * nobody handled as an exception when no `unhandledRejection` listener is
 * installed. So this module logs and then *steps aside* — it removes its own
 * listener and throws the value again on the next tick, leaving exactly the
 * listeners (Electron's error dialog, or Node's print-and-exit) the app had
 * before it. Electron's own handler only acts when it is the only listener
 * left, which the removal restores.
 *
 * Kept free of Electron so the rule above can be checked with a fake process
 * instead of trusting a comment.
 *
 * Stepping aside is temporary, not a one-way door: Electron's main process
 * answers an uncaught exception with a dialog and keeps running, so a listener
 * that stayed removed would log the first crash of a session and go blind to
 * every later one. Both handlers re-arm themselves after the rethrow has had
 * its turn; what the rethrow sees is exactly the listeners the app had before
 * this module loaded, because ours is still off while it runs.
 */

export interface HookHost {
  on(event: string, listener: (...args: never[]) => void): unknown
  off(event: string, listener: (...args: never[]) => void): unknown
  listenerCount(event: string): number
  /** A throw here is an exception that nothing has handled. */
  nextTick(callback: () => void): void
  /** Runs right after the current operation, before timers; where we come back. */
  setImmediate?(callback: () => void): unknown
  /** What a real `process` has instead: `setImmediate` is not on it. */
  setTimeout?(callback: () => void, ms?: number): unknown
}

export type ErrorLogger = (error: unknown, name?: string) => void

export function installProcessHooks(host: HookHost, log: ErrorLogger): void {
  // The re-arm has to run after the rethrow, never before it. Node's `process`
  // has no `setImmediate` of its own (it is a global), so a timer is the
  // fallback: both queues run after the tick queue the throw is raised from.
  const soon = (callback: () => void) => {
    if (host.setImmediate) host.setImmediate(callback)
    else if (host.setTimeout) host.setTimeout(callback, 0)
    else host.nextTick(callback)
  }

  const onException = (error: unknown) => {
    log(error)
    host.off('uncaughtException', onException as (...args: never[]) => void)
    host.nextTick(() => {
      // Scheduled first, thrown second: the re-arm is queued in a later queue
      // than the tick the throw runs from, so what throws here is what the app
      // had before this module loaded — and the next exception of the session
      // still finds a listener when it arrives.
      soon(() => host.on('uncaughtException', onException as (...args: never[]) => void))
      throw error
    })
  }

  const onRejection = (reason: unknown) => {
    log(reason, 'UnhandledRejection')
    // Another listener (Electron's, a test's) would have handled this rejection
    // anyway; only the default outcome — raising it as an exception — has to be
    // put back.
    if (host.listenerCount('unhandledRejection') !== 1) return
    host.off('unhandledRejection', onRejection as (...args: never[]) => void)
    host.nextTick(() => {
      soon(() => host.on('unhandledRejection', onRejection as (...args: never[]) => void))
      throw reason
    })
  }

  host.on('uncaughtException', onException as (...args: never[]) => void)
  host.on('unhandledRejection', onRejection as (...args: never[]) => void)
}
