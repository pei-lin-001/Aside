import assert from 'node:assert/strict'
import test from 'node:test'

import { runRiskMatrix } from '../lib/risks.ts'

const rows = runRiskMatrix()
const by = (feature) => rows.find((r) => r.feature === feature)

test('every risky structure in the plan has a row', () => {
  const features = rows.map((r) => r.feature).join('\n')
  for (const needed of ['域代码', '内容控件', '已有修订', '批注', '文本框', '分节符', '嵌套表格', '图文同段']) {
    assert.match(features, new RegExp(needed), `${needed} is covered`)
  }
})

test('field codes are refused as a format limit', () => {
  const toc = by('域代码（目录 TOC）')
  assert.equal(toc.verdict, 'refuse')
  assert.equal(toc.limit, 'format')
  assert.match(toc.workaround, /Word/)
})

test('an ordinary paragraph next to a field is writable', () => {
  assert.equal(by('域旁的普通段落').verdict, 'write')
  assert.equal(by('域旁的普通段落').splice, 'ok')
})

test('content controls are refused, both block and inline', () => {
  assert.equal(by('内容控件（整段）').verdict, 'refuse')
  assert.equal(by('内容控件（段内）').verdict, 'refuse')
})

test('paragraphs that already carry revisions are refused, others beside them are not', () => {
  assert.equal(by('已有修订的段落').verdict, 'refuse')
  assert.equal(by('已有修订的段落').limit, 'scope')
  assert.equal(by('同一文件里别处有修订').verdict, 'write')
})

test('a comment range does not block a text revision', () => {
  // The markers sit outside the spliced range, so the comment stays attached.
  assert.equal(by('批注范围里的文字').verdict, 'write')
})

test('text boxes are refused, the body beside them is not', () => {
  assert.equal(by('文本框里的文字').verdict, 'refuse')
  assert.equal(by('文本框旁边的正文').verdict, 'write')
})

test('a section break survives both a text edit and a paragraph insertion', () => {
  assert.equal(by('分节符所在段落（改文字）').verdict, 'write')
  const inserted = by('分节符所在段落（在其后插段）')
  assert.equal(inserted.verdict, 'write')
  assert.equal(inserted.splice, 'ok', 'the section count did not change')
})

test('nested tables are refused, the outer cell is writable, plain cells work', () => {
  assert.equal(by('嵌套表格里的文字').verdict, 'refuse')
  assert.equal(by('嵌套表格的外层单元格').verdict, 'write')
  assert.equal(by('普通表格单元格').verdict, 'write')
  assert.equal(by('普通表格单元格').splice, 'ok')
})

test('enforced document protection blocks every write', () => {
  const row = rows.find((r) => r.feature === '文档保护（强制只读）')
  assert.ok(row, 'the protected fixture is in the matrix')
  assert.equal(row.verdict, 'refuse')
  assert.equal(row.limit, 'format')
})

test('a paragraph that mixes a picture and text is refused', () => {
  const row = by('图文同段')
  assert.equal(row.verdict, 'refuse')
  assert.equal(row.limit, 'format')
})

test('block insertions are always writable on a plain file', () => {
  assert.equal(by('参考文献末尾追加一条').splice, 'ok')
  assert.equal(by('段落之后插入一整段').splice, 'ok')
})

test('a writable row never carries a limit', () => {
  for (const row of rows) {
    if (row.verdict === 'write') assert.equal(row.limit, 'none', `${row.feature} has no limit`)
  }
})

test('every refused row tells the user what to do instead', () => {
  for (const row of rows) {
    if (row.verdict === 'refuse') assert.ok(row.workaround.length > 0, `${row.feature} has a workaround`)
  }
})

test('no probe silently broke the file', () => {
  assert.deepEqual(
    rows.filter((r) => r.splice === 'broken').map((r) => r.feature),
    []
  )
})
