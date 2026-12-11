/**
 * Where one page ends and the next begins, from measured line boxes.
 *
 * The document is one continuous ProseMirror document; paging is a set of
 * widgets whose heights are page furniture. Deciding *where* those widgets go
 * is pure arithmetic on what the browser laid out, so it lives here, away from
 * the DOM: `tests/writingPagination.test.mjs` walks the rules (a heading is
 * never left alone, a figure moves whole, a page break forces a new page, a
 * block taller than the page overflows) without a browser.
 *
 * Coordinates are whatever the measurement produced, as long as they are all
 * the same: the caller passes *layout* pixels (the page's zoom, a transform on
 * the sheet, is divided out by `measure.ts`) and the answer means the same
 * units — so the same document breaks in the same places at every zoom.
 */

/** One laid-out line of a text block. */
export interface LineBox {
  /** Top and bottom of the line box, in the column's coordinates. */
  top: number
  bottom: number
}

/**
 * One row of a table, as the browser laid it out.
 *
 * A table is the one block whose inside can be split: a row is the height that
 * may not be cut, and the page ends between two of them. The document position
 * is here because a row's position is all a break needs — there is no line to
 * read back from the DOM.
 */
export interface RowBox {
  top: number
  bottom: number
  /** Document position of the row node. */
  pos: number
}

/** One block of the manuscript, as the browser laid it out. */
export interface BlockBox {
  /** Document position of the block's own start. */
  pos: number
  /** Top of the block in the column, with the page breaks taken back out. */
  top: number
  /**
   * The block's own border box, when that is not the same as `top`.
   *
   * A text block is described by its lines (`top` is the first line's own box,
   * which sits a few pixels below the block's border box); a break that moves
   * the whole block lands on the border box, because that is where the block
   * starts drawing.
   */
  boxTop?: number
  height: number
  /**
   * Line boxes in document order, empty for a block that has none (a figure, a
   * table, a display equation, a page break).
   */
  lines: LineBox[]
  /**
   * Whether a page may end between two of its lines.
   *
   * A heading says no even though it has lines: half a heading at the foot of a
   * page reads as a mistake, so it moves whole. Absent means yes.
   */
  splittable?: boolean
  /** Must share a page with the block after it: a heading, not a widow. */
  keepWithNext?: boolean
  /** A page break node: what follows starts a new page. */
  breakAfter?: boolean
  /**
   * The rows of a table, when a page may end between them.
   *
   * The block's own box is the whole table (caption included), so it moves as
   * one when it does not fit; these are the heights inside it that are not cut.
   */
  rows?: readonly RowBox[]
  /** How many of the leading rows are a head, repeated under a break. */
  headerRows?: number
}

/** One page end. */
export interface PageBreak {
  /** Index into the block list the break belongs to. */
  block: number
  /** Place it after the block's end (a page break node) instead of before its start. */
  after: boolean
  /** Line inside the block to break before; -1 means the block's own start. */
  line: number
  /**
   * Row inside the block to break before, for a table.
   *
   * Only one of `line` and `row` is ever set; `line` is -1 when the break is a
   * table's row, and `row` is absent otherwise.
   */
  row?: number
  /** Column top of the break. */
  top: number
}

/** A fraction of a pixel, in whatever units the caller measured in. */
const EPS = 0.5

/**
 * The page ends for a measured column.
 *
 * `contentHeight` is what one page holds between its printed margins. Pages are
 * filled in order: a block that does not fit is split at one of its lines, or
 * moved whole to the next page when it cannot be split (or would leave less
 * than a line behind).
 *
 * The answer is sorted and unique by construction — two rules must never stack
 * two widgets on one position.
 */
export function computeBreaks(blocks: readonly BlockBox[], contentHeight: number): PageBreak[] {
  if (!blocks.length || !(contentHeight > 0)) return []
  const out: PageBreak[] = []
  let pageTop = blocks[0].top
  let index = 0
  // Every iteration either consumes a block or starts a page below the current
  // one, so the loop is bounded; the guard only keeps a malformed measurement
  // (a line box above its own page) from hanging the editor.
  for (let guard = 0; guard < 10_000 && index < blocks.length; guard += 1) {
    const block = blocks[index]
    const limit = pageTop + contentHeight
    // The page still has room for the whole block.
    if (block.top + block.height <= limit + EPS) {
      if (block.breakAfter && index + 1 < blocks.length) {
        const next = blocks[index + 1]
        out.push({ block: index, after: true, line: -1, top: borderOf(next) })
        pageTop = next.top
        index += 1
        continue
      }
      // A heading follows its text even when both fit: leaving it alone at the
      // foot of a page is the same mistake as splitting it.
      if (block.keepWithNext && index + 1 < blocks.length) {
        const next = blocks[index + 1]
        if (!startsOnPage(next, limit) && block.top > pageTop + EPS) {
          index = moveBack(blocks, index, pageTop, contentHeight, out)
          pageTop = blocks[index].top
          continue
        }
      }
      index += 1
      continue
    }
    // The block runs past the bottom of the page.
    if (block.splittable !== false && block.lines.length > 1 && block.lines[0].top <= limit + EPS) {
      const line = block.lines.findIndex((box) => box.bottom > limit + EPS)
      // `line > 0`: a break before the first line is a whole-block move, and a
      // break that adds nothing to the page would be a loop.
      if (line > 0 && block.lines[line].top > pageTop + EPS) {
        out.push({ block: index, after: false, line, top: block.lines[line].top })
        pageTop = block.lines[line].top
        continue
      }
    }
    // A table is split between two rows rather than between two lines.
    const splitRow = splitAtRow(block, pageTop, limit, contentHeight)
    if (splitRow !== null) {
      if (splitRow.break !== null) {
        out.push({ block: index, after: false, line: -1, row: splitRow.break, top: block.rows![splitRow.break].top })
        pageTop = block.rows![splitRow.break].top
        continue
      }
      // A row taller than a page is not cut: it overflows, and the page grid
      // moves past the pages it covered (the one place a block may be taller
      // than a page and still leave the layout honest).
      if (splitRow.after !== null) {
        pageTop = splitRow.after
        continue
      }
    }
    if (block.top > pageTop + EPS) {
      index = moveBack(blocks, index, pageTop, contentHeight, out)
      pageTop = blocks[index].top
      continue
    }
    // Taller than a page and it cannot be split: the page is whatever it needs.
    pageTop = block.top + Math.ceil(block.height / contentHeight) * contentHeight
    index += 1
  }
  return out
}

/**
 * The height each break widget needs.
 *
 * A break widget carries the rest of the content area it interrupts, the bottom
 * margin, the seam and the next page's top margin, so page tops land exactly one
 * page and one seam apart even though breaks fall between lines rather than on
 * a grid. `start` is the top of the first page's content.
 *
 * `gap` is the furniture a break carries (bottom margin + seam + top margin).
 * A break may be *shorter* than that: a paragraph's space before the block can
 * push the break a few pixels into the page's bottom margin, and the honest
 * number is then the shorter one — squeezing it to `gap` would move every page
 * below it by the same few pixels.
 */
export function breakHeights(
  breaks: readonly PageBreak[],
  start: number,
  contentHeight: number,
  gap: number
): number[] {
  const heights: number[] = []
  let shifted = 0
  breaks.forEach((pageBreak, index) => {
    const pageBelow = start + (index + 1) * (contentHeight + gap)
    const height = Math.max(0, pageBelow - (pageBreak.top + shifted))
    heights.push(height)
    shifted += height
  })
  return heights
}

/**
 * Where a table's page ends, or how far the grid has to move past a row taller
 * than a page.
 *
 * `break` is the row the page ends before. `after` is the page top that follows a
 * row that overflowed every page it touched, when the grid has to be advanced
 * without a break of its own. Null means the table cannot be cut on this page:
 * the block moves whole (and the caption goes with the first row, because the
 * caption is part of the same block).
 *
 * A break leaves at least one body row on each side of it. The first body row
 * never starts a page of its own: a head with no row under it reads as a
 * mistake, and the caption would be stranded on the page above.
 */
function splitAtRow(
  block: BlockBox,
  pageTop: number,
  limit: number,
  contentHeight: number
): { break: number | null; after: number | null } | null {
  const rows = block.rows
  if (block.splittable === false || !rows?.length) return null
  const header = Math.min(block.headerRows ?? 0, rows.length - 1)
  let row = -1
  for (let at = header; at < rows.length; at += 1) {
    if (rows[at].bottom > limit + EPS) {
      row = at
      break
    }
  }
  if (row < 0) return null
  if (row > header && rows[row].top > pageTop + EPS) return { break: row, after: null }
  // Nothing of the table's body fits here and nothing is above it to give up:
  // a single row taller than the page itself is the only thing left to carry.
  const height = rows[row].bottom - rows[row].top
  if (height > contentHeight + EPS) {
    const after = rows[row].top + Math.max(1, Math.ceil(height / contentHeight)) * contentHeight
    // A grid that would not move is a loop, not a page.
    if (after > pageTop + EPS) return { break: null, after }
  }
  return { break: null, after: null }
}

/** Where a block starts drawing: its border box, or its first line when unknown. */
function borderOf(block: BlockBox): number {
  return block.boxTop ?? block.top
}

/** How far down a block may reach and still have started on the page. */
function startBottomOf(block: BlockBox): number {
  if (block.lines.length) return block.lines[0].bottom
  if (block.rows?.length) return block.rows[0].bottom
  return borderOf(block)
}

/** Where a block stops reaching: its last line, or its own bottom. */
function endOf(block: BlockBox): number {
  if (block.lines.length) return block.lines[block.lines.length - 1].bottom
  if (block.rows?.length) return block.rows[block.rows.length - 1].bottom
  return borderOf(block) + block.height
}

/** The block a run of keep-with-next blocks is kept with, or -1 at the end. */
function anchorOf(blocks: readonly BlockBox[], index: number): number {
  let at = index
  while (at < blocks.length && blocks[at].keepWithNext) at += 1
  return at < blocks.length ? at : -1
}

/** Whether the block can put anything at all on a page that ends at `limit`. */
function startsOnPage(block: BlockBox, limit: number): boolean {
  if (block.lines.length) return block.lines[0].bottom <= limit + EPS
  // A table starts drawing at its caption, which is the block's own top.
  if (block.rows?.length) return block.rows[0].bottom <= limit + EPS
  return block.top + block.height <= limit + EPS
}

/**
 * Moves a block — and every block before it that must not be left alone — to
 * the next page, and records the break at the earliest one that moves.
 *
 * Returns the index the caller continues from.
 *
 * A run longer than a page is *not* pulled back: no page can hold it, so the
 * pull would only push the run one heading at a time down the document, leaving
 * one heading alone at the foot of every page with the rest of each page empty.
 * Word drops the keep in that case and so do we — the block that did not fit is
 * the one that moves, and everything that fits stays.
 */
function moveBack(
  blocks: readonly BlockBox[],
  index: number,
  pageTop: number,
  contentHeight: number,
  out: PageBreak[]
): number {
  let at = index
  while (at > 0 && blocks[at - 1].keepWithNext && blocks[at - 1].top > pageTop + EPS) at -= 1
  if (at < index) {
    const anchor = anchorOf(blocks, index)
    const anchorBottom = anchor < 0 ? endOf(blocks[blocks.length - 1]) : startBottomOf(blocks[anchor])
    if (anchorBottom - blocks[at].top > contentHeight + EPS) at = index
  }
  out.push({ block: at, after: false, line: -1, top: borderOf(blocks[at]) })
  return at
}
