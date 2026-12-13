/**
 * The left rail's width, as pure rules.
 *
 * The numbers live here rather than in the component so the store, the drag
 * handle, the auto-fold in Margin and the tests all agree: the rail may be
 * 200–400px wide, the window must keep MIN_PAGE for the page (and the right
 * column, when it is open), and a release left of the collapse line folds the
 * rail instead of leaving it unusable.
 *
 * Pure: no DOM. The caller passes the storage it read and the window size it
 * measured; the store and the handle read those from `window`.
 */
import { MIN_FIT_ZOOM, SHEET } from './writing/pageLayout.ts'

export const RAIL_WIDTH_KEY = 'railWidth'
export const RAIL_MIN = 200
export const RAIL_MAX = 400
export const RAIL_DEFAULT = 220
/** The centre column's readable floor, shared with the right pane. */
export const MIN_PAGE = 520
/** The A4 paper's layout width, in CSS px (96dpi), before its desk. */
const A4 = (SHEET.widthMm / 25.4) * 96

/**
 * The middle column a manuscript needs at the smallest fitted scale.
 *
 * `column` is the sheet's layout width (paper plus the desk beside it) and
 * `inset` the scroller's own side padding, both measured by the caller: the
 * page is painted at `MIN_FIT_ZOOM`, so the column it needs on screen is
 * `MIN_FIT_ZOOM * column`, and the pane also has to hold the padding.
 */
export function manuscriptPage(column: number, inset: number): number {
  return Math.ceil(MIN_FIT_ZOOM * column + inset)
}

/** Before a sheet has measured itself: the widest desk and note lane. */
export const MANUSCRIPT_PAGE = manuscriptPage(A4 + 2 * 28, 2 * 28 + 40)
/** 60px left of the minimum: the macOS sidebar's "this is a fold" gesture. */
export const RAIL_COLLAPSE_X = RAIL_MIN - 60

/** The widest the rail may be with this window and right column. Never below MIN. */
export function maxRailWidth(windowWidth: number, rightWidth = 0): number {
  const fits = windowWidth - rightWidth - MIN_PAGE
  return Math.max(RAIL_MIN, Math.min(RAIL_MAX, fits))
}

/** A width the rail can actually take: stored or dragged, clamped both ends. */
export function clampRailWidth(value: number, windowWidth: number, rightWidth = 0): number {
  const width = Number.isFinite(value) ? Math.round(value) : RAIL_DEFAULT
  return Math.min(Math.max(width, RAIL_MIN), maxRailWidth(windowWidth, rightWidth))
}

/** The stored width, or the default when there is none or it is not a number. */
export function readRailWidth(
  storage: Pick<Storage, 'getItem'> | null | undefined
): number {
  try {
    const stored = Number.parseFloat(storage?.getItem(RAIL_WIDTH_KEY) ?? '')
    return Number.isFinite(stored) ? stored : RAIL_DEFAULT
  } catch {
    // A storage that refuses to be read still opens the rail at its default.
    return RAIL_DEFAULT
  }
}

/** A release this far left of the rail's right edge means "fold it". */
export function collapsesRail(pointerX: number): boolean {
  return pointerX < RAIL_COLLAPSE_X
}
