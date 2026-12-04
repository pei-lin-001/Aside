/**
 * The page a paginated manuscript is drawn on, measured from the sheet.
 *
 * The numbers come from the sheet itself (`--sheet-ratio`, the printed margin,
 * the seam), not from a second copy of A4, and the sheet's size is the paper's,
 * not the pane's (`editor.css`: 210mm wide at every window width), so the screen's
 * page is the paper the exporters print. Everything is in *client* pixels: the
 * paper may be zoomed to fit a narrow pane (the navigation group puts a scale on
 * the paper's ancestor), and a measurement has to stay in the one coordinate
 * space the browser reported. `scale` is the one number that converts back to the
 * CSS lengths the widget's inline style is written in.
 */
import { PAGE_GAP_PX } from '../../pageLayout.ts'

export interface PageGeometry {
  /**
   * Client px per layout px: what the browser paints one CSS pixel at.
   *
   * The page may be zoomed to fit a narrow pane (the navigation group scales the
   * sheet with a transform), so a box read off the DOM is in painted pixels. Every
   * length in this interface is in *layout* pixels, the ones the export prints;
   * `scale` is the only number that converts a client measurement back.
   */
  scale: number
  /** The printed top and bottom margins, in layout px. */
  marginTop: number
  marginBottom: number
  /** What one page holds between its margins, in layout px. */
  contentHeight: number
  /** A whole page: the content area and both printed margins, in layout px. */
  pageHeight: number
  /** Bottom margin + seam + top margin: the least a break widget occupies. */
  gapHeight: number
  /** The seam between two sheets, alone. */
  seam: number
}

/**
 * The page's geometry, or null when the editor is not on a sheet.
 *
 * The page's width, height and measure are the printed ones at every window
 * width — a pane narrower than A4 does not narrow the paper (the navigation
 * group's fit-to-width zoom is what makes it fit) — so a line breaks and a page
 * ends on screen where they do on paper.
 *
 * Every length here is a *layout* length: the zoom's transform is reported in
 * `scale` and nowhere else, so a page holds the same number of lines at 67% and
 * at 150%. Reading the painted box instead made a page's content height wobble
 * by the transform's rounding, and the line that sat exactly at the page's foot
 * moved to the next page at one zoom level and not at another.
 */
export function geometryOf(page: HTMLElement): PageGeometry | null {
  const style = getComputedStyle(page)
  const rect = page.getBoundingClientRect()
  if (!(rect.width > 0)) return null
  // The computed width is the layout's own and the rect is the painted one;
  // their ratio is the only honest conversion between the two, and it holds
  // however the zoom got there (a transform on the sheet, a zoom above it).
  const cssWidth = parseFloat(style.width)
  const scale = cssWidth > 0 ? rect.width / cssWidth : 1
  const ratio = Number(style.getPropertyValue('--sheet-ratio')) || 297 / 210
  // Read from the style, not from the box: these are the numbers the CSS
  // declares, in layout px, and they do not move with the zoom.
  const marginTop = parseFloat(style.paddingTop) || 0
  const marginBottom = parseFloat(style.paddingBottom) || marginTop
  // The sheet declares its own height (`--sheet-h`, the printed A4 page); the
  // width only changes the measure. A page that declares none falls back to
  // A4's ratio from its own width.
  const declared = parseFloat(style.minHeight)
  const pageHeight = declared > 0 ? declared : cssWidth * ratio
  return {
    scale: scale > 0 ? scale : 1,
    marginTop,
    marginBottom,
    contentHeight: Math.max(1, pageHeight - marginTop - marginBottom),
    pageHeight,
    gapHeight: marginTop + PAGE_GAP_PX + marginBottom,
    seam: PAGE_GAP_PX
  }
}

/**
 * A value that changes exactly when the page's geometry does.
 *
 * The zoom is not part of it: every length the page is laid out on is a layout
 * length, so a reader zooming the paper cannot move a break and must not cause
 * a re-measure. A resize does not change it either — the paper is the printed
 * A4 at every window width.
 */
export function geometrySignature(geometry: PageGeometry | null): string {
  if (!geometry) return ''
  return `${geometry.contentHeight.toFixed(2)}|${geometry.gapHeight.toFixed(2)}`
}
