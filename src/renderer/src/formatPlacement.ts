/**
 * Where the note's format bar goes, in the sheet's own coordinates.
 *
 * Kept apart from the component so the rule can be checked without a browser:
 * neither the bar nor its colour panel may cover a word the reader selected.
 */

export interface FormatPlacement {
  /** The selection's end, in the sheet's own coordinates; the bar hangs off it. */
  x: number
  /** The selection's own box: the bar must not cover any of it. */
  top: number
  bottom: number
  /** The first and last line of the selected text, top to bottom. */
  from: number
  to: number
}

export interface BarMetrics {
  /** The button row's panel, padding included. */
  row: number
  /** The colour panel, padding included; zero when it is closed. */
  palette: number
  /** The air between the two panels. */
  gap: number
}

/** The button row's panel: --ctl-sm plus the panel's 3px padding on each side. */
export const BAR_HEIGHT = 32
/** The colour panel: an 18px dot plus its 4px padding. */
export const PALETTE_HEIGHT = 26
/** Between the row and the colours: one grid step. */
export const PANEL_GAP = 4
/** The bar's own two buttons; only used to keep it inside the sheet. */
export const BAR_WIDTH = 186
/** The gap kept between the bar and the selected line. */
export const BAR_GAP = 8
/** The least breathing room between a panel and the sheet's edge. */
const EDGE = 6

export interface BarPlacement {
  left: number
  /** The button row's own top. */
  top: number
  /** Which side of the row the colour panel hangs on. */
  palette: 'above' | 'below'
}

/**
 * The bar's place.
 *
 * The row prefers the space above the selected words, so the sentence the
 * reader is working in keeps its own lines below; only when the panel's top
 * edge — or the note's own title bar, `inset` — leaves no room does it go under
 * the last selected line.
 *
 * The colours hang off the row on the far side from the words, so the pair
 * grows away from the selection. When the row and its colours do not both fit
 * above, the pair moves under the selection instead of squeezing the colours
 * between the row and the words.
 *
 * Sideways the row hangs to the left of the selection's end, the direction
 * reading goes, clamped inside the sheet so an edge never pushes it out.
 */
export function barPosition(
  placement: FormatPlacement,
  bounds: { clientWidth: number; clientHeight: number } | null,
  metrics: BarMetrics = { row: BAR_HEIGHT, palette: 0, gap: PANEL_GAP },
  inset = EDGE
): BarPlacement {
  const width = bounds?.clientWidth ?? Number.POSITIVE_INFINITY
  const room = bounds?.clientHeight ?? Number.POSITIVE_INFINITY
  const minLeft = 8
  const maxLeft = Math.max(minLeft, width - 8 - BAR_WIDTH)
  const left = Math.min(Math.max(placement.x - BAR_WIDTH, minLeft), maxLeft)

  // What the pair needs on each side, the colours counted on that same side.
  const extra = metrics.palette > 0 ? metrics.gap + metrics.palette : 0
  const above = placement.from - BAR_GAP - metrics.row
  const below = placement.to + BAR_GAP
  const fitsAbove = above - extra >= inset
  const fitsBelow = below + metrics.row + extra <= room - EDGE

  if (fitsAbove) return { left, top: above, palette: 'above' }
  if (fitsBelow) return { left, top: below, palette: 'below' }
  // A sheet too short for either side: keep the words clear and let the
  // colours take the only room there is, under the row.
  return { left, top: Math.max(inset, above), palette: 'below' }
}
