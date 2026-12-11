/**
 * 删除行 / 删除列 with merged cells, Word's way.
 *
 * `prosemirror-tables` deletes `selectedRect(state)`, and for a caret inside a
 * merged cell that rectangle is the whole merge: a cell spanning two rows made
 * 删除行 delete both rows, content and all (the table audit's findings 4 and 5).
 * Word deletes the line the reader pointed at and lets the merge shrink, so
 * these tests pin the merge arithmetic down while keeping the two rules that
 * were fixed before: the last row/column takes the whole `table_block`, and a
 * plain table behaves exactly as it did.
 *
 * Built on `EditorState` and the real schema — no DOM, no view.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { CellSelection, TableMap, tableEditing } from 'prosemirror-tables'
import { history, undo } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { validate } from '../../src/shared/writing/schema/json.ts'
import { tableCommands } from '../../src/renderer/src/writing/editor/commands.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])

/** One cell; `span` carries colspan/rowspan (and `header`, which is not an attr). */
const cell = (body, { header = false, ...span } = {}) =>
  node(header ? 'table_header' : 'table_cell', { colspan: 1, rowspan: 1, ...span }, [para(body)])
const row = (...cells) => node('table_row', null, cells)
const tableBlock = (...rows) =>
  node('table_block', { id: 't1' }, [node('table_caption', null, [schema.text('表题')]), node('table', null, rows)])

function stateOf(block, extra = []) {
  return EditorState.create({
    doc: node('doc', { lang: 'zh', headingNumbering: true }, [block]),
    plugins: [...extra, history()]
  })
}

/** The first table_block in the document, or null. */
function tableBlockOf(state) {
  let found = null
  state.doc.descendants((item) => {
    if (!found && item.type.name === 'table_block') found = item
    return !found
  })
  return found
}

const tableOf = (state) => state.doc.child(0).child(1)

/** The children of a node, as an array (a Fragment is not one). */
function childrenOf(parent) {
  const out = []
  parent.forEach((child) => out.push(child))
  return out
}

/** A stable, readable shape: one line per row, `text:cells-colspan:rowspan`. */
function shape(state) {
  return childrenOf(tableOf(state))
    .map((tableRow) => {
      const cells = childrenOf(tableRow).map((item) => {
        const words = []
        item.descendants((inner) => {
          if (inner.isText) words.push(inner.text)
          return true
        })
        return `${words.join('')}:${item.attrs.colspan}x${item.attrs.rowspan}`
      })
      return cells.join(' ')
    })
    .map((line) => `[${line}]`)
    .join(' ')
}

/**
 * The caret position inside the paragraph of the cell whose text is `body`.
 *
 * Searched from the document, not from the table node: `Node.descendants` counts
 * positions from the node's own content start, and a caret needs a document
 * position.
 */
function textPos(state, body) {
  const found = []
  state.doc.descendants((item, pos) => {
    if (item.isText && item.text === body) found.push(pos)
    return true
  })
  assert.equal(found.length, 1, `exactly one text node reads "${body}"`)
  return found[0] + 1
}

const caretIn = (state, body) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, textPos(state, body))))

/** The position of the cell holding `body`, as `CellSelection` wants it. */
function cellAt(state, body) {
  const tableStart = 1 + state.doc.child(0).child(0).nodeSize + 1
  const $pos = state.doc.resolve(textPos(state, body))
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const role = $pos.node(depth).type.spec.tableRole
    if (role === 'cell' || role === 'header_cell') return $pos.before(depth)
  }
  throw new Error(`"${body}" is not in a cell`)
  void tableStart
}

/** A cell selection from one cell to another; the rectangle is the bounding box. */
function selectCells(state, fromBody, toBody) {
  return state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellAt(state, fromBody), cellAt(state, toBody))))
}

/** Runs a `tableCommands` entry and applies its transaction. */
function run(state, name) {
  const transaction = tableCommands[name](state)
  return transaction ? state.apply(transaction) : null
}

function assertValid(state) {
  state.doc.check()
  const result = validate(state.doc, { referenceIds: new Set(), assetNames: null })
  assert.deepEqual(result.errors, [], 'the document still validates')
  const block = tableBlockOf(state)
  if (!block) return
  // `tableEditing()` runs `fixTables` after every edit: a table with overlaps or
  // ragged rows would be silently rewritten by the next keystroke, so the edit
  // has to leave prosemirror-tables' own grid model clean too.
  assert.equal(TableMap.get(block.child(1)).problems, null, 'no table for fixTables to repair')
}

// ---------------------------------------------------------------------------
// 删除列
// ---------------------------------------------------------------------------

test('删除列：横向合并的格子里只删一列，合并缩成一列', () => {
  // Row 0: a cell merged over columns 0-1, then C. Row 1: D E F.
  let state = stateOf(tableBlock(row(cell('A', { colspan: 2, header: true }), cell('C', { header: true })), row(cell('D'), cell('E'), cell('F'))))
  assert.equal(shape(state), '[A:2x1 C:1x1] [D:1x1 E:1x1 F:1x1]')
  let map = TableMap.get(tableOf(state))
  assert.deepEqual([map.width, map.height], [3, 2], 'precondition: a 3-column table')

  state = caretIn(state, 'A')
  const after = run(state, 'deleteColumn')
  assert.equal(
    shape(after),
    '[A:1x1 C:1x1] [E:1x1 F:1x1]',
    'one column gone: the merge shrinks and keeps its words, the column beside it goes'
  )
  map = TableMap.get(tableOf(after))
  assert.deepEqual([map.width, map.height], [2, 2])
  assertValid(after)
})

test('删除列：合并盖满整行（colspan 2 / 2 列）不再删整张表', () => {
  let state = stateOf(tableBlock(row(cell('A', { colspan: 2, header: true })), row(cell('D'), cell('E'))))
  state = caretIn(state, 'A')
  const after = run(state, 'deleteColumn')
  assert.equal(shape(after), '[A:1x1] [E:1x1]', 'the table survives as one column')
  assertValid(after)
  // …and that one column is now the last one: 删除列 takes the block, as before.
  const last = run(caretIn(after, 'A'), 'deleteColumn')
  assert.equal(last.doc.toString().includes('table_block'), false)
})

test('删除列：没有合并时与原来完全一致（3 列删中间一列）', () => {
  let state = stateOf(tableBlock(row(cell('A', { header: true }), cell('B', { header: true }), cell('C', { header: true })), row(cell('D'), cell('E'), cell('F'))))
  state = caretIn(state, 'B')
  const after = run(state, 'deleteColumn')
  assert.equal(shape(after), '[A:1x1 C:1x1] [D:1x1 F:1x1]')
  assertValid(after)
})

test('删除列：拖过的列宽跟着被删的那一列走', () => {
  // Every cell declares one width per column it covers, as a drag writes them.
  let state = stateOf(
    tableBlock(
      row(
        node('table_header', { colspan: 2, rowspan: 1, colwidth: [100, 150] }, [para('A')]),
        node('table_header', { colspan: 1, rowspan: 1, colwidth: [200] }, [para('C')])
      ),
      row(
        node('table_cell', { colspan: 1, rowspan: 1, colwidth: [100] }, [para('D')]),
        node('table_cell', { colspan: 1, rowspan: 1, colwidth: [150] }, [para('E')]),
        node('table_cell', { colspan: 1, rowspan: 1, colwidth: [200] }, [para('F')])
      )
    )
  )
  state = caretIn(state, 'A')
  const after = run(state, 'deleteColumn')
  const widths = []
  tableOf(after).descendants((item) => {
    if (item.attrs && item.attrs.colwidth !== undefined) widths.push(item.attrs.colwidth)
    return true
  })
  assert.deepEqual(widths, [[150], [200], [150], [200]], 'the deleted column took its width with it')
  assertValid(after)
})

// ---------------------------------------------------------------------------
// 删除行
// ---------------------------------------------------------------------------

test('删除行：纵向合并的格子里只删光标所在那一行，合并内容下移到下一行', () => {
  // Column 0 is one cell over rows 0-1; column 1 is B, then C, then D.
  let state = stateOf(tableBlock(row(cell('A', { rowspan: 2, header: true }), cell('B', { header: true })), row(cell('C')), row(cell('D'), cell('E'))))
  assert.equal(shape(state), '[A:1x2 B:1x1] [C:1x1] [D:1x1 E:1x1]')
  const map = TableMap.get(tableOf(state))
  assert.deepEqual([map.width, map.height], [2, 3], 'precondition: a 3-row table')

  state = caretIn(state, 'A')
  const after = run(state, 'deleteRow')
  assert.equal(
    shape(after),
    '[A:1x1 C:1x1] [D:1x1 E:1x1]',
    'only row 0 went: the merge keeps its words in row 1 and stops spanning'
  )
  assertValid(after)
})

test('删除行：合并格被删掉的是起始行时，内容移到下一行的对应位置', () => {
  // A spans rows 0-1 in column 0; row 2 is D E.
  let state = stateOf(tableBlock(row(cell('A', { rowspan: 2, header: true }), cell('B', { header: true })), row(cell('C')), row(cell('D'), cell('E'))))
  state = caretIn(state, 'B') // still the merge's start row, but a plain cell
  const after = run(state, 'deleteRow')
  assert.equal(shape(after), '[A:1x1 C:1x1] [D:1x1 E:1x1]', 'A survives in the row that was below it')
  assertValid(after)
})

test('删除行：合并跨过的那一行（不是起始行）只让 rowspan 减一', () => {
  // A spans rows 0-1; the caret is in row 1's plain cell C.
  let state = stateOf(tableBlock(row(cell('A', { rowspan: 2, header: true }), cell('B', { header: true })), row(cell('C')), row(cell('D'), cell('E'))))
  state = caretIn(state, 'C')
  const after = run(state, 'deleteRow')
  assert.equal(shape(after), '[A:1x1 B:1x1] [D:1x1 E:1x1]', 'A stays in row 0 and stops spanning; row 1 is gone')
  assertValid(after)
})

test('删除行：选中两行（含一个跨两行的合并格）只删那两行', () => {
  // 4 rows: column 0 merged over rows 1-2.
  let state = stateOf(
    tableBlock(
      row(cell('A', { header: true }), cell('B', { header: true })),
      row(cell('C', { rowspan: 2 }), cell('D')),
      row(cell('E')),
      row(cell('F'), cell('G'))
    )
  )
  assert.equal(shape(state), '[A:1x1 B:1x1] [C:1x2 D:1x1] [E:1x1] [F:1x1 G:1x1]')
  state = selectCells(state, 'C', 'E') // rows 1-2 by the bounding box
  const after = run(state, 'deleteRow')
  assert.equal(shape(after), '[A:1x1 B:1x1] [F:1x1 G:1x1]', 'the two selected rows went, the rest stayed')
  assertValid(after)
})

test('删除行：没有合并时与原来完全一致（3 行删中间一行）', () => {
  let state = stateOf(tableBlock(row(cell('A', { header: true }), cell('B', { header: true })), row(cell('C'), cell('D')), row(cell('E'), cell('F'))))
  state = caretIn(state, 'C')
  const after = run(state, 'deleteRow')
  assert.equal(shape(after), '[A:1x1 B:1x1] [E:1x1 F:1x1]')
  assertValid(after)
})

// ---------------------------------------------------------------------------
// 与上一轮修好的规则保持一致
// ---------------------------------------------------------------------------

test('最后一行 / 最后一列仍然删掉整个 table_block', () => {
  for (const command of ['deleteRow', 'deleteColumn']) {
    const state = caretIn(stateOf(tableBlock(row(cell('A', { header: true })))), 'A')
    const transaction = tableCommands[command](state)
    assert.ok(transaction, `${command} produced a transaction`)
    const after = state.apply(transaction)
    let blocks = 0
    after.doc.descendants((item) => {
      if (item.type.name === 'table_block') blocks += 1
      return true
    })
    assert.equal(blocks, 0, `${command}: the only line takes the whole block with it`)
    assertValid(after)
  }
})

test('带 tableEditing() 的编辑器里结果一样，fixTables 没有要修的东西', () => {
  const block = tableBlock(row(cell('A', { rowspan: 2, header: true }), cell('B', { header: true })), row(cell('C')), row(cell('D'), cell('E')))
  const plain = run(caretIn(stateOf(block), 'A'), 'deleteRow')
  const withPlugin = run(caretIn(stateOf(block, [tableEditing()]), 'A'), 'deleteRow')
  assert.deepEqual(withPlugin.doc.toJSON(), plain.doc.toJSON(), 'the repair plugin changed nothing')
  assert.equal(shape(withPlugin), '[A:1x1 C:1x1] [D:1x1 E:1x1]')
  assertValid(withPlugin)
})

test('删合并格的那一列之后，一次撤销还回整张表', () => {
  let state = stateOf(tableBlock(row(cell('A', { colspan: 2, header: true })), row(cell('D'), cell('E'))))
  const before = state.doc.toJSON()
  state = caretIn(state, 'A')
  const after = run(state, 'deleteColumn')
  assert.equal(shape(after), '[A:1x1] [E:1x1]')
  let restored = null
  assert.ok(
    undo(after, (transaction) => {
      restored = after.applyTransaction(transaction).state
    })
  )
  assert.deepEqual(restored.doc.toJSON(), before, 'one ⌘Z brings the whole table back')
})
