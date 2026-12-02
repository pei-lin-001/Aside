/**
 * `window.__asideDebug` — the in-app debug bridge (docs/plan/debug-harness.md §A).
 *
 * Installed only when main says the window is a test's or a developer's
 * (`ASIDE_E2E` / `ASIDE_DEBUG`, through `debug:enabled`), and imported
 * dynamically for that reason: the reader's app never loads this code, so it
 * costs the reader nothing and cannot change what they see.
 *
 * What it is for: a scenario says `goto` → `settle` → `snapshot` instead of
 * clicking its way in and waiting 500ms eleven times, and when something fails
 * the event ring says what the window was doing.
 */
import type { AsideDebug, DebugEvent } from '../../../shared/debug'
import { audit } from './audit'
import { planAct } from './act'
import { events, record } from './events'
import { goto } from './goto'
import { instantMotion, restoreInstantMotion } from './motion'
import { settle } from './settle'
import { snapshot } from './snapshot'
import { watchStore } from './storeWatch'
import { watchTimers } from './timers'

declare global {
  interface Window {
    /** Present only under ASIDE_E2E / ASIDE_DEBUG (see `installDebug`). */
    __asideDebug?: AsideDebug
    /**
     * A test's own switch for the overhead proof (docs/plan/debug-harness.md
     * 「监控不改变被测对象」): `false` before the page boots keeps every observer
     * — the console hooks, the performance observers, the store subscription,
     * the timer wrapper, the preload's IPC log — out of the window, while the
     * bridge itself is still there so both windows run the *same* goto sequence.
     * Nothing in the app reads it; only `e2e/audit-selfcheck.e2e.mjs` sets it.
     */
    __asideDebugObservers?: boolean
  }
}

/**
 * Errors the page did not catch, from the three throats there are: the browser's
 * two hooks and the console. There is no React error boundary in the app to
 * hook — a render-time throw reaches `window.onerror` (React re-throws it), so
 * this covers that case too.
 */
function watchErrors(): void {
  window.addEventListener('error', (event) => {
    const error = event.error as { message?: string; stack?: string } | undefined
    record({
      kind: 'error',
      t: Date.now(),
      source: 'renderer',
      message: event.message || error?.message || 'unknown error',
      ...(error?.stack ? { stack: String(error.stack) } : {})
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string; stack?: string } | undefined
    record({
      kind: 'error',
      t: Date.now(),
      source: 'rejection',
      message: reason?.message ?? String(event.reason),
      ...(reason?.stack ? { stack: String(reason.stack) } : {})
    })
  })
  const print = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    const first = args[0] as { message?: string; stack?: string } | undefined
    const message =
      typeof args[0] === 'string' ? args[0] : first?.message ?? args.map((arg) => String(arg)).join(' ')
    record({
      kind: 'error',
      t: Date.now(),
      source: 'console',
      message,
      ...(first?.stack ? { stack: String(first.stack) } : {})
    })
    // Still printed: the bridge watches the console, it does not swallow it.
    print(...args)
  }
}

/** Long tasks and layout shifts, from the browser's own observers. */
function watchPerformance(): void {
  const supported = (type: string) => PerformanceObserver.supportedEntryTypes?.includes(type) ?? false
  if (supported('longtask')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) record({ kind: 'longtask', t: Date.now(), ms: entry.duration })
    }).observe({ type: 'longtask', buffered: true })
  }
  if (supported('layout-shift')) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
        // A shift the reader caused (a scroll, a drag) is not a layout bug.
        if (shift.hadRecentInput) continue
        record({ kind: 'layoutShift', t: Date.now(), value: shift.value })
      }
    }).observe({ type: 'layout-shift', buffered: true })
  }
}

function install(): AsideDebug {
  const observers = window.__asideDebugObservers !== false
  // Not an observer: the switch a previous document left on, put back before the
  // bridge answers. This is what makes the harness's speed-up survive a reload
  // (see `motion.ts`).
  restoreInstantMotion()
  // Recording starts here: until this call the preload's wrapper buffers nothing,
  // so the reader's app (and a test's first paint) is recorded from this moment.
  if (observers) window.api.debug?.ipc?.start()
  if (observers) {
    // Before anything else: every timer the app schedules from here on is a change
    // `settle` has to be able to wait for.
    watchTimers()
    watchErrors()
    watchPerformance()
    watchStore()
  }

  return {
    version: 1,
    settle: (options) => settle(options),
    goto: (place, state) => goto(place, state),
    snapshot: () => snapshot(),
    audit: (options) => audit(options),
    planAct: (act) => planAct(act),
    instantMotion: (on: boolean) => instantMotion(on),
    events: (since?: number): DebugEvent[] => events(since)
  }
}

/** Installs the bridge once; a second call (a hot reload) is a no-op. */
export function installDebug(): void {
  if (window.__asideDebug) return
  window.__asideDebug = install()
}
