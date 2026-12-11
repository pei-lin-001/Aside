import assert from 'node:assert/strict'
import test from 'node:test'

import { manuscriptSchema as schema } from '../src/shared/writing/schema/schema.ts'
import { moveCell, pickerCell, pickerLabel, PICKER_MAX } from '../src/renderer/src/writing/editor/table/grid.ts'
import {
  tableBlockFromGrid,
  tableFromClipboard,
  tableFromHtml,
  tableFromTsv
} from '../src/renderer/src/writing/editor/table/paste.ts'
import {
  capTableWidths,
  cellColumnWidths,
  clampColumnWidths,
  layoutDelta,
  MIN_COLUMN_WIDTH,
  setColumnWidths,
  tableColumnWidths
} from '../src/renderer/src/writing/editor/table/widths.ts'
import { EditorState, TextSelection } from 'prosemirror-state'
import { appendColumnAtEnd, appendRowAtEnd, caretTablePosition } from '../src/renderer/src/writing/editor/table/edits.ts'

/**
 * The table group's own arithmetic, without a browser.
 *
 * Four things here decide what a table is: the size the picker is pointing at,
 * the grid a paste turns into, the widths a drag is allowed to leave behind, and
 * the widths a drag writes down so the page prints what the author saw. The DOM —
 * the picker's grid, the grips, the plus signs, the measuring — is checked in
 * `e2e/writing-table.e2e.mjs`, where a real pointer reaches it.
 */

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value) => node('paragraph', null, typeof value === 'string' ? [text(value)] : (value ?? []))

// --- the size picker -------------------------------------------------------

test('the picker points at a cell inside its grid, whatever it is asked for', () => {
  assert.deepEqual(pickerCell(3, 4), { row: 3, col: 4 })
  assert.deepEqual(pickerCell(0, 0), { row: 1, col: 1 })
  assert.deepEqual(pickerCell(99, 99), { row: PICKER_MAX, col: PICKER_MAX })
  assert.deepEqual(pickerCell(2.6, 1.2), { row: 3, col: 1 })
})

test('arrow keys move the size by one and stop at the edges', () => {
  const start = pickerCell(1, 1)
  assert.deepEqual(moveCell(start, 1, 0), { row: 2, col: 1 })
  assert.deepEqual(moveCell(start, 0, 1), { row: 1, col: 2 })
  // No wrap: up from the first row is the first row, right from the last is the last.
  assert.deepEqual(moveCell(start, -1, -1), { row: 1, col: 1 })
  assert.deepEqual(moveCell(pickerCell(PICKER_MAX, PICKER_MAX), 1, 1), {
    row: PICKER_MAX,
    col: PICKER_MAX
  })
})

test('the label under the grid is rows, then columns', () => {
  assert.equal(pickerLabel(pickerCell(4, 3)), '4 × 3')
  assert.equal(pickerLabel(pickerCell(1, 1)), '1 × 1')
  // What the label says is what the picker inserts: four rows, three columns.
  const block = tableBlockFromGrid(
    {
      caption: '',
      rows: Array.from({ length: 4 }, (_, row) =>
        Array.from({ length: 3 }, (_, col) => ({ header: row === 0, colspan: 1, rowspan: 1, text: `${row}${col}` }))
      )
    },
    schema,
    't1'
  )
  const table = block.child(1)
  assert.equal(table.childCount, 4)
  assert.equal(table.firstChild.childCount, 3)
})

// --- pasted spreadsheets ---------------------------------------------------

test('a tab-separated block becomes a grid, first row as the header', () => {
  const grid = tableFromTsv('方法\tPSNR\tSAM\n双三次\t36.12\t6.41\n本文\t41.01\t3.18\n')
  assert.ok(grid)
  assert.equal(grid.rows.length, 3)
  assert.deepEqual(
    grid.rows.map((row) => row.map((cell) => cell.header)),
    [
      [true, true, true],
      [false, false, false],
      [false, false, false]
    ]
  )
  assert.deepEqual(
    grid.rows[1].map((cell) => cell.text),
    ['双三次', '36.12', '6.41']
  )
})

test('a TSV cell keeps its inner spaces and comes out empty when it is empty', () => {
  const grid = tableFromTsv('a\tb\n  3 个  \t\n')
  assert.ok(grid)
  assert.deepEqual(
    grid.rows[1].map((cell) => cell.text),
    ['3 个', '']
  )
  const block = tableBlockFromGrid(grid, schema, 't2')
  const table = block.child(1)
  // An empty cell still holds one empty paragraph, which is what the schema wants.
  const empty = table.child(1).child(1)
  assert.equal(empty.type.name, 'table_cell')
  assert.equal(empty.childCount, 1)
  assert.equal(empty.textContent, '')
})

test('text that is not a grid is not a table', () => {
  assert.equal(tableFromTsv(''), null)
  assert.equal(tableFromTsv('只有一行\t两个格'), null)
  assert.equal(tableFromTsv('一行\n二行\n三行'), null)
  assert.equal(tableFromTsv('a\tb\nc'), null)
  // A paragraph with a stray tab: one line, so the text group's paste keeps it.
  assert.equal(tableFromTsv('一句带\t制表符的话'), null)
})

test('a pasted HTML table keeps its merges and the first row is the header', () => {
  const html = `<table>
    <caption>三种方法的指标</caption>
    <thead><tr><th rowspan="2">方法</th><th colspan="2">误差</th></tr>
    <tr><th>PSNR</th><th>SAM</th></tr></thead>
    <tbody><tr><td style="background:red;font-weight:bold"><b>本文</b></td><td>41.01</td><td>3.18</td></tr></tbody>
  </table>`
  const grid = tableFromHtml(html)
  assert.ok(grid)
  assert.equal(grid.caption, '三种方法的指标')
  assert.deepEqual(
    grid.rows.map((row) => row.map((cell) => [cell.colspan, cell.rowspan, cell.header, cell.text])),
    [
      [
        [1, 2, true, '方法'],
        [2, 1, true, '误差']
      ],
      [
        [1, 1, true, 'PSNR'],
        [1, 1, true, 'SAM']
      ],
      [
        [1, 1, false, '本文'],
        [1, 1, false, '41.01'],
        [1, 1, false, '3.18']
      ]
    ]
  )
  // The source's styling is dropped with its marks: the cell holds plain text.
  const block = tableBlockFromGrid(grid, schema, 't3')
  const body = block.child(1).child(2).child(0)
  assert.equal(body.textContent, '本文')
  assert.equal(body.firstChild.firstChild.marks.length, 0)
})

test('celled HTML with word-wrapped lines is one line per cell', () => {
  const grid = tableFromHtml(
    '<table><tr><td>a<br>b</td><td> a\n   b </td></tr><tr><td>x</td><td>y</td></tr></table>'
  )
  assert.ok(grid)
  assert.deepEqual(
    grid.rows[0].map((cell) => cell.text),
    ['a b', 'a b']
  )
})

test('a span that runs past the last row is cut to the rows that exist', () => {
  const grid = tableFromHtml(
    '<table><tr><td rowspan="9">a</td><td>b</td></tr><tr><td>c</td></tr></table>'
  )
  assert.ok(grid)
  assert.equal(grid.rows[0][0].rowspan, 2)
})

test('HTML without a table, or with a one-row table, is left to the text group', () => {
  assert.equal(tableFromHtml('<p>一段话</p>'), null)
  assert.equal(tableFromHtml('<table><tr><td>a</td><td>b</td></tr></table>'), null)
})

test('the clipboard is read as HTML first, tab-separated text second', () => {
  const html = '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>'
  assert.deepEqual(tableFromClipboard(html, '1\t2\n3\t4')?.rows[0][0].text, 'a')
  assert.deepEqual(tableFromClipboard('', '1\t2\n3\t4')?.rows[0][0].text, '1')
  assert.equal(tableFromClipboard('', '普通的一句话'), null)
})

// --- column widths ---------------------------------------------------------

test('widths that fit the measure are left alone', () => {
  assert.deepEqual(clampColumnWidths([200, 300], 600), [200, 300])
  assert.deepEqual(clampColumnWidths([200, 300], 500), [200, 300])
  assert.deepEqual(clampColumnWidths([], 500), [])
})

test('widths wider than the measure give up the same share, keeping their proportion', () => {
  assert.deepEqual(clampColumnWidths([600, 600], 900), [450, 450])
  assert.deepEqual(clampColumnWidths([300, 300, 600], 600), [150, 150, 300])
})

test('no column is capped below the drag floor, even when that leaves no room', () => {
  const widths = clampColumnWidths([500, 500], 60)
  assert.ok(widths.every((width) => width >= Math.min(MIN_COLUMN_WIDTH, 30)))
  assert.equal(widths.reduce((sum, width) => sum + width, 0), 60)
})

test('a pointer offset becomes layout pixels at whatever the sheet is painted at', () => {
  // 100%: the pointer's own pixels are the page's.
  assert.equal(layoutDelta(60, 1), 60)
  // A fitted A4 in a narrow pane: the same 60px of drag moves the edge 86.3px of
  // page, which is the width the column has to be written down as.
  assert.ok(Math.abs(layoutDelta(60, 0.695) - 86.33) < 0.01)
  assert.equal(layoutDelta(-60, 0.5), -120)
  // A view that is not laid out yet asks for no conversion rather than a division.
  assert.equal(layoutDelta(60, 0), 60)
  assert.equal(layoutDelta(60, Number.NaN), 60)
})

test('the cap reads the widths the table declares and writes them back', () => {
  const table = (widths) =>
    node('table', null, [
      node('table_row', null, [
        node('table_header', { colwidth: widths }, [para('a')]),
        node('table_header', { colwidth: [widths?.[1] ?? null] }, [para('b')])
      ]),
      node('table_row', null, [
        node('table_cell', { colwidth: widths }, [para('1')]),
        node('table_cell', { colwidth: [widths?.[1] ?? null] }, [para('2')])
      ])
    ])
  const declared = table([700, 500])
  assert.deepEqual(tableColumnWidths(declared), [700, 500])
  assert.equal(tableColumnWidths(table([null, null])), null)

  const doc = node('doc', { lang: 'zh' }, [
    node('table_block', { id: 't' }, [node('table_caption'), declared])
  ])
  const state = EditorState.create({ doc, schema })
  const capped = capTableWidths(state, 600)
  assert.ok(capped)
  const after = capped.doc.child(0).child(1)
  const widths = tableColumnWidths(after)
  assert.equal(
    widths.reduce((sum, width) => sum + width, 0),
    600
  )
  assert.deepEqual(widths, clampColumnWidths([700, 500], 600))
  // Both rows carry the same widths afterwards, not only the row the drag was in.
  assert.deepEqual(after.child(1).child(1).attrs.colwidth, [widths[1]])

  // A table that already fits produces no step: an empty undo is not an edit.
  assert.equal(capTableWidths(EditorState.create({ doc: capped.doc, schema }), 600), null)
})

// --- the two edge edits ---------------------------------------------------

/** A 2×2 table (header row) inside a paragraph-free document, caret in A1. */
function tableState(rows = 2, cols = 2) {
  const table = node(
    'table',
    null,
    Array.from({ length: rows }, (_, row) =>
      node(
        'table_row',
        null,
        Array.from({ length: cols }, (_, col) =>
          node(row === 0 ? 'table_header' : 'table_cell', null, [para(`${row}${col}`)])
        )
      )
    )
  )
  const doc = node('doc', { lang: 'zh' }, [
    node('table_block', { id: 't' }, [node('table_caption'), table])
  ])
  // The caret in the first cell: table_block start + caption + table + row + cell + paragraph.
  return EditorState.create({ doc, schema, selection: TextSelection.create(doc, 8) })
}

test('a row is appended below the last one, with the caret in its first cell', () => {
  const state = tableState(2, 2)
  const next = appendRowAtEnd(state)
  assert.ok(next)
  const table = next.doc.child(0).child(1)
  assert.equal(table.childCount, 3)
  assert.equal(table.child(2).childCount, 2)
  // The new last row is body cells, and the caret stands in its first cell.
  assert.equal(table.child(2).child(0).type.name, 'table_cell')
  const $caret = next.selection.$from
  assert.equal($caret.parent.textContent, '')
  assert.equal($caret.parent.type.name, 'paragraph')
  assert.equal($caret.node($caret.depth - 2).type.name, 'table_row')
  // It is the third row, not the first one the caret was in.
  assert.equal($caret.node($caret.depth - 2).textContent, '')
  assert.equal(table.child(2).textContent, '')
})

test('a column is appended after the last one, leaving the caret where it was', () => {
  const state = tableState(2, 2)
  const next = appendColumnAtEnd(state)
  assert.ok(next)
  const table = next.doc.child(0).child(1)
  table.forEach((row) => assert.equal(row.childCount, 3))
  // The header row stays a header row.
  assert.equal(table.firstChild.child(2).type.name, 'table_header')
  assert.equal(table.lastChild.child(2).type.name, 'table_cell')
  // The caret is still inside the first cell.
  assert.equal(next.selection.$from.parent.textContent, '00')
})

test('the edge edits only act inside a table', () => {
  const doc = node('doc', { lang: 'zh' }, [para('正文')])
  const state = EditorState.create({ doc, schema, selection: TextSelection.create(doc, 2) })
  assert.equal(appendRowAtEnd(state), null)
  assert.equal(appendColumnAtEnd(state), null)
})

test('a cap keeps the column that was dragged wider than the rest', () => {
  // What the browser leaves after a drag: three squeezed columns and the one the
  // author widened. The floor (`MIN_COLUMN_WIDTH`) must not eat the intent.
  const capped = clampColumnWidths([46, 56, 48, 477], 488)
  assert.equal(capped.reduce((sum, width) => sum + width, 0), 488)
  assert.ok(capped.every((width) => width >= MIN_COLUMN_WIDTH))
  assert.equal(Math.max(...capped), capped[3], '拖宽的那一列仍然最宽')
  assert.ok(capped[3] > 300, `拖宽的那一列仍是主导：${capped.join(',')}`)
})

test('a column too narrow to use takes its floor from the widest one', () => {
  // A one-pixel column beside a very wide one: the narrow one keeps the floor and
  // the wide one gives up exactly what the floor cost.
  const capped = clampColumnWidths([1, 999], 100)
  assert.deepEqual(capped, [MIN_COLUMN_WIDTH, 100 - MIN_COLUMN_WIDTH])
  assert.equal(capped.reduce((sum, width) => sum + width, 0), 100)
})

// --- the widths a drag writes down ----------------------------------------

/** 3 columns: the first row merges the first two, the second row is plain. */
function mergedTable() {
  return node('table', null, [
    node('table_row', null, [
      node('table_header', { colspan: 2 }, [para('合并')]),
      node('table_header', null, [para('c')])
    ]),
    node('table_row', null, [
      node('table_cell', null, [para('1')]),
      node('table_cell', null, [para('2')]),
      node('table_cell', null, [para('3')])
    ])
  ])
}

test('every cell of a table takes the width of each column it covers', () => {
  // A merged cell is one cell and carries both of its columns' widths: that is
  // what prosemirror-tables reads back when it lays the column group out.
  const cells = cellColumnWidths(mergedTable(), [120, 200, 280])
  assert.deepEqual(
    cells.map(({ column, colwidth }) => ({ column, colwidth })),
    [
      { column: 0, colwidth: [120, 200] },
      { column: 2, colwidth: [280] },
      { column: 0, colwidth: [120] },
      { column: 1, colwidth: [200] },
      { column: 2, colwidth: [280] }
    ]
  )
  // A list that is not one width per column says nothing at all.
  assert.deepEqual(cellColumnWidths(mergedTable(), [120, 200]), [])
})

test('a row of measured widths becomes one step that declares every column', () => {
  const doc = node('doc', { lang: 'zh' }, [
    node('table_block', { id: 't' }, [node('table_caption'), mergedTable()])
  ])
  const state = EditorState.create({ doc, schema })
  let tablePos = -1
  state.doc.descendants((node_, pos) => {
    if (node_.type.name === 'table') {
      tablePos = pos
      return false
    }
    return true
  })
  assert.ok(tablePos > 0)

  // The widths a drag measured on screen, in px: three columns, none declared.
  assert.equal(tableColumnWidths(state.doc.nodeAt(tablePos)), null)
  const step = setColumnWidths(state, tablePos, [120, 200, 280])
  assert.ok(step, '一笔事务')
  const next = state.apply(step)
  // Five cells (the merged header counts once), one step each: nothing is left
  // undeclared for a later reader to guess at.
  assert.equal(step.steps.length, 5, '五个单元格各一处')
  assert.deepEqual(tableColumnWidths(next.doc.nodeAt(tablePos)), [120, 200, 280])
  // Both rows say the same thing, so no reader of the document has to guess.
  const table = next.doc.nodeAt(tablePos)
  assert.deepEqual(table.child(0).child(0).attrs.colwidth, [120, 200])
  assert.deepEqual(table.child(1).child(2).attrs.colwidth, [280])

  // The same widths again are no edit: an empty undo is a step the author did
  // not make.
  assert.equal(setColumnWidths(next, tablePos, [120, 200, 280]), null)
})
