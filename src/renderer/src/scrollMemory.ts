/**
 * Where a pane was left, so going back to it lands there again.
 *
 * Module-level and never persisted: this is a way back inside one window, not
 * part of the conversation. A conversation is remembered per session and
 * thread, a document by its key: the same pane can be built again from another
 * view, and only the key says it is the same place.
 */
export interface ScrollSpot {
  /** `scrollTop` when the reader left. */
  top: number
  /** The pane was at its tail then; the offset is not what to restore. */
  atBottom: boolean
}

/** How close to the tail still counts as reading the tail. */
export const NEAR_TAIL = 96

const spots = new Map<string, ScrollSpot>()

/** The latest position of one pane; a newer read replaces an older one. */
export function rememberScroll(key: string, spot: ScrollSpot): void {
  if (!key) return
  spots.set(key, { top: Math.max(0, spot.top), atBottom: spot.atBottom })
}

export function recallScroll(key: string): ScrollSpot | undefined {
  return key ? spots.get(key) : undefined
}

/**
 * Where a recorded place starts again.
 *
 * A spot at the tail resumes following; one in the middle is restored and
 * stops following, so the reader reads on from where they left. Heights settle
 * after the pane is built, so a spot past the new end is clamped to it.
 *
 * Only a recorded place is passed here: with no record the caller opens the
 * pane exactly as it opens today, and nothing is scrolled or assumed.
 */
export function restoreTop(
  spot: ScrollSpot,
  max: number
): { top: number; stick: boolean } {
  const end = Math.max(0, max)
  if (spot.atBottom) return { top: end, stick: true }
  return { top: Math.min(Math.max(0, spot.top), end), stick: false }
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
