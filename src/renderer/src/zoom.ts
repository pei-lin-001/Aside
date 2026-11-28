/**
 * Zoom for the file reader: the stops, the pinch factor, and the arithmetic
 * that keeps the document point under the reader's eye still.
 *
 * Zoom is relative to fit-width: 1 is the width a page (or an image) has when
 * it fits the reading column, and the view derives every size from that width
 * times this number. The arithmetic is pure so the keyboard, the header and the
 * trackpad all step through the same stops and the same anchor.
 */

/** The discrete stops ⌘= / ⌘- / ⌘0 and the header buttons move through. */
export const ZOOM_STOPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4] as const
export const ZOOM_MIN = ZOOM_STOPS[0]
export const ZOOM_MAX = ZOOM_STOPS[ZOOM_STOPS.length - 1]

/** A stop is a stop even after a continuous pinch landed next to it. */
const EPSILON = 1e-6

/** How far one ctrl+wheel event moves the zoom, before its own clamp. */
export const PINCH_RATE = 0.002
/** One event is never a jump; a wheel notch and a trackpad feel the same. */
const PINCH_MAX = 1.25
const PINCH_MIN = 0.8

export interface ZoomPoint {
  x: number
  y: number
}

/**
 * What the file's header drives: the same stops as the keys. `jump` exists
 * only for a PDF, whose head shows a page number. The view owns the anchor
 * and the scroll; the header only names the action.
 */
export interface ZoomControl {
  step: (direction: 1 | -1) => void
  fit: () => void
  jump?: (page: number) => void
}

const finite = (value: number, fallback = 0): number =>
  Number.isFinite(value) ? value : fallback

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value))
}

/** The next stop above `zoom`; an existing stop moves one whole stop. */
export function zoomIn(zoom: number): number {
  const current = clampZoom(zoom)
  for (const stop of ZOOM_STOPS) if (stop > current + EPSILON) return stop
  return ZOOM_MAX
}

/** The next stop below `zoom`; an existing stop moves one whole stop. */
export function zoomOut(zoom: number): number {
  const current = clampZoom(zoom)
  for (let index = ZOOM_STOPS.length - 1; index >= 0; index -= 1) {
    const stop = ZOOM_STOPS[index]
    if (stop < current - EPSILON) return stop
  }
  return ZOOM_MIN
}

/** The label the head shows: fit is 100. */
export function zoomPercent(zoom: number): number {
  return Math.round(clampZoom(zoom) * 100)
}

/**
 * The zoom after one ctrl+wheel pinch event. `deltaMode` is the DOM's line /
 * page unit, normalised so a notch on a mouse wheel and a trackpad pinch move
 * by comparable amounts.
 */
export function pinchZoom(zoom: number, deltaY: number, deltaMode = 0): number {
  const delta =
    deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY
  const factor = Math.min(PINCH_MAX, Math.max(PINCH_MIN, Math.exp(-finite(delta) * PINCH_RATE)))
  return clampZoom(zoom * factor)
}

/**
 * The content point under the cursor once the preview transform is undone.
 *
 * `at` is the cursor from the content's *untransformed* top-left, while
 * `origin`/`scale` describe the transform currently applied. The result is the
 * transform origin that keeps the same document point under the cursor when
 * the scale changes again.
 */
export function untransformPoint(input: {
  at: ZoomPoint
  origin: ZoomPoint
  scale: number
}): ZoomPoint {
  const scale = input.scale > 0 && Number.isFinite(input.scale) ? input.scale : 1
  return {
    x: input.origin.x + (input.at.x - input.origin.x) / scale,
    y: input.origin.y + (input.at.y - input.origin.y) / scale
  }
}

/**
 * Scroll offsets that put `inside` (a document point, in the content's own
 * pixels) under `point` (the reader's eye, from the scroller's top-left).
 * `origin` is the content's top-left in the scrollable area, so a centred page
 * and an overflowing one use the same formula. Left and top never go negative;
 * the upper end is the browser's to clamp.
 */
export function anchorScroll(input: {
  point: ZoomPoint
  origin: ZoomPoint
  inside: ZoomPoint
}): ZoomPoint {
  return {
    x: Math.max(0, finite(input.origin.x) + finite(input.inside.x) - finite(input.point.x)),
    y: Math.max(0, finite(input.origin.y) + finite(input.inside.y) - finite(input.point.y))
  }
}

/**
 * The page's left edge inside the scroll content, in content pixels.
 *
 * The page is centred on the reading column while it fits: the column's centre
 * is the scroll content's centre, so the page's left is `(content - page) / 2`.
 * Once the page outgrows the scroll content (the pane less its own padding) it
 * would get a negative left, which a scroll container cannot reach; clamp it to
 * 0 instead. The page then keeps its left edge at the content's edge (the
 * container's own padding stays outside) and all extra width overflows to the
 * right, where the scroll can reach it.
 *
 * The result is continuous at both the column width and the content width, and
 * `padLeft + pageOrigin` is the page's left in viewport coordinates when
 * `scrollLeft` is 0.
 */
export function pageOrigin(input: { contentWidth: number; pageWidth: number }): number {
  const content = Math.max(0, finite(input.contentWidth))
  const page = Math.max(0, finite(input.pageWidth))
  return Math.max(0, (content - page) / 2)
}
