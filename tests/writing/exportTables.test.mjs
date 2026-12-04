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
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { hsisrManuscript, hsisrReferences } from '../../e2e/seeds/tour.mjs'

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
