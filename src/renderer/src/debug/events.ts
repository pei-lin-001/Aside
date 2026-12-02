/**
 * The debug bridge's event ring (docs/plan/debug-harness.md §A).
 *
 * One ring for everything the window does that a failing scenario wants to
 * know about: IPC calls, store actions, errors, long tasks, layout shifts and
 * the settle calls themselves. Recording happens at the throat — the preload's
 * one wrapper, the store's subscription, `window.onerror` — so a feature that
 * is added later is recorded without being told to.
 *
 * Nothing here renders, subscribes with a React hook, or writes to the page:
 * the bridge must not change what it measures.
 */
import type { DebugEvent } from '../../../shared/debug'

/** How many events are kept; the oldest go first. */
export const RING = 500

const ring: DebugEvent[] = []
/** Long tasks seen since install (the ring forgets; this count does not). */
let longTaskCount = 0

export function record(event: DebugEvent): void {
  ring.push(event)
  if (ring.length > RING) ring.splice(0, ring.length - RING)
  if (event.kind === 'longtask') longTaskCount += 1
}

export function longTasks(): number {
  return longTaskCount
}

/** The ring, oldest first, optionally only what happened at or after `since`. */
export function events(since?: number): DebugEvent[] {
  drainIpc()
  if (since === undefined) return [...ring]
  return ring.filter((event) => event.t >= since)
}

/**
 * Moves what the preload recorded into the ring.
 *
 * The preload keeps its own bounded log, because it is the only place that can
 * see a call start and finish; `take()` drains it. Called from the settle loop,
 * from `snapshot()` and from `events()`, which are the moments a reader of the
 * ring exists — the bridge does not run a timer of its own just to poll.
 */
export function drainIpc(): void {
  const bridge = window.api.debug?.ipc
  if (!bridge) return
  for (const call of bridge.take()) {
    record({ kind: 'ipc', t: call.t, channel: call.channel, ms: call.ms, ok: call.ok })
  }
}

/** What `snapshot().errors` shows: the error entries, oldest first. */
export function errorTexts(): string[] {
  return ring
    .filter((event): event is Extract<DebugEvent, { kind: 'error' }> => event.kind === 'error')
    .map((event) => `${event.source}: ${event.message}`)
}
