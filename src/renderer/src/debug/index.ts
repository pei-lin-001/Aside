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
 *
 * The observers below are one switch each, because the benchmark
 * (`e2e/perf/observer-overhead.e2e.mjs`) has to be able to say *which* of them
 * costs what, not only what all of them cost together. `ipc` is the exception:
 * the preload starts recording when the bridge asks it to and has no stop door,
 * so that one is decided at boot and only a reload changes it.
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

// ---------------------------------------------------------------------------
// The observers, one switch each
// ---------------------------------------------------------------------------

/** Everything the bridge can watch, in the order the benchmark reports them. */
export const OBSERVERS = ['console', 'performance', 'store', 'timers', 'ipc'] as const
export type ObserverKey = (typeof OBSERVERS)[number]
/** One boolean per observer: what is on right now. */
export type ObserverState = Record<ObserverKey, boolean>

/** The observers a running document can still change (see `setObservers`). */
export const RUNTIME_OBSERVERS = ['console', 'performance', 'store', 'timers'] as const

declare global {
  interface Window {
    /** Present only under ASIDE_E2E / ASIDE_DEBUG (see `installDebug`). */
    __asideDebug?: AsideDebug
    /**
     * A test's own switch for the overhead proof (docs/plan/debug-harness.md
     * 「监控不改变被测对象」).
     *
     * `false` before the page boots keeps every observer — the console hook, the
     * two performance observers, the store subscription, the timer wrapper and
     * the preload's IPC log — out of the window, while the bridge itself is
     * still there so both windows run the *same* goto sequence. `true` (or
     * absent) is all of them, which is what the reader's harness runs.
     *
     * An object turns them on or off one at a time on top of `true`, e.g.
     * `{ timers: false }`, which is what the benchmark's ablation needs. An
     * unknown key is a `TypeError`, not a typo that silently measures nothing.
     *
     * Nothing in the app reads it; only `e2e/audit-selfcheck.e2e.mjs` (the
     * render-count proof) and `e2e/perf/observer-overhead.e2e.mjs` (the
     * quantitative benchmark) set it.
     */
    __asideDebugObservers?: boolean | Partial<Record<ObserverKey, boolean>>
    /**
     * The running document's switch board, written by `installDebug`.
     *
     * Separate from `__asideDebugObservers` (which is read once, at boot) because
     * `AsideDebug` is a frozen contract: the bridge's own shape does not grow for
     * a benchmark. Changing a key here takes effect at the next call the observer
     * would have intercepted, except `ipc` (see `setObservers`).
     */
    __asideObservers?: ObserverControl
  }
}

/** What `window.__asideObservers` offers: read the state, change it while running. */
export interface ObserverControl {
  /** Every observer, in reporting order. */
  keys: readonly ObserverKey[]
  /** The ones `set` may change in a running document; `ipc` is not among them. */
  runtime: readonly ObserverKey[]
  state(): ObserverState
  set(next: Partial<Record<ObserverKey, boolean>>): ObserverState
}

/**
 * The switch as the window reads it, with defaults filled in.
 *
 * `true` / absent is everything on and `false` is everything off, unchanged;
 * an object starts from everything on and overrides the keys it names. The
 * unknown key throws on purpose: a misspelled ablation would otherwise look
 * exactly like an observer that costs nothing.
 */
export function resolveObservers(value: unknown): ObserverState {
  const state = Object.fromEntries(OBSERVERS.map((key) => [key, true])) as ObserverState
  if (value === undefined || value === null) return state
  if (typeof value === 'boolean') {
    for (const key of OBSERVERS) state[key] = value
    return state
  }
  if (typeof value !== 'object') {
    throw new TypeError(`__asideDebugObservers 只能是 true / false / 对象，收到 ${typeof value}`)
  }
  for (const [key, on] of Object.entries(value as Record<string, unknown>)) {
    if (!(OBSERVERS as readonly string[]).includes(key)) {
      throw new TypeError(`__asideDebugObservers 里的「${key}」不是观察器，可用的是：${OBSERVERS.join('、')}`)
    }
    if (typeof on !== 'boolean') {
      throw new TypeError(`__asideDebugObservers.${key} 必须是 true / false，收到 ${typeof on}`)
    }
    state[key as ObserverKey] = on
  }
  return state
}

/**
 * One observer's two directions. Both are idempotent, and both answer whether
 * the observer is on afterwards — not whether the call was made: an ablation
 * reads this back, so an observer that could not be turned on must not be
 * reported as on.
 */
interface ObserverSwitch {
  enable(): boolean
  disable(): boolean
}

/**
 * The console hook: `console.error` is recorded and still printed.
 *
 * Off means the original function is back on `console`, so the ablation measures
 * the interception itself and not only the ring's bookkeeping.
 */
function consoleObserver(): ObserverSwitch {
  let patched: ((...args: unknown[]) => void) | null = null
  let original: typeof console.error | null = null
  return {
    enable() {
      if (patched) return true
      original = console.error
      const print = console.error.bind(console)
      patched = (...args: unknown[]) => {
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
      console.error = patched
      return true
    },
    disable() {
      if (!patched) return false
      // Only if nothing else has taken the console over in between: an app that
      // wraps it later must keep its own wrapper.
      if (console.error === patched && original) console.error = original
      patched = null
      original = null
      return false
    }
  }
}

/** Long tasks and layout shifts, from the browser's own observers. */
function performanceObserver(): ObserverSwitch {
  const supported = (type: string) => PerformanceObserver.supportedEntryTypes?.includes(type) ?? false
  let observers: PerformanceObserver[] = []
  return {
    enable() {
      if (observers.length) return true
      if (supported('longtask')) {
        const long = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) record({ kind: 'longtask', t: Date.now(), ms: entry.duration })
        })
        long.observe({ type: 'longtask', buffered: true })
        observers.push(long)
      }
      if (supported('layout-shift')) {
        const shift = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const measured = entry as PerformanceEntry & { value: number; hadRecentInput: boolean }
            // A shift the reader caused (a scroll, a drag) is not a layout bug.
            if (measured.hadRecentInput) continue
            record({ kind: 'layoutShift', t: Date.now(), value: measured.value })
          }
        })
        shift.observe({ type: 'layout-shift', buffered: true })
        observers.push(shift)
      }
      return observers.length > 0
    },
    disable() {
      for (const observer of observers) observer.disconnect()
      observers = []
      return false
    }
  }
}

/** The store subscription: every state change is one event. */
function storeObserver(): ObserverSwitch {
  let unsubscribe: (() => void) | null = null
  return {
    enable() {
      if (unsubscribe) return true
      unsubscribe = watchStore()
      return true
    },
    disable() {
      unsubscribe?.()
      unsubscribe = null
      return false
    }
  }
}

/**
 * The timer wrapper: `settle()`'s `timers` signal, and a real ablation of it.
 *
 * `watchTimers()` wraps once and cannot unwrap itself, so the switch is which
 * function sits on `window`: the native `setTimeout` while off, the wrapper
 * while on. `clearTimeout` stays wrapped in both directions, because that is
 * what removes an id from the wrapper's pending set — restoring the native one
 * while a tracked timer was in flight would leave an id nobody can delete, and
 * every later `settle()` would wait out its timeout on a page that is still.
 */
function timersObserver(): ObserverSwitch {
  const nativeSetTimeout = window.setTimeout
  let wrapped: typeof window.setTimeout | null = null
  let enabled = false
  return {
    enable() {
      if (enabled) return true
      if (!wrapped) {
        watchTimers()
        // If the wrapper is not on `window` after the call, it was installed by
        // an earlier document's module and cannot be recovered: leave the native
        // one and report honestly (the ablation's own check reads this back).
        if (window.setTimeout !== nativeSetTimeout) wrapped = window.setTimeout
      }
      if (wrapped) window.setTimeout = wrapped
      enabled = Boolean(wrapped)
      return enabled
    },
    disable() {
      if (!enabled) return false
      window.setTimeout = nativeSetTimeout
      enabled = false
      return false
    }
  }
}

/** What is on right now, and the one door that changes it after install. */
const switches: Record<Exclude<ObserverKey, 'ipc'>, ObserverSwitch> = {
  console: consoleObserver(),
  performance: performanceObserver(),
  store: storeObserver(),
  timers: timersObserver()
}
let state: ObserverState = resolveObservers(undefined)

export function observerState(): ObserverState {
  return { ...state }
}

/**
 * Turns observers on or off in a running document; answers the state after.
 *
 * `ipc` is refused: the preload's log starts once, when the bridge installs, and
 * has no way to stop, so claiming to change it here would be a lie the ablation
 * would measure as "no cost". Reload with the value in
 * `window.__asideDebugObservers` instead.
 */
export function setObservers(next: Partial<Record<ObserverKey, boolean>>): ObserverState {
  const unknown = Object.keys(next).filter((key) => !(OBSERVERS as readonly string[]).includes(key))
  if (unknown.length) {
    throw new TypeError(`setObservers：这些不是观察器：${unknown.join('、')}`)
  }
  if (next.ipc !== undefined && next.ipc !== state.ipc) {
    throw new TypeError('setObservers：ipc 只能在启动配置里改（preload 的记录器没有停止入口），改它需要重载')
  }
  for (const key of RUNTIME_OBSERVERS) {
    const wanted = next[key]
    if (wanted === undefined || wanted === state[key]) continue
    const now = wanted ? switches[key].enable() : switches[key].disable()
    state = { ...state, [key]: now }
  }
  return { ...state }
}

/**
 * Errors the page did not catch, from the two browser hooks. There is no React
 * error boundary in the app to hook — a render-time throw reaches
 * `window.onerror` (React re-throws it), so this covers that case too. The
 * console's third throat is the `console` observer above.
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
}

function install(): AsideDebug {
  state = resolveObservers(window.__asideDebugObservers)
  // Not an observer: the switch a previous document left on, put back before the
  // bridge answers. This is what makes the harness's speed-up survive a reload
  // (see `motion.ts`).
  restoreInstantMotion()
  // Recording starts here: until this call the preload's wrapper buffers nothing,
  // so the reader's app (and a test's first paint) is recorded from this moment.
  if (state.ipc) window.api.debug?.ipc?.start()
  // The error hooks are not part of any switch: they cost nothing until an error
  // happens, and a window that cannot report its own crashes measures nothing.
  watchErrors()
  for (const key of RUNTIME_OBSERVERS) {
    // A switch that could not be turned on is recorded as off, so a benchmark
    // that reads the state back never reports an observer it did not run.
    if (state[key]) state = { ...state, [key]: switches[key].enable() }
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
  window.__asideObservers = {
    keys: OBSERVERS,
    runtime: RUNTIME_OBSERVERS,
    state: () => observerState(),
    set: (next) => setObservers(next)
  }
}
