/**
 * Where the note card may sit without covering the page.
 *
 * The main column is centred in the pane, so what is left beside it is a
 * gutter: wide enough on a large window with the rail folded, a sliver once
 * the branch pane opens. The decision is a pure function of what the DOM
 * measured, so the thresholds below are the whole rule.
 */

/** The jump rail: 22px wide, 12px off the pane's edge. */
export const RAIL_SPACE = 34
/** Between the card and the rail. */
export const RAIL_GAP = 8
/** Between the text column and a card that sits beside it. */
export const COLUMN_GAP = 10
/** The narrowest card still worth putting beside the text. */
export const DOCK_MIN = 300
/** A docked card stops widening here; more gutter stays empty. */
export const DOCK_MAX = 340
/** Floating, the card is narrower: it is an interruption, not a column. */
export const FLOAT_WIDTH = 280
/** The launcher and the space the card leaves for it. */
export const LAUNCHER_SPACE = 52

export interface NoteMetrics {
  /** Width of the main pane (`.page`). */
  paneWidth: number
  /** Free space between the text column's right edge and the pane's right edge. */
  gutter: number
  /** Height of the reading area, from below the head to above the composer. */
  frameHeight: number
}

export interface NoteLayout {
  /** `dock` sits in the gutter; `float` lies over the text. */
  mode: 'dock' | 'float'
  /** Card width in px. */
  width: number
  /** From the pane's right edge to the card's right edge. */
  inset: number
  /** The card's tallest height in px; 0 before the pane has been measured. */
  maxHeight: number
}

/**
 * Docking needs the gutter to hold the rail, the two gaps and a readable card.
 * With the constants above that is 42 + 10 + 300 = 352px of gutter; anything
 * narrower floats, since a 280px card over the prose is better than a 200px one
 * beside it.
 */
export function noteLayout({ paneWidth, gutter, frameHeight }: NoteMetrics): NoteLayout {
  const inset = RAIL_SPACE + RAIL_GAP
  const room = gutter - inset - COLUMN_GAP
  const mode = room >= DOCK_MIN ? 'dock' : 'float'
  const width =
    mode === 'dock'
      ? Math.min(DOCK_MAX, room)
      : Math.min(FLOAT_WIDTH, Math.max(0, paneWidth - inset * 2))
  // The card may take up to 60% of the reading area; the rest stays page.
  const maxHeight =
    frameHeight > 0
      ? Math.max(0, Math.min(frameHeight * 0.6, frameHeight - LAUNCHER_SPACE))
      : 0
  return { mode, width, inset, maxHeight }
}

/** Layout comparison, so a measurement that changed nothing does not re-render. */
export const sameLayout = (a: NoteLayout | null, b: NoteLayout): boolean =>
  a !== null &&
  a.mode === b.mode &&
  a.width === b.width &&
  a.inset === b.inset &&
  a.maxHeight === b.maxHeight
