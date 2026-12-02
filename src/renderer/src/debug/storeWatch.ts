/**
 * The store half of the bridge (docs/plan/debug-harness.md §A, 「事件」).
 *
 * A change is recorded as `<store>:<changed top-level keys>` — not one event per
 * action call: what a scenario wants to know is "the window changed here, and
 * these are the things that moved". One subscription on the store's own API, so
 * an action added later is recorded without being told to.
 *
 * `useChat` (src/renderer/src/store/index.ts) is the app's one zustand store.
 * Recording it here, by import, is what makes the coverage a fact rather than a
 * habit: there is no place a new store could be added that this file does not
 * already name.
 */
import { useChat } from '../store'
import type { Store } from '../store/types'
import { record } from './events'

/**
 * Every top-level key whose value is a different object than it was.
 *
 * Actions are the same function for the store's whole life, so they are skipped:
 * otherwise a change that touches nothing would look like every action at once,
 * and the event would name fifty keys nobody changed.
 */
export function changedKeys(previous: Store, next: Store): string[] {
  const changed: string[] = []
  for (const key of Object.keys(next) as Array<keyof Store>) {
    if (typeof next[key] === 'function') continue
    if (previous[key] !== next[key]) changed.push(String(key))
  }
  return changed.sort()
}

/** Subscribes and returns the unsubscribe, so a test can watch without leaking. */
export function watchStore(): () => void {
  return useChat.subscribe((state, previous) => {
    const changed = changedKeys(previous, state)
    if (!changed.length) return
    record({ kind: 'action', t: Date.now(), name: `chat:${changed.join(',')}` })
  })
}
