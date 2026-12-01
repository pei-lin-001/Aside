/**
 * Undo/redo wiring.
 *
 * prosemirror-history groups adjacent changes by time and by "which plugin
 * added it". Suggestion mode must not break that: a suggestion mark is applied
 * by an `appendTransaction`, and an extra transaction in the middle of a typed
 * word would otherwise split the undo group. The plugin sets
 * `addToHistory: false`, so undo skips the tagging step and only reverts the
 * typing — which is exactly what a user expects.
 */
export { history, undo, redo } from 'prosemirror-history'

/** Convenience for the toolbar: "can this be undone right now?" */
export function canUndo(historyState: unknown): boolean {
  const state = historyState as { done?: { eventCount?: number } } | null
  return (state?.done?.eventCount ?? 0) > 0
}

export function canRedo(historyState: unknown): boolean {
  const state = historyState as { undone?: { eventCount?: number } } | null
  return (state?.undone?.eventCount ?? 0) > 0
}
