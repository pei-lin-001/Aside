/**
 * The Word table contract, and the bug that made tables disappear.
 *
 * Audit item 18 (docs/plan/writing-friction.md) read the app's own .docx back
 * and found `<w:tbl>` zero times while the caption 「表 1」 was still there. The
 * table node reached the exporter (an empty table would still be a `<w:tbl>`),
 * so what the audit saw was Word refusing a table whose grid it could not
 * trust: `deriveGrid` never released a column once a cell in an earlier row had
 * occupied it, so a 5-row, 4-column table was written with 16 grid columns and
 * 4 cells per row. Word repairs or drops such a table. This file pins both the
 * structure (grid columns == the widest row of cells) and the content.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { unzipSync, strFromU8 } from 'fflate'

import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { buildPlan } from '../../src/main/writing/export/plan.ts'
import { TEXT_WIDTH, textWidthPx } from '../../src/main/writing/export/word/styles.ts'
import { clampColumnWidths } from '../../src/renderer/src/writing/editor/table/widths.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { hsisrManuscript, hsisrReferences } from '../fixtures/writing/hsisr.mjs'

const ASSETS = join(import.meta.dirname, '..', '..', 'tests', 'fixtures', 'writing', 'assets')

const text = (value) => ({ type: 'text', text: value })
const paragraph = (...content) => ({ type: 'paragraph', content })
const cell = (value, attrs = {}) => ({
  type: 'table_cell',
  attrs: { colspan: 1, rowspan: 1, colwidth: null, ...attrs },
  content: [paragraph(text(value))]
})
const header = (value, attrs = {}) => ({ ...cell(value, attrs), type: 'table_header' })
const row = (...cells) => ({ type: 'table_row', content: cells })
const tableBlock = (rows, { id = 't1', grid = null } = {}) => ({
  type: 'table_block',
  attrs: { id, align: 'center' },
  content: [
    { type: 'table_caption', content: [text('四种方法的指标')] },
    { type: 'table', attrs: { grid }, content: rows }
  ]
})

/** A manuscript with exactly one table, as the editor would hold it. */
function manuscriptWithTable(rows, options) {
  return {
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [text('表格导出')] },
        paragraph(text('表格之前的一段。')),
        tableBlock(rows, options),
        paragraph(text('表格之后的一段。'))
      ]
    },
    references: []
  }
}

async function exportXml(manuscript) {
  const doc = schema.nodeFromJSON(manuscript.doc)
  const result = await buildDocx({
    doc,
    references: manuscript.references,
    assetsDir: ASSETS,
    baseName: 'table'
  })
  const entries = unzipSync(result.data)
  return { xml: strFromU8(entries['word/document.xml']), result }
}

const tableOf = (xml) => {
  const match = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)
  assert.ok(match, 'the .docx has a <w:tbl>')
  return match[0]
}
const gridOf = (table) => [...table.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]))

test('the seeded five-row table exports as a table, with every cell text', async () => {
  const raw = hsisrManuscript()
  const { xml } = await exportXml({ doc: raw.doc, references: hsisrReferences() })
  const table = tableOf(xml)
  assert.equal((xml.match(/<w:tbl>/g) ?? []).length, 1, 'exactly one table')
  for (const value of ['方法', 'PSNR / dB', '双三次插值', '36.12', '深度网络（同分布）', '0.013']) {
    assert.ok(table.includes(`>${value}<`), `cell text 「${value}」 is in the table`)
  }
  assert.ok(xml.includes('三种方法在 Pavia Centre 上的指标对比'), 'the caption is still there')
})

test('the grid has one column per cell: 5 rows of 4 cells is 4 grid columns, not 16', async () => {
  const rows = [
    row(header('方法'), header('PSNR'), header('SAM'), header('RMSE')),
    ...Array.from({ length: 4 }, (_, index) => row(cell(`行${index}`), cell('1'), cell('2'), cell('3')))
  ]
  const plan = buildPlan(schema.nodeFromJSON(manuscriptWithTable(rows).doc), [])
  const table = plan.blocks.find((block) => block.kind === 'table')
  assert.equal(table.grid.length, 4, 'the plan grid is four columns wide')

  const xml = (await exportXml(manuscriptWithTable(rows))).xml
  const wordTable = tableOf(xml)
  assert.equal(gridOf(wordTable).length, 4, 'w:tblGrid has four columns')
  // Every row must ask for all four grid columns; a row with fewer cells than
  // the grid is what Word repairs on open.
  for (const rowXml of wordTable.split('<w:tr>').slice(1)) {
    const cells = (rowXml.match(/<w:tc>/g) ?? []).length
    assert.equal(cells, 4)
  }
})

test('a cell’s colwidth becomes the column width, px → twips, scaled to the text column', async () => {
  const rows = [
    row(header('窄', { colwidth: [60] }), header('宽', { colwidth: [240] }), header('中', { colwidth: [100] })),
    row(cell('a', { colwidth: [60] }), cell('b', { colwidth: [240] }), cell('c', { colwidth: [100] }))
  ]
  const manuscript = manuscriptWithTable(rows)
  const plan = buildPlan(schema.nodeFromJSON(manuscript.doc), [])
  const planned = plan.blocks.find((block) => block.kind === 'table')
  assert.equal(planned.grid.length, 3)
  // 60:240:100 is 3:12:5.
  assert.ok(planned.grid[0] < planned.grid[1], 'the first column is narrower than the second')
  assert.ok(planned.grid[2] < planned.grid[1], 'the third is narrower than the second')

  const xml = (await exportXml(manuscript)).xml
  const table = tableOf(xml)
  const widths = gridOf(table)
  assert.equal(widths.length, 3)
  assert.ok(widths[0] < widths[1] && widths[2] < widths[1], 'w:tblGrid keeps the ratio')
  // Each cell states its own width, so an uneven table cannot drift.
  const firstCell = /<w:tc>[\s\S]*?<w:tcW w:type="dxa" w:w="(\d+)"\/>/.exec(table)
  assert.ok(firstCell, 'the first cell carries w:tcW')
  assert.equal(Number(firstCell[1]), widths[0])
})

test('a vertical merge keeps the columns it spans and does not shift the rows below', async () => {
  const rows = [
    row(header('组'), header('值')),
    row(cell('甲', { rowspan: 2 }), cell('1')),
    row(cell('2')),
    row(cell('乙'), cell('3'))
  ]
  const xml = (await exportXml(manuscriptWithTable(rows))).xml
  const table = tableOf(xml)
  assert.equal(gridOf(table).length, 2, 'two columns')
  assert.ok(table.includes('<w:vMerge w:val="restart"/>'), 'the merge starts')
  assert.ok(table.includes('<w:vMerge w:val="continue"/>'), 'and continues on the next row')
  const bodyRows = table.split('<w:tr>').slice(2)
  assert.equal((bodyRows[1].match(/<w:tc>/g) ?? []).length, 2, 'the continued row keeps its place')
})

// ---------------------------------------------------------------------------
// Dragged column widths (the editor's `colwidth`) and the page's twips
// ---------------------------------------------------------------------------

/**
 * A table the reader dragged: `colwidth` in CSS pixels on the cells of the
 * columns they touched, nothing on the rest.
 *
 * The four exports read one `grid` in twips, and only Word draws from its widths
 * (Typst and LaTeX use its length), so the contract here is the Word file's
 * `w:gridCol` list plus the plan's own `grid`.
 */
const MEASURE_PX = textWidthPx()

/**
 * The widths the rule gives a table with partly declared columns.
 *
 * What is left of the measure is shared by the columns that declare nothing —
 * the same rule on both sides (`editor/table/widths.ts` clamps, `export/plan.ts`
 * fills), written out here as the yardstick rather than imported from the plan,
 * so a change on either side shows up as a failure. It runs on the measure of a
 * full sheet (`textWidthPx()`), which is the page the export prints on.
 *
 * One thing this cannot model: in the editor the browser then lays an undeclared
 * column out from its *content*, so at a given moment the columns the reader did
 * not drag are sized by what is in them, not by this even split. The column they
 * did drag keeps exactly its share, and that is what the ±2% below is about.
 */
function editorWidths(declared) {
  const widths = declared.map((width) => width ?? 0)
  const missing = declared.map((width, column) => (width === null ? column : -1)).filter((column) => column >= 0)
  const known = widths.reduce((sum, width) => sum + width, 0)
  const remainder = Math.max(0, MEASURE_PX - known)
  for (const column of missing) widths[column] = remainder / missing.length
  return clampColumnWidths(widths, MEASURE_PX)
}

const shares = (widths) => {
  const total = widths.reduce((sum, width) => sum + width, 0)
  return widths.map((width) => width / total)
}

/** Every column's share within `tolerance` of `expected`'s. */
function assertSameShares(actual, expected, label, tolerance = 0.02) {
  assert.equal(actual.length, expected.length, `${label}：列数相同`)
  const got = shares(actual)
  const want = shares(expected)
  got.forEach((share, index) => {
    assert.ok(
      Math.abs(share - want[index]) <= tolerance,
      `${label}：第 ${index + 1} 列占比 ${(share * 100).toFixed(1)}%，编辑器 ${(want[index] * 100).toFixed(1)}%`
    )
  })
}

/**
 * One plan grid and one .docx `w:gridCol` list for a table.
 *
 * The two are compared as *shares*: the Word writer stretches whatever it is
 * given to the text column (so a narrower table still prints across the measure),
 * which keeps the proportions and changes the numbers.
 */
async function gridOfManuscript(rows, options) {
  const manuscript = manuscriptWithTable(rows, options)
  const plan = buildPlan(schema.nodeFromJSON(manuscript.doc), [])
  const block = plan.blocks.find((one) => one.kind === 'table')
  const xml = (await exportXml(manuscript)).xml
  const word = gridOf(tableOf(xml))
  assertSameShares(word, block.grid, 'w:tblGrid 与 plan 的 grid 一致')
  assert.ok(
    block.grid.reduce((sum, width) => sum + width, 0) <= TEXT_WIDTH,
    'plan 的列宽不超过版心（twips）'
  )
  return block.grid
}

test('只拖了一列：其余列分掉剩下的版心，拖过的那一列比例不变', async () => {
  const rows = [
    row(header('窄', { colwidth: [90] }), header('甲'), header('乙'), header('丙')),
    row(cell('a', { colwidth: [90] }), cell('b'), cell('c'), cell('d'))
  ]
  const grid = await gridOfManuscript(rows)
  assert.equal(grid.length, 4)
  assertSameShares(grid, editorWidths([90, null, null, null]), '只拖一列')
  assert.ok(grid[0] < grid[1], '拖窄的那一列比未拖的列窄')
  // The same share the editor shows for it: 90 of the measure.
  assert.ok(Math.abs(grid[0] / grid.reduce((sum, one) => sum + one, 0) - 90 / MEASURE_PX) <= 0.02)
})

test('每一列都拖过：列宽比例原样导出', async () => {
  const widths = [120, 80, 200, 150]
  const rows = [
    row(...['甲', '乙', '丙', '丁'].map((value, index) => header(value, { colwidth: [widths[index]] }))),
    row(...['a', 'b', 'c', 'd'].map((value, index) => cell(value, { colwidth: [widths[index]] })))
  ]
  const grid = await gridOfManuscript(rows)
  assertSameShares(grid, widths, '全部拖过')
  // 120 : 80 : 200 : 150, exactly: every column's twips are its pixels × 15.
  assert.deepEqual(grid, widths.map((width) => width * 15))
})

test('导入的表带 grid，再拖一列：拖过的那列听读者的，其余列保持导入时的比例', async () => {
  // A .docx import stores its own twips grid; the dragged column says nothing
  // about the others, so they keep the proportions the import gave them — the
  // editor, which has no such proportions to show, lays those out evenly.
  const stored = [2000, 3000, 1500, 3000]
  const rows = [
    row(header('拖过的', { colwidth: [200] }), header('乙'), header('丙'), header('丁')),
    row(cell('a', { colwidth: [200] }), cell('b'), cell('c'), cell('d'))
  ]
  const grid = await gridOfManuscript(rows, { grid: stored })
  const total = grid.reduce((sum, width) => sum + width, 0)
  // The dragged column takes the share the editor gives it: 200 of the measure.
  assert.ok(
    Math.abs(grid[0] / total - 200 / MEASURE_PX) <= 0.02,
    `拖过的那一列占比 ${((grid[0] / total) * 100).toFixed(1)}%，编辑器 ${((200 / MEASURE_PX) * 100).toFixed(1)}%`
  )
  // 乙 : 丙 : 丁 came in as 3000 : 1500 : 3000, and keep those proportions among
  // themselves (the editor, which has no such proportions on screen, splits what
  // is left evenly — the export keeps the imported table's look).
  assertSameShares(grid.slice(1), stored.slice(1), '其余列保持导入时的比例')
})

test('首行有合并单元格：跨过的每一列各拿一格列宽', async () => {
  const rows = [
    row(header('两组', { colspan: 2, colwidth: [80, 160] }), header('值', { colwidth: [200] })),
    row(cell('甲', { colspan: 2, colwidth: [80, 160] }), cell('1', { colwidth: [200] })),
    row(cell('乙'), cell('2'), cell('3'))
  ]
  const grid = await gridOfManuscript(rows)
  assert.equal(grid.length, 3)
  assertSameShares(grid, editorWidths([80, 160, 200]), '首行合并')
})
