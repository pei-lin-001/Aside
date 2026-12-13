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

/**
 * The smallest an `auto` sheet is painted.
 *
 * A pane narrower than 75% of the page keeps a page at 75% and scrolls sideways:
 * a line of 12pt prose at 56% is 9px, which is not something a reader can write
 * a proposal at. The left rail folds first (Margin's auto-fold), and only when
 * it is gone and the page still does not fit does the sheet overflow the pane.
 */
export const MIN_FIT_ZOOM = 0.75

/** The text column: A4's width less its two printed margins, in centimetres. */
export const TEXT_WIDTH_CM = SHEET.widthMm / 10 - SHEET.marginCm * 2

/**
 * The narrowest side margin the head row keeps.
 *
 * The paper is A4 at every window width and always keeps the printed margin
 * (`editor.css`). The page *head* is the row that gives way when the column is
 * narrower than the measure: its margins shrink, keeping its words on the same
 * column as the paper's, down to this floor.
 */
export const MIN_SIDE_MARGIN_PX = 24

/**
 * The page head's side margin at the current column width, as CSS.
 *
 * On a wide window this is the printed 2.5cm, the same margin the paper uses. As
 * the column narrows the margin is what gives way: the middle term is the space
 * left over when the 16cm measure is kept, so the head's words stay on the paper's
 * column until the margin reaches 24px. `100%` resolves against the box the
 * margin is used in, so one expression serves the head at any width.
 *
 * The paper itself does not read this: it is A4 at every window width, with the
 * printed margin, because the measure is what the export line-breaks against
 * (`editor.css`; a pane narrower than A4 scrolls or is zoomed to fit).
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
 * window's other columns have to leave room for. `railFits` below is that
 * arithmetic; `Margin.tsx` reserves the same room for the sheet.
 */
export const MIN_SHEET_PX = 400

/**
 * The control scale CSS sizes every button from (`--ctl` in `styles.css`).
 *
 * The note launcher's strip is built out of it (`--note-slot` is an inset plus
 * this plus one gap), so the room beside the paper is a number of controls.
 * Mirrored: `tests/writingPageLayout.test.mjs` reads `--ctl` out of the
 * stylesheet and fails if the two disagree.
 */
export const CONTROL_PX = 30

/**
 * What the sheet's pane keeps on each side of the paper: the note launcher's
 * slot (`--note-slot`), which is what the paper's own rule reads.
 *
 * The paper is the printed 210mm, but the pane's body reserves the launcher's
 * strip beside it (`--page-pad + --note-slot-edge`,
 * styles.css: `.we-scroll`), and on a pane that narrow the slot is wider than
 * the padding — so the slot is what narrows the paper, and it never goes below
 * `--page-pad`'s ceiling. The slot is `--note-dock-inset + --note-dock-size + 8`
 * = 42 + (--ctl + 2) + 8, rebuilt from the stylesheet's own tokens by
 * `tests/writingPageLayout.test.mjs`.
 *
 * It is also the number the right column reserves beside the page
 * (`Margin.tsx`), so the room the pane leaves and the room that is reserved
 * are one value.
 */
export const SHEET_SIDE_PX = 82

/** The rail's width (`--rail-w` in `styles.css`), mirrored and asserted. */
export const RAIL_PX = 220

/**
 * The narrowest a column beside the paper may become.
 *
 * A conversation's floor is 330 (`Margin.tsx`), which is more than a manuscript
 * can afford: the page's share has to leave the column something, so with the
 * rail open it gives way to this — narrow enough to show a thread, wide enough
 * that the paper still keeps `MIN_SHEET_PX`.
 */
export const COLUMN_MIN = 200

/**
 * Whether the rail and the paper's own room still leave `railPx` beside the
 * right column's floor.
 *
 * The shell is a row: rail, middle column, right column. With the rail open the
 * middle column may fall to `COLUMN_MIN`, and the page keeps `MIN_SHEET_PX` of
 * paper plus `SHEET_SIDE_PX` on each side. 900px cannot hold all of that
 * (220 + 200 + 2×82 + 400 = 984), so a manuscript at that width shows no rail —
 * the reader can still ask for it (`railForced` in the store).
 */
export function railFits(windowWidth: number, railPx: number): boolean {
  return windowWidth - railPx - COLUMN_MIN - 2 * SHEET_SIDE_PX - MIN_SHEET_PX >= 0
}

/**
 * Whether the rail is on screen, from the reader's choice and the window.
 *
 * The reader's own switch is the first word: a folded rail stays folded
 * anywhere. Unfolded, the rail is shown unless the window has given the paper
 * its room back — a manuscript or a file page, where the page comes first — and
 * only the reader asking for it there (`railForced`) brings it back.
 *
 * Pure, so `tests/railShown.test.mjs` can walk all four cases; `railShown.ts`
 * is the hook that feeds it the live window and the store.
 */
export function railShownFor(input: {
  railOpen: boolean
  railForced: boolean
  sheetPage: boolean
  windowWidth: number
}): boolean {
  if (!input.railOpen) return false
  if (!input.sheetPage || input.railForced) return true
  return railFits(input.windowWidth, RAIL_PX)
}

const PX_PER_CM = 96 / 2.54

/**
 * The side margin `sheetSideMargin` resolves to at a given box width, in CSS
 * pixels.
 *
 * The CSS expression in `sheetSideMargin` is the one that styles the page head;
 * this is the same arithmetic in numbers, so the floor and the full-width case
 * can be asserted without a browser.
 */
export function sideMarginPx(paperWidth: number): number {
  const wanted = (paperWidth - TEXT_WIDTH_CM * PX_PER_CM) / 2
  return Math.max(MIN_SIDE_MARGIN_PX, Math.min(SHEET.marginCm * PX_PER_CM, wanted))
}

/**
 * The seam between two pages when the manuscript is shown page by page.
 *
 * Not the exporter's: paper has no gap. It is what tells the reader that the
 * paper ends and the next one starts (`pagination/sheets.ts` leaves it as bare
 * ground between two sheets). 32px is two control heights' worth of quiet —
 * enough that the two sheets read as two, small enough that a page is still the
 * thing on screen.
 */
export const PAGE_GAP_PX = 32

/** The custom properties both the editor root and the manuscript head set. */
export function sheetStyle(): Record<string, string> {
  return {
    '--sheet-w': `${SHEET.widthMm}mm`,
    // The page's own height. It does not follow the width, and neither does the
    // width follow the pane: the paper is A4 (`editor.css`), and
    // `pagination/geometry.ts` reads this height off the sheet to lay the pages
    // out.
    '--sheet-h': `${SHEET.heightMm}mm`,
    '--sheet-margin': `${SHEET.marginCm}cm`,
    '--sheet-text': `${TEXT_WIDTH_CM}cm`,
    '--sheet-pad': sheetSideMargin(),
    '--sheet-ratio': String(SHEET.heightMm / SHEET.widthMm),
    '--sheet-body': `${SHEET.bodySizePt}pt`,
    '--sheet-leading': String(SHEET.lineSpacing),
    '--sheet-gap': `${PAGE_GAP_PX}px`
  }
}
