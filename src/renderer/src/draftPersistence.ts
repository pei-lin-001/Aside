/**
 * Writes the composers' unsent text to `drafts.json` through the main process.
 *
 * Kept out of `composerDraft` so that module stays a plain in-memory map a test
 * can import: this is the only piece that knows about `window.api`. Every
 * change is debounced; a window that is closing flushes what it still owes
 * instead of losing the last half-second of typing.
 */

import { snapshotDrafts, subscribeDrafts } from './composerDraft'

/** Long enough that typing a sentence is one write, short enough to survive a crash. */
export const DRAFT_WRITE_DELAY = 500

let timer = 0
let dirty = false

function send(): void {
  timer = 0
  if (!dirty) return
  dirty = false
  window.api.saveDrafts(snapshotDrafts())
}

/** Writes now whatever the debounce was still holding. */
export function flushDrafts(): void {
  if (timer) {
    window.clearTimeout(timer)
    timer = 0
  }
  send()
}

export function startDraftPersistence(): void {
  subscribeDrafts(() => {
    dirty = true
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(send, DRAFT_WRITE_DELAY)
  })
  // A quit, a reload or a hidden page: the pending write must not wait for a
  // timer that the dying window will never run.
  window.addEventListener('beforeunload', flushDrafts)
  window.addEventListener('pagehide', flushDrafts)
}
