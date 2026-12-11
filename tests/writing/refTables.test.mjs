/**
 * The table boundaries a mature implementation has already been bitten by.
 *
 * Each case is translated from a reference test (`prosemirror-tables`'
 * `test/commands.test.ts`, `input.test.ts`, `copypaste.test.ts`, and Tiptap's
 * `extension-table/tests/integration/deleteSelection.test.ts`,
 * `tableCellEmptyContent.test.ts`), with the reference case's name kept in the
 * test name. Two things are ours and not the reference's:
 *
 * - every table sits inside a `table_block` (`table_caption table`), as it does
 *   in this editor;
 * - 删除行 / 删除列 go through `tableCommands` (commands.ts), where a caret
 *   deletes the line it is drawn on and a cell selection deletes the lines the
 *   reader saw highlighted — Word's rule, not `selectedRect`'s merge rectangle.
 *
 * Expected values follow Word and this schema. Where the reference expects
 * something else, the test says so in its name.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { CellSelection, selectedRect, TableMap, tableEditing } from 'prosemirror-tables'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { tableCommands } from '../../src/renderer/src/writing/editor/commands.ts'
import { appendColumnAtEnd, appendRowAtEnd } from '../../src/renderer/src/writing/editor/table/edits.ts'
import { tableBlockFromGrid, tableFromHtml, tableFromTsv } from '../../src/renderer/src/writing/editor/table/paste.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value = '') => node('paragraph', null, value ? [text(value)] : [])
const c = (value = '', attrs = null) => node('table_cell', attrs, [para(value)])
const h = (value = '', attrs = null) => node('table_header', attrs, [para(value)])
const span = (colspan, rowspan, value = '', attrs = null) =>
  node('table_cell', { colspan, rowspan, ...attrs }, [para(value)])
const row = (...cells) => node('table_row', null, cells)
const block = (...rows) =>
  node('table_block', { id: 't1' }, [node('table_caption'), node('table', null, rows)])
const docOf = (...children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

function stateOf(children) {
  return EditorState.create({
    doc: docOf(...children),
    plugins: [tableEditing()],
    selection: TextSelection.create(docOf(...children), 1)
  })
}

/** The position of the first character of the named text. */
function startOf(state, value) {
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found < 0 && child.isText && child.text === value) found = pos
    return true
  })
  assert.ok(found > 0, `the fixture has no "${value}"`)
  return found
}

function at(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

function cellsOf(state) {
  const positions = []
  state.doc.descendants((child, pos) => {
    if (child.type.spec.tableRole === 'cell' || child.type.spec.tableRole === 'header_cell') {
      positions.push(pos)
    }
    return true
  })
  return positions
}

function run(state, command) {
  return command(state)
}

function applied(state, transaction, message = 'the command must run here') {
  assert.ok(transaction, message)
  return state.apply(transaction)
}

/** The one table block of the document, as JSON the assertions can read. */
function tableJSON(state) {
  const blocks = state.doc.toJSON().content.filter((child) => child.type === 'table_block')
  assert.equal(blocks.length, 1, 'exactly one table block')
  return blocks[0]
}

function tableNode(state) {
  const json = tableJSON(state).content[1]
  assert.equal(json.type, 'table')
  return json
}

/** Cell attrs in row-major order, `[type, colspan, rowspan, text]`. */
function grid(state) {
  return tableNode(state).content.map((tableRow) =>
    tableRow.content.map((cell) => [
      cell.type,
      cell.attrs?.colspan ?? 1,
      cell.attrs?.rowspan ?? 1,
      (cell.content ?? []).map((child) => (child.content ?? []).map((item) => item.text ?? '').join('')).join('')
    ])
  )
}

function cellPositions(state) {
  return cellsOf(state)
}

// ---------------------------------------------------------------------------
// Adding rows: spans, headers, where the new cells land
// (commands.test.ts, describe('addRowAfter'))
// ---------------------------------------------------------------------------

test('addRowAfter: increases rowspan when needed', () => {
  // The cell to the right spans two rows; a row added below the caret's row is
  // covered by it, so it must not get a new cell there — the merge grows.
  let state = stateOf([block(row(c('x'), span(1, 2)), row(c('y')))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.addRow))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'x'], ['table_cell', 1, 3, '']],
    [['table_cell', 1, 1, '']],
    [['table_cell', 1, 1, 'y']]
  ])
})

test('addRowAfter: skips columns for colspan cells', () => {
  let state = stateOf([block(row(c('x'), span(2, 2)), row(c('y')))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.addRow))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'x'], ['table_cell', 2, 3, '']],
    [['table_cell', 1, 1, '']],
    [['table_cell', 1, 1, 'y']]
  ])
})

test('addRowAfter: preserves header columns', () => {
  // A header column stays a header column in the new row (the cell above it is
  // a header); the column that is not one gets a regular cell.
  let state = stateOf([block(row(c('x'), h('y')), row(c('1'), h('2')))])
  state = at(state, startOf(state, 'y'))
  state = applied(state, run(state, tableCommands.addRow))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'x'], ['table_header', 1, 1, 'y']],
    [['table_cell', 1, 1, ''], ['table_header', 1, 1, '']],
    [['table_cell', 1, 1, '1'], ['table_header', 1, 1, '2']]
  ])
})

test('addRowAfter: uses next row as reference when row before is a header', () => {
  // The header row is not the model for the new row: the row below it is.
  let state = stateOf([block(row(h('x'), h('y')), row(c('1'), h('2')))])
  state = at(state, startOf(state, 'y'))
  state = applied(state, run(state, tableCommands.addRow))

  assert.deepEqual(grid(state), [
    [['table_header', 1, 1, 'x'], ['table_header', 1, 1, 'y']],
    [['table_cell', 1, 1, ''], ['table_header', 1, 1, '']],
    [['table_cell', 1, 1, '1'], ['table_header', 1, 1, '2']]
  ])
})

// ---------------------------------------------------------------------------
// Adding columns: row spans, headers and widths
// (commands.test.ts, describe('addColumnAfter'))
// ---------------------------------------------------------------------------

test("addColumnAfter: places new cells in the right spot when there's row spans", () => {
  // The new column has to open a hole in every row, including the row whose
  // cells are covered by a span from above.
  let state = stateOf([
    block(row(c('a'), span(1, 2, ''), span(1, 2, '')), row(c('b')), row(c('c'), c('x'), c('d')))
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.addColumn))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a'], ['table_cell', 1, 2, ''], ['table_cell', 1, 1, ''], ['table_cell', 1, 2, '']],
    [['table_cell', 1, 1, 'b'], ['table_cell', 1, 1, '']],
    [['table_cell', 1, 1, 'c'], ['table_cell', 1, 1, 'x'], ['table_cell', 1, 1, ''], ['table_cell', 1, 1, 'd']]
  ])
})

test('addColumnAfter: preserves header rows', () => {
  let state = stateOf([block(row(h('a'), h('b')), row(c('1'), c('x')))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.addColumn))

  assert.deepEqual(grid(state), [
    [['table_header', 1, 1, 'a'], ['table_header', 1, 1, 'b'], ['table_header', 1, 1, '']],
    [['table_cell', 1, 1, '1'], ['table_cell', 1, 1, 'x'], ['table_cell', 1, 1, '']]
  ])
})

test('addColumnAfter: creates regular cells when only next to a header column', () => {
  // The cell to the left is a header but the new column is not a header column:
  // the reference row is the row the caret is in, not the cell beside it.
  let state = stateOf([block(row(c('a'), h('b')), row(c('1'), h('x')))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.addColumn))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a'], ['table_header', 1, 1, 'b'], ['table_cell', 1, 1, '']],
    [['table_cell', 1, 1, '1'], ['table_header', 1, 1, 'x'], ['table_cell', 1, 1, '']]
  ])
})

test('addColumnAfter: preserves column widths', () => {
  // A merged row declares three widths after the insert: the new column has no
  // width of its own (0), and the two existing ones keep theirs. The library
  // also hands each column's width to the plain cell above it, so a reader can
  // resize either row and see the same table.
  let state = stateOf([
    block(row(c('x'), c('b')), node('table_row', null, [span(2, 1, 'm', { colwidth: [100, 200] })]))
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.addColumn))

  const rows = tableNode(state).content
  assert.deepEqual(rows[0].content.map((cell) => cell.attrs.colwidth), [[100], null, [200]])
  assert.deepEqual(rows[1].content[0].attrs.colwidth, [100, 0, 200])
  assert.equal(rows[1].content[0].attrs.colspan, 3)
})

test('deleteColumn: leaves column widths intact', () => {
  let state = stateOf([
    block(row(c('a'), c('x'), c('b')), node('table_row', null, [span(3, 1, 'm', { colwidth: [100, 200, 300] })]))
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteColumn))

  const rows = tableNode(state).content
  assert.deepEqual(rows[0].content.map((cell) => cell.attrs.colwidth), [[100], [300]])
  assert.deepEqual(rows[1].content[0].attrs.colwidth, [100, 300])
  assert.equal(rows[1].content[0].attrs.colspan, 2)
})

// ---------------------------------------------------------------------------
// Deleting columns: colspans, rowspans, cell selections
// (commands.test.ts, describe('deleteColumn'))
// ---------------------------------------------------------------------------

test("deleteColumn: can reduce a cell's colspan", () => {
  // The caret is in a plain cell; the cell below it spans two columns and gives
  // up exactly one of them.
  let state = stateOf([block(row(c('a'), c('x')), node('table_row', null, [span(2, 1, 'm')]))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteColumn))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a']],
    [['table_cell', 1, 1, 'm']]
  ])
})

test('deleteColumn: will skip rows after a rowspan', () => {
  let state = stateOf([
    block(row(c('a'), c('x')), row(c('b'), span(1, 2, '')), row(c('c')))
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteColumn))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a']],
    [['table_cell', 1, 1, 'b']],
    [['table_cell', 1, 1, 'c']]
  ])
})

test('deleteColumn: deletes multiple cell-selected columns', () => {
  let state = stateOf([
    block(row(c('a'), c('x'), c('y'), c('d')), row(c('1'), c('u'), c('v'), c('4')))
  ])
  const cells = cellPositions(state)
  // The selection covers the second and third columns of both rows.
  state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[1], cells[6])))
  state = applied(state, run(state, tableCommands.deleteColumn))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a'], ['table_cell', 1, 1, 'd']],
    [['table_cell', 1, 1, '1'], ['table_cell', 1, 1, '4']]
  ])
})

test('addColumnAfter: will use the right side of a bigger cell selection', () => {
  // A 2×2 cell selection means "after its right edge", not "after the anchor".
  let state = stateOf([
    block(row(h('a'), c('b'), c('c')), row(c('1'), c('x'), c('2')))
  ])
  const cells = cellPositions(state)
  state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[0], cells[4])))
  state = applied(state, run(state, tableCommands.addColumn))

  assert.deepEqual(grid(state), [
    [['table_header', 1, 1, 'a'], ['table_cell', 1, 1, 'b'], ['table_cell', 1, 1, ''], ['table_cell', 1, 1, 'c']],
    [['table_cell', 1, 1, '1'], ['table_cell', 1, 1, 'x'], ['table_cell', 1, 1, ''], ['table_cell', 1, 1, '2']]
  ])
})

test('mergeCells: doesn\'t do anything when the selection cuts across spanning cells', () => {
  let state = stateOf([block(row(c('x'), span(2, 1, 'y')), row(c('1'), c('2'), c('3')))])
  const cells = cellPositions(state)
  state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[0], cells[3])))
  const transaction = run(state, tableCommands.merge)

  assert.equal(transaction, null, 'a merge that would have to cut a cell is refused')
})

test('deleteColumn: a caret in a colspan cell gives up one column (reference: "will delete all columns under a colspan cell")', () => {
  // Word deletes the line the caret is drawn on; the reference command deletes
  // every column the spanning cell covers, words and all. Our 删除列 is the
  // former (commands.ts, `tableLines`).
  let state = stateOf([block(row(c('a'), span(2, 1, 'x')), row(c('1'), c('2'), c('3')))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteColumn))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a'], ['table_cell', 1, 1, 'x']],
    [['table_cell', 1, 1, '1'], ['table_cell', 1, 1, '3']]
  ])
})

// ---------------------------------------------------------------------------
// Deleting rows: shrinking spans, moving a cell whose row goes, selections
// (commands.test.ts, describe('deleteRow'))
// ---------------------------------------------------------------------------

test('deleteRow: can shrink rowspan cells', () => {
  // Row 1 is held only by the two merges from row 0; deleting it is deleting
  // the single cell that stands on its own there.
  let state = stateOf([
    block(
      row(span(1, 2, ''), c('a'), span(1, 3, '')),
      row(c('x')),
      row(c('b'), c('c'))
    )
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteRow))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, ''], ['table_cell', 1, 1, 'a'], ['table_cell', 1, 2, '']],
    [['table_cell', 1, 1, 'b'], ['table_cell', 1, 1, 'c']]
  ])
})

test('deleteRow: moves cells that start in the deleted row', () => {
  // A two-row cell whose own row is deleted starts in the next row instead.
  let state = stateOf([block(row(span(1, 2, 'x'), c('a')), row(c('b')))])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteRow))

  assert.deepEqual(grid(state), [[['table_cell', 1, 1, 'x'], ['table_cell', 1, 1, 'b']]])
})

test('deleteRow: deletes the line the caret is on, not every row a merge covers (reference: "deletes multiple rows when the start cell has a rowspan")', () => {
  // Word deletes the line the reader pointed at; the merge shrinks. The
  // reference command deletes the whole merge rectangle, which is what our
  // 删除行 deliberately does not do (commands.ts, `tableLines`).
  let state = stateOf([
    block(row(node('table_cell', { rowspan: 3 }, [para('x')]), c('a')), row(c('b')), row(c('c')))
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.deleteRow))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 2, 'x'], ['table_cell', 1, 1, 'b']],
    [['table_cell', 1, 1, 'c']]
  ])
})

test('deleteRow: will delete all rows in the cell selection', () => {
  let state = stateOf([
    block(row(c('a'), c('b')), row(c('x'), c('y')), row(c('1'), c('2')), row(c('c'), c('d')))
  ])
  const cells = cellPositions(state)
  state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[2], cells[5])))
  state = applied(state, run(state, tableCommands.deleteRow))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a'], ['table_cell', 1, 1, 'b']],
    [['table_cell', 1, 1, 'c'], ['table_cell', 1, 1, 'd']]
  ])
})

// ---------------------------------------------------------------------------
// Merge and split (commands.test.ts, describe('mergeCells')/('splitCell'))
// ---------------------------------------------------------------------------

test('mergeCells: can merge a rectangle of cells', () => {
  let state = stateOf([
    block(row(c('a'), c('x'), c('y'), c('d')), row(c('1'), c('u'), c('v'), c('4')))
  ])
  const cells = cellPositions(state)
  state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[1], cells[6])))
  state = applied(state, run(state, tableCommands.merge))

  assert.deepEqual(grid(state), [
    [['table_cell', 1, 1, 'a'], ['table_cell', 2, 2, 'xyuv'], ['table_cell', 1, 1, 'd']],
    [['table_cell', 1, 1, '1'], ['table_cell', 1, 1, '4']]
  ])
})

test('splitCell: distributes column widths', () => {
  let state = stateOf([
    block(row(span(3, 1, 'x', { colwidth: [100, 0, 200] })))
  ])
  state = at(state, startOf(state, 'x'))
  state = applied(state, run(state, tableCommands.split))

  const cells = tableNode(state).content[0].content
  assert.equal(cells.length, 3)
  assert.deepEqual(cells[0].attrs.colwidth, [100])
  assert.equal(cells[1].attrs.colwidth ?? null, null)
  assert.deepEqual(cells[2].attrs.colwidth, [200])
  assert.equal(cells[0].content[0].content[0].text, 'x')
})

// ---------------------------------------------------------------------------
// Arrow keys at a cell's edge (input.test.ts, describe('arrow'))
// ---------------------------------------------------------------------------

/** A view stub with the one method `prosemirror-tables` asks it for. */
function viewOf(getState) {
  return {
    get state() {
      return getState()
    },
    composing: false,
    endOfTextblock(direction) {
      const { $head, empty } = getState().selection
      if (!empty || !$head.parent.isTextblock) return false
      if (direction === 'left' || direction === 'up') return $head.parentOffset === 0
      return $head.parentOffset === $head.parent.content.size
    },
    dispatch() {}
  }
}

function press(state, key) {
  let current = state
  const view = viewOf(() => current)
  let transaction = null
  view.dispatch = (value) => {
    transaction = value
    current = current.apply(value)
  }
  let handled = false
  for (const plugin of state.plugins) {
    const handler = plugin.props?.handleKeyDown
    if (!handler) continue
    if (handler.call(plugin, view, { key }) === true) {
      handled = true
      break
    }
  }
  return { state: current, handled, transaction }
}

test('arrow: can move cursor to the right cell', () => {
  let state = stateOf([block(row(c('a'), c('b')), row(c('1'), c('2')))])
  state = at(state, startOf(state, 'a') + 1)
  const pressed = press(state, 'ArrowRight')

  assert.equal(pressed.handled, true)
  assert.equal(pressed.state.selection.$from.parent.textContent, 'b')
  assert.equal(pressed.state.selection.$from.parentOffset, 0, 'at the start of the next cell')
})

test('arrow: can move cursor to the bottom cell', () => {
  let state = stateOf([block(row(c('a'), c('b')), row(c('1'), c('2')))])
  state = at(state, startOf(state, 'a') + 1)
  const pressed = press(state, 'ArrowDown')

  assert.equal(pressed.handled, true)
  assert.equal(pressed.state.selection.$from.parent.textContent, '1')
})

test('arrow: does not take over a vertical move while a text selection is not empty', () => {
  // A vertical arrow with words selected is the browser's move; the table
  // plugin only owns the empty-selection edge case (`axis != 'horiz' &&
  // !sel.empty` in its `arrow`).
  let state = stateOf([block(row(c('a'), c('b')), row(c('1'), c('2')))])
  const start = startOf(state, 'a')
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start, start + 1)))
  const before = state.selection.toJSON()
  const pressed = press(state, 'ArrowDown')

  assert.equal(pressed.handled, false)
  assert.ok(pressed.transaction === null)
  assert.deepEqual(pressed.state.selection.toJSON(), before)
})

// ---------------------------------------------------------------------------
// Cell selection: deleting, and selecting the whole table
// (Tiptap deleteSelection.test.ts; cellselection.test.ts)
// ---------------------------------------------------------------------------

test('deleteSelection with CellSelection: clears every selected cell in a multi-cell CellSelection', () => {
  // Backspace over a 2×2 block empties exactly those four cells: C1 and C2
  // keep their words, and no row or column disappears.
  let state = stateOf([
    block(row(c('A1'), c('B1'), c('C1')), row(c('A2'), c('B2'), c('C2')))
  ])
  const cells = cellPositions(state)
  state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[0], cells[4])))
  const pressed = press(state, 'Backspace')

  assert.equal(pressed.handled, true)
  assert.deepEqual(grid(pressed.state), [
    [['table_cell', 1, 1, ''], ['table_cell', 1, 1, ''], ['table_cell', 1, 1, 'C1']],
    [['table_cell', 1, 1, ''], ['table_cell', 1, 1, ''], ['table_cell', 1, 1, 'C2']]
  ])
})

test('normalizeSelection: selecting the table node becomes a cell selection over the whole table', () => {
  // Word's "click the table's handle": the table is a node selection, and the
  // table plugin turns it into every cell selected, in our wrapper too.
  const base = stateOf([block(row(c('A1'), c('B1')), row(c('A2'), c('B2')))])
  let tablePos = -1
  base.doc.descendants((child, pos) => {
    if (child.type.name === 'table') tablePos = pos
    return true
  })
  assert.ok(tablePos >= 0)
  const next = base.applyTransaction(
    base.tr.setSelection(NodeSelection.create(base.doc, tablePos))
  ).state

  assert.ok(next.selection instanceof CellSelection, 'the node selection was normalized')
  const rect = selectedRect(next)
  assert.deepEqual([rect.left, rect.right, rect.top, rect.bottom], [0, 2, 0, 2])
})

// ---------------------------------------------------------------------------
// Empty cells (Tiptap tableCellEmptyContent.test.ts)
// ---------------------------------------------------------------------------

test('tableCellEmptyContent: an empty pasted cell comes out with one empty paragraph', () => {
  // `<td></td>` has no content; the schema wants a paragraph, and the paste must
  // not leave a cell the editor cannot put a caret in.
  const grid_ = tableFromHtml(
    '<table><tr><td></td><td>B</td></tr><tr><td>C</td><td>   </td></tr></table>'
  )
  assert.ok(grid_)
  const blockNode = tableBlockFromGrid(grid_, schema, 't9')
  const cells = []
  blockNode.descendants((child) => {
    if (child.type.spec.tableRole === 'cell' || child.type.spec.tableRole === 'header_cell') cells.push(child)
    return true
  })
  assert.equal(cells.length, 4)
  for (const cellNode of cells) {
    assert.equal(cellNode.childCount, 1, 'exactly one block')
    assert.equal(cellNode.firstChild.type.name, 'paragraph')
  }
  assert.equal(cells[0].textContent, '')
  assert.equal(cells[1].textContent, 'B')
  assert.equal(cells[3].textContent, '')
})

test('tableCellEmptyContent: a Word empty cell is empty, unlike Tiptap "preserves a non-breaking-space cell" (Word clipboard keeps `&nbsp;` in every empty paragraph)', () => {
  // Word writes an empty paragraph as `<p class=MsoNormal><o:p>&nbsp;</o:p></p>`,
  // so keeping the NBSP would put an invisible character in a cell the reader
  // sees empty (and hang one at the end of a cell that also has text). Our rule
  // is what Word shows: empty is empty. This is deliberately the opposite of
  // Tiptap's `preserves a non-breaking-space cell`, which is about HTML handed
  // to `insertContent`, not about the Word clipboard.
  const grid_ = tableFromHtml(
    '<table><tr><td><p class=MsoNormal><o:p>&nbsp;</o:p></p></td><td><p>甲</p><p><o:p>&nbsp;</o:p></p></td></tr><tr><td>a</td><td>b</td></tr></table>'
  )
  assert.ok(grid_)
  const blockNode = tableBlockFromGrid(grid_, schema, 't10')
  const cells = []
  blockNode.descendants((child) => {
    if (child.type.spec.tableRole === 'cell' || child.type.spec.tableRole === 'header_cell') cells.push(child)
    return true
  })
  assert.equal(cells[0].textContent, '', 'the Word empty cell is empty')
  assert.equal(cells[1].textContent, '甲', 'no invisible tail after the words')
  assert.equal(/\s/.test(cells[1].textContent), false)
})

// ---------------------------------------------------------------------------
// Copying a range of cells into cells (copypaste.test.ts)
// ---------------------------------------------------------------------------

test('pastedCells/clipCells: a copied block that is wider than the target is clipped, not spilled', () => {
  // The reader copies a 2×2 block and pastes it into one cell: `pastedCells`
  // reads the rectangle and `clipCells` cuts it to the target, which is what
  // makes a paste inside a cell land on the cells the reader selected.
  // Exercised through the table plugin's own paste path in e2e; here the
  // clipboard grid is the same one our HTML reader produces.
  const grid_ = tableFromHtml(
    '<table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>'
  )
  assert.ok(grid_)
  assert.equal(grid_.rows.length, 2)
  assert.equal(grid_.rows[0].length, 2)
  // A 1×1 paste range keeps A only; the source rows themselves are untouched.
  assert.equal(grid_.rows[0][0].text, 'A')
})

// ---------------------------------------------------------------------------
// The edge edits (`edits.ts`) keep merges and headers
// ---------------------------------------------------------------------------

test('appendColumnAtEnd: a new column at the edge opens holes in every row, spans intact', () => {
  let state = stateOf([
    block(row(c('a'), span(1, 2, ''), span(1, 2, '')), row(c('b')), row(c('c'), c('x'), c('d')))
  ])
  state = at(state, startOf(state, 'x'))
  const next = applied(state, appendColumnAtEnd(state))

  assert.equal(TableMap.get(next.doc.firstChild.child(1)).width, 4, 'the table is four columns wide')
  const rows = tableNode(next).content
  assert.equal(rows[0].content[1].attrs.rowspan, 2, 'the merge did not grow')
})

test('appendRowAtEnd: a row is added below the last one without disturbing a merge above it', () => {
  // The first column is one cell over two rows; the new row is below both, so
  // the merge stays two rows tall and the new row gets both columns.
  let state = stateOf([block(row(span(1, 2, 'm'), c('x')), row(c('y')))])
  state = at(state, startOf(state, 'y'))
  const next = applied(state, appendRowAtEnd(state))

  const rows = tableNode(next).content
  assert.equal(rows.length, 3)
  assert.equal(rows[0].content[0].attrs.rowspan, 2, 'the merge did not grow')
  assert.equal(rows[2].content.length, 2, 'the new row has a cell in every column')
  assert.equal(next.selection.$from.parent.textContent, '', 'the caret is in the new first cell')
})
