import { useSyncExternalStore } from 'react'

/**
 * One clock for every relative time on screen: "3 分钟前" is only true for a
 * minute, so a list left open would otherwise keep saying it until the reader
 * switches views. A module-level store rather than a zustand slice: the clock
 * is not application state, and only the few spans that print a time should
 * re-render when it ticks.
 */

/** How often a relative time is re-read while the window is visible. */
export const RELATIVE_TICK = 30_000

let now = Date.now()
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

const visible = (): boolean => !document.hidden

function tick(): void {
  now = Date.now()
  for (const listener of listeners) listener()
}

function start(): void {
  if (timer !== null || !visible()) return
  timer = setInterval(tick, RELATIVE_TICK)
}

function stop(): void {
  if (timer === null) return
  clearInterval(timer)
  timer = null
}

/**
 * A hidden window draws nothing, so its clock stops; coming back reads the
 * time at once rather than waiting for the first tick after 30 seconds.
 */
function onVisibility(): void {
  if (visible()) {
    tick()
    start()
  } else stop()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    now = Date.now()
    document.addEventListener('visibilitychange', onVisibility)
    start()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    stop()
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

const snapshot = (): number => now

/** The current time, re-read every 30 seconds while the window is visible. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
