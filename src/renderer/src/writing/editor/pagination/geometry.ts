/**
 * The page a paginated manuscript is drawn on, measured from the sheet.
 *
 * The numbers come from the sheet itself (`--sheet-ratio`, the printed margin,
 * the seam), not from a second copy of A4, so the screen's page is the paper the
 * exporters print. Everything is in *client* pixels: the paper may later be
 * zoomed (the navigation group puts a scale on the paper's ancestor), and a
 * measurement has to stay in the one coordinate space the browser reported.
 * `scale` is the one number that converts back to the CSS lengths the widget's
 * inline style is written in.
 */
import { PAGE_GAP_PX } from '../../pageLayout.ts'

export interface PageGeometry {
  /** Client px per CSS px: what a length written into a style is multiplied by. */
  scale: number
  /** The paper's width, in client px. The measure narrows with it. */
  width: number
  /** The printed top and bottom margins. */
  marginTop: number
  marginBottom: number
  /** What one page holds between its margins. */
  contentHeight: number
  /** A whole page: the content area and both printed margins. */
  pageHeight: number
  /** Bottom margin + seam + top margin: the least a break widget occupies. */
  gapHeight: number
  /** The seam between two sheets, alone. */
  seam: number
}

/**
 * The page's geometry, or null when the editor is not on a sheet.
 *
 * The page's height is A4's and does not follow the pane: a paper narrower than
 * A4 keeps the printed *height* while its measure narrows, so a page holds fewer
 * characters on a narrow window than the exporter prints there. That is the one
 * known difference between screen and paper, and it is the honest side to be on:
 * the page stays the size of a page, and a line breaks where the reader's own
 * column breaks it (`docs/model.md`, `pageLayout.ts`).
 */
export function geometryOf(page: HTMLElement): PageGeometry | null {
  const style = getComputedStyle(page)
  const rect = page.getBoundingClientRect()
  if (!(rect.width > 0)) return null
  const cssWidth = parseFloat(style.width)
  // Under a scale the computed width is the layout's own and the rect is the
  // painted one; their ratio is the only honest conversion between the two.
  const scale = cssWidth > 0 && Math.abs(cssWidth - rect.width) > 0.01 ? rect.width / cssWidth : 1
  const ratio = Number(style.getPropertyValue('--sheet-ratio')) || 297 / 210
  const marginTop = (parseFloat(style.paddingTop) || 0) * scale
  const marginBottom = (parseFloat(style.paddingBottom) || parseFloat(style.paddingTop) || 0) * scale
  // The sheet declares its own height (`--sheet-h`, the printed A4 page); the
  // width only changes the measure. A page that declares none falls back to
  // A4's ratio from its own width.
  const declared = parseFloat(style.minHeight)
  const pageHeight = declared > 0 ? declared * scale : rect.width * ratio
  return {
    scale: scale > 0 ? scale : 1,
    width: rect.width,
    marginTop,
    marginBottom,
    contentHeight: Math.max(1, pageHeight - marginTop - marginBottom),
    pageHeight,
    gapHeight: marginTop + PAGE_GAP_PX * scale + marginBottom,
    seam: PAGE_GAP_PX * scale
  }
}

/**
 * A value that changes exactly when the page's geometry does (resize, zoom).
 *
 * The width is part of it because the page's height is not: without the measure,
 * a window that got narrower would re-wrap every line and leave the old breaks
 * standing.
 */
export function geometrySignature(geometry: PageGeometry | null): string {
  if (!geometry) return ''
  return `${geometry.scale.toFixed(3)}|${geometry.width.toFixed(2)}|` +
    `${geometry.contentHeight.toFixed(2)}|${geometry.gapHeight.toFixed(2)}`
}
