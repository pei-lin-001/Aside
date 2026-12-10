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
 * Where the panel appears when there is no pen to unfold from (the page was
 * not laid out yet). The gutter beside the reading column is the right home
 * when it can hold a real note — it never covers the text. Otherwise the panel
 * floats above the composer at the page's right edge, its bottom just above
 * where the launcher would be.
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

/**
 * What an opening sheet is placed against: the pen as it sits now and the size
 * the sheet wants. The size is the reader's own after they resized it, so a
 * fold and unfold never undoes a resize.
 */
export interface PanelOpening {
  launcher: LauncherPoint
  launcherSize: LauncherSize
  size: LauncherSize
  viewport: PanelViewport
  guard?: LauncherGuard | null
}

/**
 * Where a folded sheet unfolds from the pen: on the side of it with more room
 * on each axis, so the sheet never leans off the nearer window edge. The two
 * axes are chosen apart — a pen at the right edge opens left, a pen at the
 * bottom opens up — which is what makes the sheet feel like it grows out of
 * the pen rather than out of a remembered corner.
 *
 * The window's margin wins over the pen's side when both are impossible; the
 * macOS window controls are stepped around the same way the pen steps around
 * them.
 */
export function panelFromLauncher(opening: PanelOpening): PanelRect {
  const { launcher, launcherSize, viewport } = opening
  const margin = PANEL_MARGIN
  const launcherRight = launcher.x + launcherSize.width
  const launcherBottom = launcher.y + launcherSize.height
  const freeLeft = launcher.x - margin
  const freeRight = viewport.width - launcherRight - margin
  const freeTop = launcher.y - margin
  const freeBottom = viewport.height - launcherBottom - margin

  // Ties open right and down: the reading direction, and the pen's usual
  // home at the bottom right then unfolds up and to the left. A side that can
  // hold the whole sheet wins; when neither can, the sheet is centred on the
  // pen instead of being pushed against the window edge, because a sheet that
  // opens already pinned to an edge cannot be dragged away from it — which is
  // how a reader met a card that would not move down.
  const { width, height } = opening.size
  const right = launcherRight + PANEL_GAP
  const left = launcher.x - PANEL_GAP - width
  const down = launcherBottom + PANEL_GAP
  const up = launcher.y - PANEL_GAP - height
  const fitsRight = freeRight >= width
  const fitsLeft = freeLeft >= width
  const fitsDown = freeBottom >= height
  const fitsUp = freeTop >= height
  const x =
    fitsRight && fitsLeft
      ? freeRight >= freeLeft
        ? right
        : left
      : fitsRight
        ? right
        : fitsLeft
          ? left
          : launcher.x + launcherSize.width / 2 - width / 2
  const y =
    fitsDown && fitsUp
      ? freeBottom >= freeTop
        ? down
        : up
      : fitsDown
        ? down
        : fitsUp
          ? up
          : launcher.y + launcherSize.height / 2 - height / 2

  let rect = clampPanel({ x, y, ...opening.size }, viewport)
  const guard = opening.guard
  if (guard && overlaps(rect, guard)) {
    const beside = Math.round(guard.x + guard.width + margin)
    const under = Math.round(guard.y + guard.height + margin)
    if (beside + rect.width <= viewport.width - margin) rect = { ...rect, x: beside }
    else if (under + rect.height <= viewport.height - margin) rect = { ...rect, y: under }
    // A window too small for either step still keeps the sheet on screen; the
    // margin is the promise that matters then.
    else rect = clampPanel({ ...rect, x: beside, y: under }, viewport)
  }
  return rect
}

export interface LauncherPoint {
  x: number
  y: number
}

/**
 * Which corner of a placed sheet the pen sits nearest, as a `transform-origin`
 * token pair. The sheet unfolds from there, so the entrance comes out of the
 * button instead of out of the middle of the window.
 *
 * Pure: it only compares the pen's distance to the two edges of the sheet.
 */
export function unfoldOrigin(
  rect: PanelRect,
  launcher: LauncherPoint,
  launcherSize: LauncherSize
): { x: number; y: number } {
  const centreX = launcher.x + launcherSize.width / 2
  const centreY = launcher.y + launcherSize.height / 2
  return {
    x: centreX < rect.x + rect.width / 2 ? 0 : 100,
    y: centreY < rect.y + rect.height / 2 ? 0 : 100
  }
}

export interface LauncherSize {
  width: number
  height: number
}

/** The quiet space the free launcher keeps from every window edge. */
export const LAUNCHER_MARGIN = 8
/** How far a press may travel before it counts as a drag, not a click. */
export const LAUNCHER_DRAG_THRESHOLD = 4

/** A viewport box the launcher must not cover, such as the window controls. */
export interface LauncherGuard {
  x: number
  y: number
  width: number
  height: number
}

/** Distance, not axis travel: a slow diagonal is still a drag. */
export const launcherDragged = (dx: number, dy: number): boolean =>
  Math.hypot(dx, dy) > LAUNCHER_DRAG_THRESHOLD

const overlaps = (a: LauncherGuard, b: LauncherGuard): boolean =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

/**
 * A free launcher inside the window. When it would land on the window
 * controls it steps to their right, or below them when the window is too
 * narrow; a window smaller than the guard cannot satisfy both, so the margin
 * wins there.
 */
export function clampLauncher(
  point: LauncherPoint,
  size: LauncherSize,
  viewport: PanelViewport,
  guard?: LauncherGuard | null
): LauncherPoint {
  const margin = LAUNCHER_MARGIN
  const maxX = Math.max(margin, viewport.width - margin - size.width)
  const maxY = Math.max(margin, viewport.height - margin - size.height)
  let x = Math.round(clamp(point.x, margin, maxX))
  let y = Math.round(clamp(point.y, margin, maxY))

  const box = { x, y, width: size.width, height: size.height }
  if (guard && overlaps(box, guard)) {
    const right = Math.round(guard.x + guard.width + margin)
    const below = Math.round(guard.y + guard.height + margin)
    if (right <= maxX) x = right
    else if (below <= maxY) y = below
  }
  return { x, y }
}

/**
 * How a free launcher remembers its place: the distance to the nearest window
 * edge on each axis. A pen parked at the bottom right stays there when the
 * window grows, and a window that shrinks only moves it as far as it must.
 */
export interface LauncherSpot {
  h: 'left' | 'right'
  v: 'top' | 'bottom'
  dx: number
  dy: number
}

export function launcherSpot(
  point: LauncherPoint,
  size: LauncherSize,
  viewport: PanelViewport
): LauncherSpot {
  const right = viewport.width - (point.x + size.width)
  const bottom = viewport.height - (point.y + size.height)
  return {
    h: point.x <= right ? 'left' : 'right',
    v: point.y <= bottom ? 'top' : 'bottom',
    dx: Math.round(point.x <= right ? point.x : right),
    dy: Math.round(point.y <= bottom ? point.y : bottom)
  }
}

/** A remembered place read against today's window, kept on screen. */
export function placeLauncher(
  spot: LauncherSpot,
  size: LauncherSize,
  viewport: PanelViewport,
  guard?: LauncherGuard | null
): LauncherPoint {
  return clampLauncher(
    {
      x: spot.h === 'left' ? spot.dx : viewport.width - size.width - spot.dx,
      y: spot.v === 'top' ? spot.dy : viewport.height - size.height - spot.dy
    },
    size,
    viewport,
    guard
  )
}

/** Geometry read back from localStorage: junk falls back to the default place. */
export function sanitizeLauncherSpot(raw: unknown): LauncherSpot | null {
  if (!raw || typeof raw !== 'object') return null
  const { h, v, dx, dy } = raw as Record<string, unknown>
  if (h !== 'left' && h !== 'right') return null
  if (v !== 'top' && v !== 'bottom') return null
  if (typeof dx !== 'number' || typeof dy !== 'number') return null
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || dx < 0 || dy < 0) return null
  return { h, v, dx, dy }
}

export function parseLauncherSpot(raw: string | null): LauncherSpot | null {
  if (!raw) return null
  try {
    return sanitizeLauncherSpot(JSON.parse(raw))
  } catch {
    return null
  }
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
