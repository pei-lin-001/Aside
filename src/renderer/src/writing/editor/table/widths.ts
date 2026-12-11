/**
 * Column widths that stay on the paper.
 *
 * A drag writes pixel widths into the cells' `colwidth` (prosemirror-tables'
 * convention), and the columns the drag did not touch are laid out by the
 * browser from whatever room is left — so a table can add up to more than the
 * measure, the text column the sheet is set to. A table wider than the measure
 * does not break the page: it scrolls inside its own block, which is a way to
 * lose a column off the right edge of the paper without noticing.
 *
 * So a drag declares *every* column, not only the one that was dragged: the
 * widths on screen at the end of the drag are measured and written into all the
 * cells, and from then on the table keeps them — it does not follow the pane the
 * way Word's tables do not. `clampColumnWidths` says what those widths become
 * when they do not fit, `setColumnWidths` writes them into the document, and
 * `capTableWidths` finds the tables that later need the cap. The arithmetic is
 * pure — the functions that touch the DOM read a box and nothing else — so the
 * sum can be checked under node without a browser
 * (`tests/writingTable.test.mjs`).
 *
 * This is also what makes the export agree with the screen: a table whose
 * columns are all declared has one set of proportions, and the plan scales that
 * same set to the text column instead of guessing the widths the drag left out.
 *
 * The export plan caps the same sums again when it turns `colwidth` into the
 * page's twips, because it lays the table out on the printed page rather than in
 * this pane: `src/main/writing/export/plan.ts`, `gridToTextWidth`. It is a second
 * implementation of this rule (a main-process module may not import the renderer,
 * and the plan is shared by four writers); `tests/writing/exportTables.test.mjs`
 * holds the two to the same proportions.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'
import { TableMap } from 'prosemirror-tables'

/**
 * The narrowest a column may be dragged by this editor, in pixels.
 *
 * Passed to `columnResizing` as `cellMinWidth` so the handle and the cap agree
 * on the floor: a column narrower than this cannot hold a date or a decimal.
 */
export const MIN_COLUMN_WIDTH = 40

/**
 * The widths as they fit in `available` pixels.
 *
 * Widths that fit are returned as they are — capping must not shrink a table
 * that is already on the paper. Otherwise every column gives up the same share,
 * so the proportions the author dragged stay the proportions that print. A
 * column that would fall below `min` keeps `min`, and the columns above it give
 * up that difference, widest first; a table whose floor alone does not fit is
 * split evenly, because there is no honest way to fit columns that are all too
 * narrow.
 */
export function clampColumnWidths(
  widths: readonly number[],
  available: number,
  min = MIN_COLUMN_WIDTH
): number[] {
  const values = widths.map((width) => (Number.isFinite(width) && width > 0 ? Math.round(width) : 0))
  if (!values.length) return []
  const total = values.reduce((sum, width) => sum + width, 0)
  const room = Math.max(0, Math.floor(available))
  if (total <= room) return values
  if (total <= 0) return values.map(() => 0)
  const count = values.length
  const floor = Math.max(1, Math.min(min, Math.floor(room / count)))
  const scaled = values.map((width) => Math.max(floor, Math.floor((width * room) / total)))
  let sum = scaled.reduce((acc, width) => acc + width, 0)
  while (sum > room) {
    let widest = -1
    for (let index = 0; index < count; index += 1) {
      if (scaled[index] <= floor) continue
      if (widest < 0 || scaled[index] > scaled[widest]) widest = index
    }
    if (widest < 0) break
    scaled[widest] -= 1
    sum -= 1
  }
  return sum > room ? values.map(() => Math.floor(room / count)) : scaled
}

/**
 * The width each column of `table` declares, `null` where it declares none.
 *
 * Read off the first row, which is what `TableView` lays the `colgroup` out
 * from. A column with no width is one the browser sizes from the room that is
 * left; a drag writes only the column it dragged, so a table usually declares
 * some widths and not others.
 */
export function declaredColumnWidths(table: PMNode): Array<number | null> {
  const map = TableMap.get(table)
  const widths: Array<number | null> = Array.from({ length: map.width }, () => null)
  for (let column = 0; column < map.width; column += 1) {
    const offset = map.map[column]
    const cell = table.nodeAt(offset)
    const colwidth = cell?.attrs.colwidth as number[] | null
    if (!cell || !colwidth) continue
    const width = Number(colwidth[column - map.colCount(offset)])
    if (Number.isFinite(width) && width > 0) widths[column] = width
  }
  return widths
}

/**
 * A pointer's offset, in the layout pixels the sheet is drawn in.
 *
 * The sheet is painted with `transform: scale()` and its layout is left alone
 * (`nav/zoom.ts`), so a drag's client-pixel offset is not an offset in the space
 * a column width is written in: at 70% one client px is 1.43 layout px. The
 * quotient is the conversion, and a scale that is not a positive number is the
 * 100% it means.
 */
export function layoutDelta(clientDelta: number, scale: number): number {
  return scale > 0 && Number.isFinite(scale) ? clientDelta / scale : clientDelta
}

/** The pixel widths a table declares, or null when any column declares none. */
export function tableColumnWidths(table: PMNode): number[] | null {
  const declared = declaredColumnWidths(table)
  const complete = declared.every((width): width is number => width !== null)
  return complete ? declared : null
}

/**
 * The widths the table is drawn with, one per column, read off the screen.
 *
 * A table whose columns are not all declared has no widths to read from the
 * document; the browser's own layout is the only place they exist, and it is the
 * only place a drag's result exists until it is written down.
 *
 * A column covered by a cell that spans one column is that cell's box, exactly.
 * A column only ever covered by merged cells takes its share of the merged box,
 * which is how the browser laid it out. Rows walked down keep the columns that a
 * `rowspan` from above still holds, the same arithmetic `TableMap` does.
 *
 * The numbers are *layout* pixels, because that is the space `colwidth` is in and
 * the space the sheet's paper is measured in. `offsetWidth` is that space: the
 * zoom paints the sheet with `transform: scale()` and leaves its layout alone
 * (`nav/zoom.ts`), so a box read with `getBoundingClientRect` would be smaller
 * than the width it has to be written down as — at 70% a 250px column would be
 * recorded as 174 and the table would shrink by that much the moment the drag
 * ended.
 */
export function renderedColumnWidths(table: HTMLTableElement): number[] {
  const exact: Array<number | null> = []
  const shared: Array<number | null> = []
  const held: number[] = []
  const put = (list: Array<number | null>, column: number, width: number): void => {
    while (list.length <= column) list.push(null)
    if (list[column] == null) list[column] = Math.round(width)
  }
  for (const row of [...table.rows]) {
    let column = 0
    for (const cell of [...row.cells]) {
      while ((held[column] ?? 0) > 0) column += 1
      const colspan = Math.max(1, cell.colSpan || 1)
      const rowspan = Math.max(1, cell.rowSpan || 1)
      const width = cell.offsetWidth
      if (colspan === 1) put(exact, column, width)
      for (let offset = 0; offset < colspan; offset += 1) {
        if (colspan > 1) put(shared, column + offset, width / colspan)
        held[column + offset] = Math.max(held[column + offset] ?? 0, rowspan)
      }
      column += colspan
    }
    for (let index = 0; index < held.length; index += 1) held[index] = Math.max(0, (held[index] ?? 0) - 1)
  }
  const count = Math.max(exact.length, shared.length)
  const widths: number[] = []
  for (let column = 0; column < count; column += 1) widths.push(exact[column] ?? shared[column] ?? 0)
  return widths
}

/**
 * One transaction that writes `widths` onto every cell of the table at `tablePos`.
 *
 * Every row is written, so the document says one thing: the widths
 * prosemirror-tables lays the `colgroup` out from, and this editor's cap, both
 * read whichever row they happen to look at. Null when the table is not as wide
 * as `widths` says or already carries exactly these numbers.
 */
export function setColumnWidths(
  state: EditorState,
  tablePos: number,
  widths: readonly number[]
): Transaction | null {
  const transaction = state.tr
  return writeColumnWidths(transaction, tablePos, widths) ? transaction : null
}

/** One cell's width entry: where it starts and one width per column it covers. */
export interface CellWidths {
  /** The cell's offset from the table's own start, as `TableMap` reports it. */
  offset: number
  /** The column the cell starts in. */
  column: number
  /** One width per column the cell covers: a merged cell carries all of them. */
  colwidth: number[]
}

/**
 * What each cell's `colwidth` becomes, when the columns are `widths` wide.
 *
 * One entry per cell in document order — a merged cell is one cell and gets one
 * array, which is prosemirror-tables' convention and the thing Word's `w:gridSpan`
 * means too. Empty when the table does not have that many columns.
 */
export function cellColumnWidths(table: PMNode, widths: readonly number[]): CellWidths[] {
  const map = TableMap.get(table)
  if (map.width !== widths.length) return []
  const cells: CellWidths[] = []
  const written = new Set<number>()
  for (let index = 0; index < map.map.length; index += 1) {
    const offset = map.map[index]
    // The cell's first slot is its top-left corner: the slots after it are the
    // same cell again, and it is written once.
    if (written.has(offset)) continue
    written.add(offset)
    const cell = table.nodeAt(offset)
    if (!cell) continue
    const column = map.colCount(offset)
    const colspan = Math.max(1, Number(cell.attrs.colspan) || 1)
    cells.push({ offset, column, colwidth: widths.slice(column, column + colspan) })
  }
  return cells
}

/** Writes the widths into `transaction`; false when there was nothing to write. */
function writeColumnWidths(
  transaction: Transaction,
  tablePos: number,
  widths: readonly number[]
): boolean {
  const table = transaction.doc.nodeAt(tablePos)
  if (!table || table.type.name !== 'table' || !widths.length) return false
  let wrote = false
  for (const cell of cellColumnWidths(table, widths)) {
    const node = table.nodeAt(cell.offset)
    if (!node) continue
    const current = node.attrs.colwidth as number[] | null
    if (current?.length === cell.colwidth.length && current.every((width, at) => width === cell.colwidth[at])) {
      continue
    }
    transaction.setNodeMarkup(tablePos + 1 + cell.offset, undefined, { ...node.attrs, colwidth: cell.colwidth })
    wrote = true
  }
  return wrote
}

/**
 * One transaction that brings every table on the page back inside `available`.
 *
 * Null when nothing is too wide, which is the usual answer: the caller runs this
 * after each document change, and a table that already fits must not produce an
 * empty step (an empty step is still an undo the reader did not make). A table
 * whose columns are not all declared is left alone — it has no widths to cap,
 * and it is laid out from the measure in the first place.
 */
export function capTableWidths(state: EditorState, available: number): Transaction | null {
  if (!(available > 0)) return null
  const targets: Array<{ position: number; widths: number[] }> = []
  state.doc.descendants((node, position) => {
    if (node.type.name !== 'table') return true
    const widths = tableColumnWidths(node)
    if (!widths) return false
    const total = widths.reduce((sum, width) => sum + width, 0)
    if (total <= available) return false
    const capped = clampColumnWidths(widths, available)
    if (capped.reduce((sum, width) => sum + width, 0) >= total) return false
    targets.push({ position, widths: capped })
    return false
  })
  if (!targets.length) return null
  // One transaction for every table, so a document with two wide tables is one
  // undo. The writes keep each table's size, so the positions stay valid.
  const transaction = state.tr
  for (const target of targets) writeColumnWidths(transaction, target.position, target.widths)
  return transaction.docChanged ? transaction : null
}
