import { IMAGE_MAX_BYTES, IMAGE_MAX_EDGE } from '../../shared/attachments.ts'
import type { DocRect } from '../../shared/types'

/**
 * Rectangles and capture sizes for PDF pages and raster images, all pure.
 *
 * A region aside stores a rect normalised to the displayed page or image, so a
 * window resize or a different reading width cannot move it. Screenshot sizes
 * are decided here too: the caller re-renders the page at `captureScale`, so it
 * gets a vector-clean crop instead of an upscaled canvas. The same functions
 * also serve image crops, where the "page" is the image's natural pixel size.
 */

/** The long edge a capture aims for, before the 2× floor and the pixel caps. */
export const CAPTURE_TARGET_EDGE = 1600
/** At least twice the CSS size: a page rendered at 1× upscaled is soft. */
export const CAPTURE_MIN_SCALE = 2
/** Beyond 8× a page adds bytes, not detail. */
export const CAPTURE_MAX_SCALE = 8
/** PDF canvas pixel ceiling; matches the page renderer's own bound. */
export const CAPTURE_MAX_PIXELS = 4_000_000
/** The long edge ceiling, shared with ordinary image attachments. */
export const CAPTURE_MAX_EDGE = IMAGE_MAX_EDGE
/** PNGs above this fall back to JPEG quality 0.85, then to a smaller size. */
export const CAPTURE_MAX_BYTES = IMAGE_MAX_BYTES
export const CAPTURE_JPEG_QUALITY = 0.85
export const CAPTURE_SHRINK = 0.75
/** A drag shorter than this in either direction is a click, not a frame. */
export const CAPTURE_MIN_DRAG = 4

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value))

const finite = (value: number, fallback = 0): number =>
  Number.isFinite(value) ? value : fallback

/**
 * A drag's two points as a normalised page rectangle.
 *
 * Points are CSS pixels with the origin at the displayed page's top-left, so
 * pdf.js's viewport (page rotation included) already did the hard part. Points
 * outside the page are clamped, both directions of drag give the same rect, and
 * a drag below `minPx` in either direction is not a frame at all.
 */
export function rectFromPoints(input: {
  start: Point
  end: Point
  page: Size
  minPx?: number
}): DocRect | undefined {
  const { page } = input
  const width = finite(page.width)
  const height = finite(page.height)
  if (!(width > 0) || !(height > 0)) return undefined
  const min = Math.max(1, input.minPx ?? CAPTURE_MIN_DRAG)
  const startX = clamp(finite(input.start.x), 0, width)
  const startY = clamp(finite(input.start.y), 0, height)
  const endX = clamp(finite(input.end.x), 0, width)
  const endY = clamp(finite(input.end.y), 0, height)
  const draggedX = Math.abs(endX - startX)
  const draggedY = Math.abs(endY - startY)
  if (draggedX < min || draggedY < min) return undefined
  return clampRect({
    x: Math.min(startX, endX) / width,
    y: Math.min(startY, endY) / height,
    width: draggedX / width,
    height: draggedY / height
  })
}

/** A rect kept inside 0–1; a value that is not a number reads as no width. */
export function clampRect(rect: DocRect): DocRect {
  const x = clamp(finite(rect?.x), 0, 1)
  const y = clamp(finite(rect?.y), 0, 1)
  const width = clamp(finite(rect?.width), 0, 1 - x)
  const height = clamp(finite(rect?.height), 0, 1 - y)
  return { x, y, width, height }
}

/**
 * The scale a capture should render at: target 1600px on the long edge, never
 * below 2×, never above 8×, then capped by the 2048px edge and the 4 MP area.
 * Caps win over the floor: a bigger canvas would be refused by the renderer.
 */
export function captureScale(input: Size): number {
  const width = Math.max(1, finite(input.width, 1))
  const height = Math.max(1, finite(input.height, 1))
  const longEdge = Math.max(width, height)
  let scale = CAPTURE_TARGET_EDGE / longEdge
  scale = Math.max(CAPTURE_MIN_SCALE, Math.min(CAPTURE_MAX_SCALE, scale))
  scale = Math.min(scale, CAPTURE_MAX_EDGE / longEdge)
  scale = Math.min(scale, Math.sqrt(CAPTURE_MAX_PIXELS / (width * height)))
  return Math.max(0.01, scale)
}

/** Canvas pixels for one capture, rounded and clamped to the rendered page. */
export function captureCanvasSize(input: { page: Size; scale: number }): Size {
  const scale = Math.max(0.01, finite(input.scale, 1))
  return {
    width: Math.max(1, Math.round(finite(input.page.width, 1) * scale)),
    height: Math.max(1, Math.round(finite(input.page.height, 1) * scale))
  }
}

/** The pixel rectangle a normalised rect covers in a rendered canvas or image. */
export function cropCanvasSize(input: { rect: DocRect; page: Size }): {
  x: number
  y: number
  width: number
  height: number
} {
  const pageWidth = Math.max(0, Math.round(finite(input.page.width)))
  const pageHeight = Math.max(0, Math.round(finite(input.page.height)))
  const rect = clampRect(input.rect)
  if (pageWidth === 0 || pageHeight === 0 || !(rect.width > 0) || !(rect.height > 0))
    return { x: 0, y: 0, width: 0, height: 0 }
  const x = clamp(Math.floor(rect.x * pageWidth), 0, pageWidth - 1)
  const y = clamp(Math.floor(rect.y * pageHeight), 0, pageHeight - 1)
  const right = clamp(Math.round((rect.x + rect.width) * pageWidth), x + 1, pageWidth)
  const bottom = clamp(Math.round((rect.y + rect.height) * pageHeight), y + 1, pageHeight)
  return { x, y, width: right - x, height: bottom - y }
}

/**
 * A normalized rect drawn on an unrotated page, moved into the displayed page's
 * orientation. pdf.js's viewport normally does this for us; the function is the
 * one place the rotation arithmetic lives, so a rect and the page it is drawn
 * on can never disagree about which way is up.
 */
export function rotateRect(rect: DocRect, rotation: 0 | 90 | 180 | 270): DocRect {
  const box = clampRect(rect)
  switch (rotation) {
    case 90:
      return { x: 1 - (box.y + box.height), y: box.x, width: box.height, height: box.width }
    case 180:
      return {
        x: 1 - (box.x + box.width),
        y: 1 - (box.y + box.height),
        width: box.width,
        height: box.height
      }
    case 270:
      return { x: box.y, y: 1 - (box.x + box.width), width: box.height, height: box.width }
    default:
      return box
  }
}

/** The displayed size of a page; 90° and 270° swap width and height. */
export function displaySize(input: Size & { rotation: 0 | 90 | 180 | 270 }): Size {
  const width = Math.max(0, finite(input.width))
  const height = Math.max(0, finite(input.height))
  return input.rotation === 90 || input.rotation === 270
    ? { width: height, height: width }
    : { width, height }
}

/**
 * What to try after a capture encode. Under the byte ceiling there is nothing
 * to do; a PNG over it becomes JPEG at quality 0.85; a JPEG still over it gets
 * smaller by 0.75 each attempt. One step per call, so the caller owns the loop
 * and can stop.
 */
export function captureRetry(input: {
  mime: string
  scale: number
  bytes: number
}): { mime: 'image/jpeg'; quality: number; scale: number } | undefined {
  if (!(input.bytes > CAPTURE_MAX_BYTES)) return undefined
  const scale = Math.max(0.01, finite(input.scale, 1))
  if (input.mime !== 'image/jpeg')
    return { mime: 'image/jpeg', quality: CAPTURE_JPEG_QUALITY, scale }
  return { mime: 'image/jpeg', quality: CAPTURE_JPEG_QUALITY, scale: scale * CAPTURE_SHRINK }
}
