/**
 * Where each page's paper goes, from where the breaks are.
 *
 * The manuscript is one continuous column of text, and the pages are drawn as
 * paper *behind* it: one rounded block per page, laid out on the grid the break
 * widgets already establish (a widget's bottom edge is exactly the next page's
 * content start, which is the only exact statement of where a page begins).
 * Nothing here touches the DOM — the numbers are in the column's own
 * coordinates, whatever unit the caller measured in, so a unit test can walk
 * the arithmetic without a browser.
 *
 * Two things the reader sees and the numbers have to keep:
 *
 * - **The seam is the desk.** Between two sheets there is a strip of ground as
 *   wide as the page's own seam; the sheets never touch, and never overlap.
 * - **The last page is a whole sheet.** A manuscript that ends a third of the
 *   way down its last page still ends on a page, not on a torn stub, so the
 *   column grows by the rest of that page (and the ground after it is the
 *   reader's own, the same as above the first sheet).
 */

/** One sheet: its top and bottom, in the column's coordinates. */
export interface SheetBox {
  top: number
  bottom: number
}

export interface SheetInput {
  /**
   * Each page break widget's bottom edge, in document order.
   *
   * A widget's own box is the exact answer for where a page starts: a line's
   * text sits a few pixels below the box that holds it, so arithmetic on line
   * tops would put every sheet a hair off the page it is drawn under.
   */
  breakBottoms: readonly number[]
  /** One whole page: the content area plus both printed margins. */
  pageHeight: number
  marginTop: number
  marginBottom: number
  /** The ground between two sheets (`PAGE_GAP_PX`). */
  seam: number
  /** Where the text ends: the bottom of the column's own content. */
  flowBottom: number
}

/** The sheets, in order, from the top of the first page. */
export function sheetBoxes(input: SheetInput): SheetBox[] {
  const pitch = input.pageHeight + input.seam
  // The widget grid is anchored on the first *line* of the column; the paper's is
  // anchored on its own top edge. The difference is one constant — how far the
  // first line sits below the page's content box — and taking it out is what makes
  // the first sheet the same sheet as every other one.
  const offset = input.breakBottoms.length ? input.breakBottoms[0] - input.marginTop - pitch : 0
  const tops = [0]
  for (const breakBottom of input.breakBottoms) {
    // The page below a break starts one top margin under the widget's bottom:
    // the widget carries that margin, so it is not part of the sheet.
    tops.push(breakBottom - input.marginTop - offset)
  }
  return tops.map((top, index) => {
    const next = tops[index + 1]
    const bottom =
      next === undefined
        ? // The last sheet is a whole page even when the text ends early; a
          // block taller than a page still gets a sheet that holds it.
          Math.max(top + input.pageHeight, input.flowBottom + input.marginBottom)
        : // The seam is exactly the gap the grid gives the two sheets; taking it
          // out here is what keeps them from ever overlapping.
          next - input.seam
    return { top, bottom: Math.max(top, bottom) }
  })
}

/**
 * How much the column has to grow after the text so the last sheet is complete.
 *
 * The remainder of the last page plus its bottom margin. Returned separately
 * because it is not a sheet: it is the paper the reader has not written on yet,
 * and the ground below it belongs to the pane, not to this column.
 */
export function sheetTail(boxes: readonly SheetBox[], flowBottom: number): number {
  const last = boxes[boxes.length - 1]
  return last ? Math.max(0, last.bottom - flowBottom) : 0
}
