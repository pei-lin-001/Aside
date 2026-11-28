/**
 * Where the notebook panel sits and how big it may be.
 *
 * The panel belongs to the window, not to a pane: it can be dragged anywhere,
 * resized from its edges, and is put back inside the window whenever that
 * window changes. Everything here is pure, so the placement and clamping rules
 * can be tested without a DOM.
 */

export interface PanelRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PanelViewport {
  width: number
  height: number
}

export type PanelEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** The quiet space the panel keeps from every window edge. */
export const PANEL_MARGIN = 12
/** Between the reading column and a panel that sits beside it. */
export const PANEL_GAP = 12
/** The jump rail at the pane's right edge: 12px off, 22px wide. */
export const RAIL_SPACE = 34
/** Below this the panel stops being a notebook and becomes a strip. */
export const PANEL_MIN_WIDTH = 320
export const PANEL_MIN_HEIGHT = 380
/** The size a first opening asks for; it shrinks to fit the window. */
export const PANEL_WIDTH = 400
export const PANEL_HEIGHT = 560
/** The launcher above the composer, plus the air a panel leaves it. */
export const LAUNCHER_SPACE = 38
/** Right inset of a floating panel: clear of the rail and the scrollbar under it. */
export const FLOAT_INSET = RAIL_SPACE + PANEL_GAP

const clamp = (value: number, low: number, high: number): number =>
  high < low ? low : Math.min(Math.max(value, low), high)

export const sameRect = (a: PanelRect, b: PanelRect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/**
 * The largest rect the window can hold, or the same rect when it already is.
 * Applied after every drag, resize and window change; it is the only place
 * that knows the minimum size and the margin.
 */
export function clampPanel(rect: PanelRect, viewport: PanelViewport): PanelRect {
  const margin = PANEL_MARGIN
  const roomWidth = Math.max(0, viewport.width - margin * 2)
  const roomHeight = Math.max(0, viewport.height - margin * 2)
  const width = clamp(rect.width, Math.min(PANEL_MIN_WIDTH, roomWidth), roomWidth)
  const height = clamp(rect.height, Math.min(PANEL_MIN_HEIGHT, roomHeight), roomHeight)
  return {
    x: Math.round(clamp(rect.x, margin, Math.max(margin, viewport.width - margin - width))),
    y: Math.round(clamp(rect.y, margin, Math.max(margin, viewport.height - margin - height))),
    width: Math.round(width),
    height: Math.round(height)
  }
}

/** The panel moved by a drag, kept inside the window. */
export function movePanel(
  start: PanelRect,
  dx: number,
  dy: number,
  viewport: PanelViewport
): PanelRect {
  return clampPanel({ ...start, x: start.x + dx, y: start.y + dy }, viewport)
}

/**
 * The panel resized from one edge or corner. The opposite edge stays where it
 * is; the moving edge stops at the minimum size and at the window margin.
 */
export function resizePanel(
  start: PanelRect,
  edge: PanelEdge,
  dx: number,
  dy: number,
  viewport: PanelViewport
): PanelRect {
  const margin = PANEL_MARGIN
  const roomWidth = Math.max(0, viewport.width - margin * 2)
  const roomHeight = Math.max(0, viewport.height - margin * 2)
  const minWidth = Math.min(PANEL_MIN_WIDTH, roomWidth)
  const minHeight = Math.min(PANEL_MIN_HEIGHT, roomHeight)
  let left = start.x
  let right = start.x + start.width
  let top = start.y
  let bottom = start.y + start.height

  if (edge.includes('w')) left = clamp(start.x + dx, margin, right - minWidth)
  if (edge.includes('e')) right = clamp(start.x + start.width + dx, left + minWidth, margin + roomWidth)
  if (edge.includes('n')) top = clamp(start.y + dy, margin, bottom - minHeight)
  if (edge.includes('s')) bottom = clamp(start.y + start.height + dy, top + minHeight, margin + roomHeight)

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top)
  }
}

export interface PanelMetrics {
  viewport: PanelViewport
  /** Right edge of the main pane, in viewport coordinates. */
  pageRight: number
  /** Right edge of the reading column; the gutter starts here. */
  columnRight: number
  /** Top of the reading area, below the page head. */
  frameTop: number
  /** Top of the composer band; the panel's float sits above it. */
  composerTop: number
}

/**
 * The first place the panel appears in. The gutter beside the reading column
 * is the right home when it can hold a real note — it never covers the text.
 * Otherwise the panel floats above the composer at the page's right edge, its
 * bottom just above the launcher that opened it.
 *
 * Either way the panel keeps clear of the jump rail at the pane's edge: the
 * rail is the reader's way through the round, and a default that hid it would
 * take away more than the panel gives.
 */
export function defaultPanel(metrics: PanelMetrics): PanelRect {
  const { viewport } = metrics
  const margin = PANEL_MARGIN
  const room = Math.max(0, metrics.pageRight - metrics.columnRight - RAIL_SPACE - PANEL_GAP)

  if (room >= PANEL_MIN_WIDTH) {
    const top = metrics.frameTop + PANEL_GAP
    const width = Math.min(PANEL_WIDTH, room)
    // Never taller than the writing area above the composer; a first sheet that
    // covered the box being typed in would be in the way from the start.
    const height = Math.min(PANEL_HEIGHT, Math.max(0, metrics.composerTop - PANEL_GAP - top))
    return clampPanel({ x: metrics.columnRight + PANEL_GAP, y: top, width, height }, viewport)
  }

  const bottom = metrics.composerTop - PANEL_GAP - LAUNCHER_SPACE
  const width = Math.min(PANEL_WIDTH, Math.max(0, viewport.width - margin * 2))
  const height = Math.min(PANEL_HEIGHT, Math.max(0, bottom - margin))
  return clampPanel(
    { x: metrics.pageRight - FLOAT_INSET - width, y: bottom - height, width, height },
    viewport
  )
}

/** Geometry read back from localStorage: junk falls back to the default place. */
export function sanitizePanelRect(raw: unknown): PanelRect | null {
  if (!raw || typeof raw !== 'object') return null
  const { x, y, width, height } = raw as Record<string, unknown>
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  )
    return null
  return { x, y, width, height }
}
