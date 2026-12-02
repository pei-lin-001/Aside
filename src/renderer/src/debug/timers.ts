/**
 * Timers the app scheduled: the one way to see a UI change that has not
 * happened yet (docs/plan/debug-harness.md §A, settle self-proof).
 *
 * A frame poll can only see the page as it is. An element that stands down 700
 * milliseconds after the scrolling stops — the jump rail does exactly that — is
 * still, and then it is not, so a snapshot taken "after settle" disagrees with
 * one taken a second later and the bridge's verdict was wrong. The timer is the
 * only evidence of that future: so every `setTimeout` the app schedules is
 * counted while it is pending, and `settle` waits for the count to come back to
 * zero (the callback has run, and whatever it changed has settled in turn).
 *
 * Two limits keep this about the interface and not about housekeeping:
 *
 * - one-shot timeouts only; an interval is a clock, not a change;
 * - delays up to `MAX_TRACKED_DELAY`. The autosave's idle timer, the three-minute
 *   history snapshot and the rest of the "later, quietly" work are not something
 *   the reader is waiting for.
 *
 * The bridge itself never calls `setTimeout`, so nothing here is its own.
 */

/** Longer than this is background work, not a pending change to the screen. */
export const MAX_TRACKED_DELAY = 1500

const pending = new Set<number>()
let installed = false
/** How many tracked one-shot timeouts are still waiting to run. */
export function pendingTimers(): number {
  return pending.size
}

/**
 * Wraps `window.setTimeout` and `window.clearTimeout` once.
 *
 * Behaviour is unchanged — the same callback, the same arguments, the same id —
 * so this cannot alter what the app does; it only notices. A string handler (the
 * one form that would need `eval`) is handed to the real scheduler untouched.
 */
export function watchTimers(): void {
  if (installed) return
  installed = true
  const schedule = window.setTimeout.bind(window)
  const cancel = window.clearTimeout.bind(window)

  window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (typeof handler !== 'function') return schedule(handler, delay)
    const id = schedule(() => {
      pending.delete(id)
      handler(...args)
    }, delay)
    if ((Number(delay) || 0) <= MAX_TRACKED_DELAY) pending.add(id)
    return id
  }) as typeof window.setTimeout

  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) pending.delete(id)
    cancel(id)
  }) as typeof window.clearTimeout
}
