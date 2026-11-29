/**
 * Where a PDF anchor sits on the page, for the brief wash after a jump.
 *
 * A region already carries its rectangle. A text anchor carries offsets into
 * the page text, the same text `buildPageText` makes from pdf.js items, so the
 * rects are the items the range falls in, cut proportionally when the range
 * starts or ends inside one item. Pure: the view supplies the page's items and
 * viewport, and gets boxes in the page's own CSS pixels back.
 */

import type { DocLocator } from '../../shared/types'
import { resolvePdfTextAnchor } from './pdfAnchor.ts'
import { buildPageText, type TextItem } from './pdfText.ts'

export interface PdfRect {
  left: number
  top: number
  width: number
  height: number
}

/** The part of a pdf.js text item this module measures. */
export interface PdfTextBox extends TextItem {
  transform?: readonly number[]
  width?: number
  height?: number
}

export type PdfMatrix = readonly [number, number, number, number, number, number]

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** Keep sub-pixel arithmetic out of the DOM style strings. */
const round = (value: number): number => Math.round(value * 1000) / 1000

/** pdf.js `Util.transform`, the 2-D affine product used by its text layer. */
export function multiply(m1: PdfMatrix, m2: PdfMatrix): PdfMatrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ]
}

function matrix(value: readonly number[] | undefined): PdfMatrix | undefined {
  if (!value || value.length < 6 || !value.slice(0, 6).every(finite)) return undefined
  const [a, b, c, d, e, f] = value
  return [a, b, c, d, e, f]
}

/** Combine boxes that sit on one line, so one sentence is not dozens of pieces. */
export function mergeRects(rects: readonly PdfRect[]): PdfRect[] {
  const left = rects
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .sort((a, b) => a.top - b.top || a.left - b.left)
  const out: PdfRect[] = []
  for (const rect of left) {
    const last = out.at(-1)
    if (last) {
      const overlap =
        Math.min(last.top + last.height, rect.top + rect.height) - Math.max(last.top, rect.top)
      const gap = rect.left - (last.left + last.width)
      if (overlap > Math.min(last.height, rect.height) * 0.5 && gap <= 3) {
        const right = Math.max(last.left + last.width, rect.left + rect.width)
        const top = Math.min(last.top, rect.top)
        const bottom = Math.max(last.top + last.height, rect.top + rect.height)
        out[out.length - 1] = { left: last.left, top, width: right - last.left, height: bottom - top }
        continue
      }
    }
    out.push(rect)
  }
  return out
}

/**
 * The boxes to paint for a PDF jump, in page CSS pixels.
 *
 * `undefined` means there is no box to draw — the page is gone, the text is no
 * longer there, or the text has not been extracted — and the caller falls back
 * to washing the whole page.
 */
export function pdfJumpRects(input: {
  locator: Extract<DocLocator, { kind: 'pdfText' | 'pdfRegion' }>
  pageCount: number
  width: number
  height: number
  /** The page's text items, when the anchor is a text anchor. */
  items?: readonly PdfTextBox[]
  /** pdf.js's viewport transform for the displayed page width. */
  viewport?: PdfMatrix
}): PdfRect[] | undefined {
  const { locator, pageCount, width, height } = input
  if (!finite(width) || !finite(height) || width <= 0 || height <= 0) return undefined
  if (!Number.isInteger(locator.page) || locator.page < 1 || locator.page > pageCount)
    return undefined

  if (locator.kind === 'pdfRegion') {
    const rect = locator.rect
    if (![rect.x, rect.y, rect.width, rect.height].every(finite)) return undefined
    if (rect.width <= 0 || rect.height <= 0) return undefined
    return [
      {
        left: rect.x * width,
        top: rect.y * height,
        width: rect.width * width,
        height: rect.height * height
      }
    ]
  }

  const all = input.items ?? []
  const items = all.filter((item) => typeof item.str === 'string')
  const pageText = buildPageText(items)
  if (!pageText.text) return undefined
  const found = resolvePdfTextAnchor(locator, pageText, pageCount)
  if (!found.range) return undefined
  const viewport = input.viewport
  if (!viewport) return undefined
  const scale = Math.hypot(viewport[0], viewport[1])
  if (!(scale > 0)) return undefined

  const rects: PdfRect[] = []
  const { start, end } = found.range
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const text = pageText.items[index] ?? ''
    const itemStart = pageText.starts[index]
    if (text === '' || itemStart === undefined) continue
    const itemEnd = itemStart + text.length
    if (end <= itemStart || start >= itemEnd) continue
    const transform = matrix(item.transform)
    if (!transform || !finite(item.width)) continue
    const tx = multiply(viewport, transform)
    const fontHeight = Math.hypot(tx[2], tx[3])
    const itemWidth = item.width * scale
    if (!(fontHeight > 0) || !(itemWidth > 0)) continue
    const from = Math.max(start, itemStart) - itemStart
    const to = Math.min(end, itemEnd) - itemStart
    if (to <= from) continue
    const first = from / text.length
    const last = to / text.length
    const left = tx[4] + itemWidth * first
    // The item's baseline is at tx[5]; its glyphs sit above it by their height.
    const top = tx[5] - fontHeight
    rects.push({
      left: round(left),
      top: round(top),
      width: round(itemWidth * (last - first)),
      height: round(fontHeight)
    })
  }
  const merged = mergeRects(rects)
  return merged.length ? merged : undefined
}
