/**
 * The page the editor draws, in the same numbers the exporters print.
 *
 * The renderer must not import a main-process module, so this is a mirror of
 * `src/main/writing/export/layout.ts`; `tests/writingPageLayout.test.mjs` reads
 * both and fails if a number drifts. The values are handed to CSS as custom
 * properties, so the paper, its margin and the manuscript head share one
 * geometry instead of each spelling 21cm / 2.5cm of its own.
 */

export const SHEET = {
  /** A4, as ISO 216 defines it. */
  widthMm: 210,
  heightMm: 297,
  /** 2.5 cm on every side, the exported page's margin. */
  marginCm: 2.5,
  /** Body text and line spacing, so the screen's measure matches the paper's. */
  bodySizePt: 12,
  lineSpacing: 1.5
} as const

/** The text column: A4's width less its two printed margins, in centimetres. */
export const TEXT_WIDTH_CM = SHEET.widthMm / 10 - SHEET.marginCm * 2

/**
 * The narrowest side margin.
 *
 * A pane narrower than A4 first eats the margins, keeping the printed measure
 * for as long as it can; only when the margin has come down to this floor does
 * the text column itself narrow.
 */
export const MIN_SIDE_MARGIN_PX = 24

/**
 * The page's side margin at the current sheet width, as CSS.
 *
 * On a full A4 sheet this is the printed 2.5cm. As the pane narrows the margin
 * is what gives way: the middle term is the space left over when the 16cm text
 * column is kept, so the measure stays put until the margin reaches 24px — and
 * only then does the column shrink. `100%` resolves against the box the margin
 * is used in (the sheet's inner width, which is the paper's and the head's), so
 * one expression serves both.
 */
export function sheetSideMargin(): string {
  return `clamp(${MIN_SIDE_MARGIN_PX}px, calc((min(100%, var(--sheet-w)) - var(--sheet-text)) / 2), var(--sheet-margin))`
}

/**
 * The narrowest sheet that is still a page.
 *
 * The printed measure is 16 cm, which a window column cannot always hold beside
 * a rail and a conversation. Below that the side margins give way first, and this
 * is where they stop being a page at all: the sheet's own floor, which the
 * window's other columns have to leave room for. The right column's clamp
 * reserves it (`Margin.tsx`); only a window too narrow for every column gets a
 * narrower sheet.
 */
export const MIN_SHEET_PX = 400

/** The scroller's padding around the sheet at its widest; reserved with it. */
export const SHEET_SIDE_PX = 28

const PX_PER_CM = 96 / 2.54

/**
 * The side margin the sheet uses at a given paper width, in CSS pixels.
 *
 * The CSS expression in `sheetSideMargin` is the one that styles the page; this
 * is the same arithmetic in numbers, so the floor and the full-width case can
 * be asserted without a browser.
 */
export function sideMarginPx(paperWidth: number): number {
  const wanted = (paperWidth - TEXT_WIDTH_CM * PX_PER_CM) / 2
  return Math.max(MIN_SIDE_MARGIN_PX, Math.min(SHEET.marginCm * PX_PER_CM, wanted))
}

/** The custom properties both the editor root and the manuscript head set. */
export function sheetStyle(): Record<string, string> {
  return {
    '--sheet-w': `${SHEET.widthMm}mm`,
    '--sheet-margin': `${SHEET.marginCm}cm`,
    '--sheet-text': `${TEXT_WIDTH_CM}cm`,
    '--sheet-pad': sheetSideMargin(),
    '--sheet-ratio': String(SHEET.heightMm / SHEET.widthMm),
    '--sheet-body': `${SHEET.bodySizePt}pt`,
    '--sheet-leading': String(SHEET.lineSpacing)
  }
}
