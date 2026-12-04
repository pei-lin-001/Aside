/**
 * What the browser laid out: every block's place in the column, and every text
 * block's line boxes.
 *
 * Two things this file exists for.
 *
 * **Lines, not carets.** A break has to land between two lines. Looking for
 * "the first caret at this height" is what a page break cannot be built on:
 * beside an inline formula, a footnote mark or a citation the caret's box is
 * not the line's box, and the line is cut in two. Here a line is a Range over
 * the block's own text, so the answer is the line the reader sees.
 *
 * **Measuring with the breaks in place.** Page-break widgets are in the DOM
 * while the next pass measures, so a block's own top and its lines are shifted
 * by every widget above them. Removing the widgets to measure would cost one
 * extra layout per pass (the largest single cost of the spike); instead each
 * measurement has the known widget heights subtracted from it, which is
 * exact — a widget's height is a number this plugin itself set.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'

import type { BlockBox, LineBox, RowBox } from './breaks.ts'

/** A line box plus where it lives, so a break can be turned into a position. */
export interface MeasuredLine extends LineBox {
  /**
   * The same box in client pixels, as the browser reports it.
   *
   * `top`/`bottom` are in the column's own coordinates (the page breaks taken
   * out) and in layout pixels — the page's zoom is divided out — because that is
   * what the break arithmetic works in; a caret read back from the DOM comes in
   * client pixels, so the two must not be compared.
   */
  clientTop: number
  clientBottom: number
  /** Left edge of the line's text, for placing a caret on it. */
  left: number
  /** The text block the line belongs to, and the line's index inside it. */
  element: HTMLElement
  index: number
}

export interface MeasuredBlock extends Omit<BlockBox, 'lines'> {
  /** Document position just past the block. */
  end: number
  lines: MeasuredLine[]
}

/**
 * A table's row, with the position a break inside the table lands on.
 *
 * No line boxes: a row is the smallest thing a page may end between, and it is
 * read from the row's own border box rather than from its text.
 */
export interface MeasuredRow extends RowBox {}

export interface MeasuredDoc {
  blocks: MeasuredBlock[]
  /** Client px of one line of body text, used as a tolerance when reading positions. */
  lineHeight: number
  /**
   * Each page-break widget's own top, in document order.
   *
   * A widget's box top is the only exact statement of where a break really is:
   * a line's text sits a few pixels below its box, and how far depends on what
   * the line carries. The next pass lays the pages out on these numbers, so page
   * tops stop wobbling by an ascent.
   */
  breakTops: number[]
}

/**
 * Block types a page may be split inside.
 *
 * A heading is not here: half a heading at the foot of a page reads as a
 * mistake, so a heading that does not fit moves whole and takes its first
 * paragraph with it (`keepWithNext`). Its lines are still measured — a page's
 * grid is anchored on the first line of the page, whichever block that is.
 */
const SPLITTABLE = new Set(['paragraph', 'code_block'])

/** Block types that must not be separated from the block that follows. */
const KEEP_WITH_NEXT = new Set(['heading'])

/** A block that only ever means "start a new page here". */
const PAGE_BREAK = 'page_break'

/** The block that wraps a table's caption and the table itself. */
const TABLE_BLOCK = 'table_block'

interface WidgetBox {
  top: number
  bottom: number
  height: number
}

/**
 * Measures the manuscript, with the page breaks taken back out of the numbers.
 *
 * Answers null when the editor is not on a sheet (the development page's plain
 * mount, a manuscript view that has not drawn its page yet).
 */
export function measure(view: EditorView, lineHeightPx: number): MeasuredDoc | null {
  const rect = view.dom.getBoundingClientRect()
  if (!(rect.width > 0)) return null
  const origin = rect.top
  const widgets = widgetBoxes(view)
  // The break arithmetic works in *layout* pixels — the ones the export prints —
  // so every box the browser painted is divided by the page's scale. The zoom is
  // a transform on the sheet, and its rounding would otherwise move a line that
  // sits exactly at a page's foot from one page to the next at one zoom level and
  // not at another. `clientTop`/`clientBottom` stay in painted pixels: they are
  // compared with boxes read back from the DOM (`lineStart`), never with breaks.
  const scale = pageScale(view)
  const unwrap = (y: number): number => (y - origin - shiftAbove(widgets, y)) / scale

  const blocks: MeasuredBlock[] = []
  view.state.doc.forEach((node, offset) => {
    const element = view.nodeDOM(offset)
    if (!(element instanceof HTMLElement)) return
    const box = element.getBoundingClientRect()
    const top = unwrap(box.top)
    // A table is measured by its rows: a page may end between two of them, and
    // the caption above them belongs to the first row, so the block has no line
    // of its own that could be split.
    if (node.type.name === TABLE_BLOCK) {
      const rows = measureRows(view, node, offset, unwrap)
      blocks.push({
        pos: offset,
        end: offset + node.nodeSize,
        top,
        boxTop: top,
        height: unwrap(box.bottom) - top,
        lines: [],
        splittable: rows.length > 1,
        rows,
        headerRows: headerRowsOf(node)
      })
      return
    }
    const lines: MeasuredLine[] = []
    for (const inner of textblocksOf(view, node, offset)) {
      appendLines(inner.element, unwrap, lines, lineHeightPx)
    }
    for (const line of lines) snapToBreakAbove(line, widgets, unwrap, lineHeightPx)
    // A block with lines is described in *line* coordinates: what a page holds
    // is lines, and a line's own box sits a few pixels below the block's border
    // box (the font's ascent). Mixing the two puts every page a hair above the
    // grid, page after page. A block without lines (a figure, a table) can only
    // speak in its own box.
    const first = lines[0]
    blocks.push({
      pos: offset,
      end: offset + node.nodeSize,
      top: first ? first.top : top,
      boxTop: top,
      height: first ? lines[lines.length - 1].bottom - first.top : unwrap(box.bottom) - top,
      lines,
      splittable: SPLITTABLE.has(node.type.name),
      keepWithNext: KEEP_WITH_NEXT.has(node.type.name),
      breakAfter: node.type.name === PAGE_BREAK
    })
  })
  return { blocks, lineHeight: lineHeightPx, breakTops: widgets.map((widget) => unwrap(widget.top)) }
}

/**
 * What the browser paints one layout pixel at.
 *
 * The page's zoom is a transform on the sheet, so a box read off the DOM is in
 * painted pixels while the page's own geometry is in layout ones. `offsetWidth`
 * is the layout width and ignores the transform; their quotient is the scale
 * however the zoom got there. A view that is not laid out yet measures as 1, so
 * a caller can divide unconditionally.
 */
function pageScale(view: EditorView): number {
  const width = view.dom.offsetWidth
  if (!(width > 0)) return 1
  const painted = view.dom.getBoundingClientRect().width
  return painted > 0 ? painted / width : 1
}

/**
 * A table's rows, with the document position of each.
 *
 * The rows come from the document, not from a `tr` query: a page break puts a
 * spacer row and the repeated head into the same table, and those are page
 * furniture with no position of their own.
 */
function measureRows(
  view: EditorView,
  node: PMNode,
  pos: number,
  unwrap: (y: number) => number
): MeasuredRow[] {
  let tablePos = -1
  node.forEach((child, offset) => {
    if (tablePos < 0 && child.type.name === 'table') tablePos = pos + 1 + offset
  })
  if (tablePos < 0) return []
  const table = view.state.doc.nodeAt(tablePos)
  const rows: MeasuredRow[] = []
  table?.forEach((row, offset) => {
    const element = view.nodeDOM(tablePos + 1 + offset)
    if (!(element instanceof HTMLElement)) return
    const rect = element.getBoundingClientRect()
    rows.push({ top: unwrap(rect.top), bottom: unwrap(rect.bottom), pos: tablePos + 1 + offset })
  })
  return rows
}

/** How many of a table's leading rows are a head, whose height a break repeats. */
function headerRowsOf(node: PMNode): number {
  let header = 0
  node.forEach((child) => {
    if (child.type.name !== 'table') return
    child.forEach((row, _offset, index) => {
      // The head is the leading run of rows: one body row ends it.
      if (index !== header) return
      let all = row.childCount > 0
      row.forEach((cell) => {
        if (cell.type.name !== 'table_header') all = false
      })
      if (all) header = index + 1
    })
  })
  return header
}

/**
 * The document position where a measured line begins.
 *
 * The line's own left edge is asked for the caret that sits there (the browser
 * hit-tests the layout the reader sees), and the answer is checked against the
 * line's box: a point that lands on the line above — a line whose first glyph is
 * a tall inline formula, a superscript mark — is rejected rather than trusted,
 * and the block is then moved whole instead of cut mid-line.
 */
export function lineStart(view: EditorView, block: MeasuredBlock, line: MeasuredLine, lineHeight: number): number | null {
  if (!(line.left >= 0) || !(line.bottom > line.top)) return null
  const x = line.left + 1
  const y = (line.clientTop + line.clientBottom) / 2
  const position = caretPositionAt(line.element, x, y)
  if (position !== null) {
    const pos = toDocumentPosition(view, position.node, position.offset)
    if (pos !== null && insideBlock(block, pos) && onLine(view, pos, line, lineHeight)) return pos
  }
  // The hit test is the cheap way and the only one that knows about inline
  // boxes; the binary search is the fallback when it lands elsewhere.
  return searchLineStart(view, block, line, lineHeight)
}

/** Whether a position can hold the break: inside the block, not at its edges. */
function insideBlock(block: MeasuredBlock, pos: number): boolean {
  return pos > block.pos && pos < block.end - 1
}

/** Whether the character at `pos` is on `line`, by its own DOM box. */
function onLine(view: EditorView, pos: number, line: MeasuredLine, lineHeight: number): boolean {
  const top = charTop(view, pos, true) ?? charTop(view, pos, false)
  if (top === null) return true
  const tolerance = Math.max(lineHeight * 0.75, line.clientBottom - line.clientTop)
  return Math.abs(top - line.clientTop) <= tolerance
}

/**
 * The first position of `line` by walking the block's positions.
 *
 * Used only when the hit test cannot answer; it is O(log n) DOM rect reads on
 * one line, not on the whole block.
 */
function searchLineStart(view: EditorView, block: MeasuredBlock, line: MeasuredLine, lineHeight: number): number | null {
  const tolerance = Math.max(2, lineHeight * 0.5)
  const from = block.pos + 1
  const to = block.end - 1
  const onOrBelow = (pos: number): boolean => {
    const top = charTop(view, pos, true)
    return top !== null && top >= line.clientTop - tolerance
  }
  let lo = from
  let hi = to
  if (lo >= hi) return null
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (onOrBelow(mid)) hi = mid
    else lo = mid + 1
  }
  return insideBlock(block, lo) ? lo : null
}

/**
 * The client top of the character at `pos` (the one after it, or the one before
 * it when `forward` is false), or null when there is no character on that side.
 *
 * A DOM Range, not `coordsAtPos`: the question is where the *line* is.
 */
function charTop(view: EditorView, pos: number, forward: boolean): number | null {
  const rect = charBox(view, pos, forward)
  return rect && rect.bottom > rect.top ? rect.top : null
}

/** A character's own box, in client pixels. */
export function charBox(
  view: EditorView,
  pos: number,
  forward: boolean
): { top: number; bottom: number; left: number; right: number } | null {
  let at: { node: Node; offset: number }
  try {
    // The side picks the character *after* the position rather than the one
    // before it: a position between two children has no character of its own,
    // and asking without a side can answer with the whole block.
    at = view.domAtPos(pos, forward ? 1 : -1)
  } catch {
    return null
  }
  const range = at.node.ownerDocument?.createRange()
  if (!range) return null
  if (!(forward ? rangeAfter(range, at.node, at.offset) : rangeBefore(range, at.node, at.offset))) return null
  const rect = range.getClientRects()[0]
  if (!rect || !(rect.bottom > rect.top)) return null
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

/**
 * The range over the character at or after `(node, offset)`.
 *
 * A position can be given as a place inside a text node, between two children of
 * an element (a block boundary, an inline atom), or at the end of a block; each
 * of those has to resolve to the same thing the reader sees as "the next
 * character", and a block boundary has none.
 */
function rangeAfter(range: Range, node: Node, offset: number): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node as Text
    if (offset < (text.nodeValue?.length ?? 0)) return singleChar(range, text, offset)
  } else {
    const child = node.childNodes[offset]
    if (child) {
      // A page-break widget has no character of its own; the search goes on past
      // it, the way a reader's eye steps over the seam.
      return firstCharOf(range, child) || rangeFromFollowingNode(range, child)
    }
  }
  return rangeFromFollowingNode(range, node)
}

/** The range over the character just before `(node, offset)`. */
function rangeBefore(range: Range, node: Node, offset: number): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    if (offset > 0) return singleChar(range, node as Text, offset - 1)
  } else {
    const child = node.childNodes[offset - 1]
    if (child) return lastCharOf(range, child) || rangeFromPrecedingNode(range, child)
  }
  return rangeFromPrecedingNode(range, node)
}

function singleChar(range: Range, text: Text, index: number): boolean {
  range.setStart(text, index)
  range.setEnd(text, index + 1)
  return true
}

/** The first character of a node's own content. */
function firstCharOf(range: Range, node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node as Text
    return (text.nodeValue?.length ?? 0) > 0 ? singleChar(range, text, 0) : false
  }
  const element = node as Element
  if (element.classList?.contains('pg-break')) return false
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (firstCharOf(range, child)) return true
  }
  return false
}

/** The last character of a node's own content. */
function lastCharOf(range: Range, node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node as Text
    const length = text.nodeValue?.length ?? 0
    return length > 0 ? singleChar(range, text, length - 1) : false
  }
  const element = node as Element
  if (element.classList?.contains('pg-break')) return false
  for (let child = element.lastChild; child; child = child.previousSibling) {
    if (lastCharOf(range, child)) return true
  }
  return false
}

/** The first character after a whole node (a block boundary, a text node's end). */
function rangeFromFollowingNode(range: Range, node: Node): boolean {
  for (let scan = node.nextSibling, parent = node.parentNode; parent; scan = parent.nextSibling, parent = parent.parentNode) {
    for (; scan; scan = scan.nextSibling) {
      if (firstCharOf(range, scan)) return true
    }
  }
  return false
}

/** The last character before a whole node. */
function rangeFromPrecedingNode(range: Range, node: Node): boolean {
  for (let scan = node.previousSibling, parent = node.parentNode; parent; scan = parent.previousSibling, parent = parent.parentNode) {
    for (; scan; scan = scan.previousSibling) {
      if (lastCharOf(range, scan)) return true
    }
  }
  return false
}

/** The DOM caret at a point, from either spelling of the hit test. */
function caretPositionAt(element: HTMLElement, x: number, y: number): { node: Node; offset: number } | null {
  const doc = element.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const pointed = doc.caretPositionFromPoint?.(x, y)
  if (pointed && element.contains(pointed.offsetNode)) return { node: pointed.offsetNode, offset: pointed.offset }
  const range = doc.caretRangeFromPoint?.(x, y)
  if (range && element.contains(range.startContainer)) {
    return { node: range.startContainer, offset: range.startOffset }
  }
  return null
}

function toDocumentPosition(view: EditorView, node: Node, offset: number): number | null {
  try {
    return view.posAtDOM(node, offset)
  } catch {
    return null
  }
}

/**
 * What a break widget adds below its own box: the head it repeats on the next
 * page.
 *
 * The repeated head is a row of the same table (so the columns line up by
 * construction) sitting right under the spacer row, and it is page furniture:
 * no document position, no edit. The pass has to count its height, or every
 * measurement below the break reads the column as shorter than it is.
 */
export function breakTail(element: HTMLElement): number {
  let tail = 0
  for (let next = element.nextElementSibling; next; next = next.nextElementSibling) {
    if (!next.classList.contains('pg-table-head')) break
    tail += (next as HTMLElement).getBoundingClientRect().height
  }
  return tail
}

/** Every text block inside `node`, with its document position. */
function textblocksOf(
  view: EditorView,
  node: PMNode,
  pos: number
): Array<{ element: HTMLElement; pos: number }> {
  if (node.isTextblock) {
    const element = view.nodeDOM(pos)
    return element instanceof HTMLElement ? [{ element, pos }] : []
  }
  const out: Array<{ element: HTMLElement; pos: number }> = []
  node.forEach((child, offset) => {
    out.push(...textblocksOf(view, child, pos + 1 + offset))
  })
  return out
}

/** The page-break widgets currently in the document, in client coordinates. */
function widgetBoxes(view: EditorView): WidgetBox[] {
  const boxes: WidgetBox[] = []
  for (const element of view.dom.querySelectorAll<HTMLElement>('.pg-break')) {
    const rect = element.getBoundingClientRect()
    // A table break is a spacer row followed by the repeated head rows: the
    // whole thing is what pushes the rows below it down, so it is one widget.
    const tail = breakTail(element)
    boxes.push({ top: rect.top, bottom: rect.bottom + tail, height: rect.height + tail })
  }
  return boxes.sort((a, b) => a.top - b.top)
}

/**
 * Puts a line that starts right after a page break on that widget's bottom edge.
 *
 * A line's own box reaches a few pixels above its text (the font's ascent), so a
 * text rectangle is not where the line *starts* — and how far above it reaches
 * depends on what the line carries (an inline formula's box is taller than a
 * row of characters). Reading line tops off text alone makes every page's head
 * depend on its first line, and the page heights wobble by those few pixels.
 *
 * The break widget above such a line is the exact measure: whatever the line
 * carries, the line's box begins where the widget ends. This is the one place a
 * line's top is taken from the layout rather than from its glyphs.
 */
function snapToBreakAbove(
  line: MeasuredLine,
  widgets: readonly WidgetBox[],
  unwrap: (y: number) => number,
  lineHeight: number
): void {
  for (const widget of widgets) {
    if (widget.bottom > line.clientTop + 1) break
    // Only the widget the line actually follows: a break a page earlier is not
    // this line's head.
    if (widget.bottom < line.clientTop - lineHeight) continue
    const drop = line.clientTop - widget.bottom
    if (!(drop > 0.5)) return
    // Both sides stay in painted pixels here; the layout box is then read off the
    // snapped client box, so the two coordinate spaces never mix.
    line.clientTop = widget.bottom
    line.clientBottom -= drop
    line.top = unwrap(line.clientTop)
    line.bottom = unwrap(line.clientBottom)
    return
  }
}

/** How much the widgets above `y` have pushed the column down. */
function shiftAbove(widgets: readonly WidgetBox[], y: number): number {
  let shift = 0
  for (const widget of widgets) {
    if (widget.top >= y - 0.5) break
    shift += widget.height
  }
  return shift
}

/**
 * Appends a block's line boxes, in document order.
 *
 * A line is a cluster of the rectangles the block's own text produced: one rect
 * per line for body text, several when the line carries an inline formula, a
 * footnote mark or bold words. Rectangles that overlap belong to the same line
 * (line boxes never do), and so do rectangles whose centres are within half a
 * line of each other — which is what keeps a superscript mark on its line
 * instead of on a line of its own.
 */
function appendLines(
  element: HTMLElement,
  unwrap: (y: number) => number,
  out: MeasuredLine[],
  lineHeight: number
): void {
  const tolerance = Math.max(4, lineHeight * 0.5)
  const bands: Array<{ top: number; bottom: number; left: number; center: number }> = []
  for (const rect of textRects(element)) {
    const center = rect.top + rect.height / 2
    let band = bands[bands.length - 1]
    const same = band && (rect.top < band.bottom - 0.5 || Math.abs(center - band.center) <= tolerance)
    if (!same) {
      band = { top: rect.top, bottom: rect.bottom, left: rect.left, center }
      bands.push(band)
      continue
    }
    band.top = Math.min(band.top, rect.top)
    band.bottom = Math.max(band.bottom, rect.bottom)
    band.left = Math.min(band.left, rect.left)
    band.center = (band.top + band.bottom) / 2
  }
  bands.forEach((band, index) => {
    out.push({
      top: unwrap(band.top),
      bottom: unwrap(band.bottom),
      clientTop: band.top,
      clientBottom: band.bottom,
      left: band.left,
      element,
      index
    })
  })
}

/** One rectangle per line for every run of the block's own text. */
function textRects(element: HTMLElement): DOMRect[] {
  const doc = element.ownerDocument
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const out: DOMRect[] = []
  const range = doc.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) {
      if (rect.width > 0 && rect.height > 0) out.push(rect)
    }
  }
  return out
}
