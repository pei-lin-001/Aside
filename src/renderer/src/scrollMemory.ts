/**
 * Where a pane was left, so going back to it lands there again.
 *
 * A conversation is remembered per session and thread, a document by its key:
 * the same pane can be built again from another view, and only the key says it
 * is the same place.
 *
 * The place is an anchor, not a pixel count. A conversation's height keeps
 * changing after it is built — a formula is typeset, a figure lays out,
 * `content-visibility` replaces an estimate with the real box — so a remembered
 * `scrollTop` lands somewhere else the second time. What the reader was
 * *looking at* is the message crossing the top edge and how far above it that
 * message's top sat; that is what is written down, and the offset is recomputed
 * from the message's position when the pane is built again.
 *
 * The memory is kept in this window and mirrored into localStorage, so a
 * restart opens each conversation where it was left rather than at the top.
 */

export interface ScrollAnchor {
  /** The message crossing the pane's top edge. */
  nodeId: string
  /** How far that message's top sits above the top edge, in pixels. */
  offset: number
}

export interface ScrollSpot {
  /** `scrollTop` when the reader left; the fallback when the anchor is gone. */
  top: number
  /** The pane was at its tail then; the offset is not what to restore. */
  atBottom: boolean
  /** What the reader was actually looking at. Absent in files and old records. */
  anchor?: ScrollAnchor
}

/** How close to the tail still counts as reading the tail. */
export const NEAR_TAIL = 96

/** The storage key; one record for every pane the window has visited. */
const STORAGE_KEY = 'study-scroll'

/** Only the newest few panes are kept: a scroll position is cheap, not free. */
const MAX_SPOTS = 240

const spots = new Map<string, ScrollSpot>()

/** A message's own top, in the pane's content coordinates. */
export interface MessageTop {
  id: string
  /** `rect.top - scroller.top + scrollTop`. */
  top: number
}

/**
 * The spot for one scroll position: the message at the top edge and how far
 * above that edge its top sits. Above the first message, the first one is used
 * and its offset is negative, so a restored place still lands there.
 */
export function spotFrom(
  messages: readonly MessageTop[],
  scrollTop: number,
  atBottom: boolean
): ScrollSpot {
  let anchor: ScrollAnchor | undefined
  if (messages.length) {
    let chosen = messages[0]
    for (const message of messages) {
      if (message.top <= scrollTop + 1) chosen = message
      else break
    }
    anchor = { nodeId: chosen.id, offset: scrollTop - chosen.top }
  }
  return {
    top: Math.max(0, scrollTop),
    atBottom,
    ...(anchor ? { anchor } : {})
  }
}

/**
 * Where a remembered anchor starts again in a rebuilt pane. Null when the
 * message it named is gone (deleted, or a retry replaced it), which leaves the
 * caller with the pixel fallback.
 */
export function anchorTop(
  spot: ScrollSpot,
  messages: readonly MessageTop[],
  max: number
): number | null {
  const anchor = spot.anchor
  if (!anchor) return null
  const hit = messages.find((message) => message.id === anchor.nodeId)
  if (!hit) return null
  // The anchor's top keeps its distance above the edge, whatever moved above
  // it: a formula typeset three rounds earlier changes its absolute position,
  // and the reader should still see the same line.
  return Math.min(Math.max(0, hit.top - anchor.offset), Math.max(0, max))
}

/**
 * Where a recorded place starts again.
 *
 * A spot at the tail resumes following; one in the middle is restored and
 * stops following, so the reader reads on from where they left. Heights settle
 * after the pane is built, so a spot past the new end is clamped to it.
 *
 * Only a recorded place is passed here: with no record the caller opens the
 * pane at its latest round, and nothing is restored.
 */
export function restoreTop(spot: ScrollSpot, max: number): { top: number; stick: boolean } {
  const end = Math.max(0, max)
  if (spot.atBottom) return { top: end, stick: true }
  return { top: Math.min(Math.max(0, spot.top), end), stick: false }
}

/** The latest position of one pane; a newer read replaces an older one. */
export function rememberScroll(key: string, spot: ScrollSpot): void {
  if (!key) return
  spots.delete(key)
  spots.set(key, {
    top: Math.max(0, spot.top),
    atBottom: spot.atBottom,
    ...(spot.anchor && spot.anchor.nodeId
      ? { anchor: { nodeId: spot.anchor.nodeId, offset: spot.anchor.offset } }
      : {})
  })
  // A Map keeps insertion order, so the oldest visit is the first key.
  while (spots.size > MAX_SPOTS) {
    const oldest = spots.keys().next().value
    if (oldest === undefined) break
    spots.delete(oldest)
  }
  scheduleSave()
}

export function recallScroll(key: string): ScrollSpot | undefined {
  if (!key) return undefined
  return spots.get(key) ?? readStored().get(key)
}

/** A plain object for storage; the Map's insertion order is the visit order. */
export function spotsToJSON(): Record<string, ScrollSpot> {
  return Object.fromEntries(spots)
}

/**
 * What may come back from disk: numbers that are numbers, an anchor that names
 * something, and nothing else. A hand-edited or truncated record is dropped
 * rather than trusted into a `scrollTop`.
 */
export function parseSpots(raw: unknown): Map<string, ScrollSpot> {
  const out = new Map<string, ScrollSpot>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const entry = value as Record<string, unknown>
    if (typeof entry.top !== 'number' || !Number.isFinite(entry.top)) continue
    if (typeof entry.atBottom !== 'boolean') continue
    const anchor =
      entry.anchor && typeof entry.anchor === 'object'
        ? (entry.anchor as Record<string, unknown>)
        : null
    const id = anchor && typeof anchor.nodeId === 'string' ? anchor.nodeId : ''
    const offset = anchor && typeof anchor.offset === 'number' ? anchor.offset : NaN
    const spot: ScrollSpot = {
      top: Math.max(0, entry.top),
      atBottom: entry.atBottom,
      ...(id && Number.isFinite(offset) ? { anchor: { nodeId: id, offset } } : {})
    }
    out.set(key, spot)
    while (out.size > MAX_SPOTS) {
      const oldest = out.keys().next().value
      if (oldest === undefined) break
      out.delete(oldest)
    }
  }
  return out
}

/** The records this window has written before, read once. */
let stored: Map<string, ScrollSpot> | null = null
let saveTimer: number | null = null

function readStored(): Map<string, ScrollSpot> {
  if (stored) return stored
  stored = new Map()
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) stored = parseSpots(JSON.parse(raw))
  } catch {
    // Storage unavailable or the record is not JSON: start empty.
  }
  return stored
}

/**
 * Writes after a short pause rather than on every scroll event: a scroll fires
 * dozens of times a second and localStorage is synchronous.
 */
function scheduleSave(): void {
  if (typeof window === 'undefined') return
  if (saveTimer !== null) return
  saveTimer = window.setTimeout(() => {
    saveTimer = null
    try {
      const merged = readStored()
      for (const [key, spot] of spots) {
        merged.delete(key)
        merged.set(key, spot)
      }
      const entries = Object.fromEntries(merged)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
    } catch {
      // Quota or a private profile: the window still remembers in memory.
    }
  }, 400)
}

/** Only tests need this: a fresh window with an empty memory. */
export function resetScrollMemory(): void {
  spots.clear()
  stored = null
  if (saveTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(saveTimer)
    saveTimer = null
  }
}

/** The zoom the reader chose for one file; the file view's own scale, not the window's. */
const zooms = new Map<string, number>()

/** Remembers a file's zoom for this window; another file keeps its own. */
export function rememberZoom(key: string, zoom: number): void {
  if (!key) return
  zooms.set(key, zoom)
}

/** A file never zoomed opens at fit (1), not at whatever the last file used. */
export function recallZoom(key: string): number {
  return (key ? zooms.get(key) : undefined) ?? 1
}
