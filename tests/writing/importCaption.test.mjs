import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'

import { importDocx } from '../../src/main/writing/import/docx/index.ts'

/**
 * Captions in a Word file the author wrote by hand.
 *
 * A paragraph in Body text is the normal case — Word's own caption is only a
 * style, and most people never apply it. The label is then the only hint, and
 * the walkthrough found it taken too eagerly: 「表 1 给出三种方法在三个数据集上
 * 的平均耗时。」 introducing its table was absorbed as the table's caption, so
 * the paragraph vanished from the body and the table looked labelled with a
 * sentence.
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

function packageOf(body, styles = '') {
  const document = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W_NS}"><w:body>${body}</w:body></w:document>`
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W_NS}">${styles}</w:styles>`
  return zipSync({
    'word/document.xml': strToU8(document),
    'word/styles.xml': strToU8(sheet)
  })
}

function paragraph(text, style) {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''
  return `<w:p>${pPr}<w:r><w:t>${text}</w:t></w:r></w:p>`
}

function table(cells) {
  const row = cells.map((text) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`).join('')
  const grid = cells.map(() => '<w:gridCol w:w="2000"/>').join('')
  return `<w:tbl><w:tblGrid>${grid}</w:tblGrid><w:tr>${row}</w:tr></w:tbl>`
}

function text(node) {
  return (node?.content ?? []).map((child) => child.text ?? '').join('')
}

/** Top-level blocks, with a table flattened to its caption and row count. */
function blocks(json) {
  return (json.content ?? []).map((node) => {
    if (node.type !== 'table_block') return { type: node.type, text: text(node) }
    const [caption, grid] = node.content ?? []
    return { type: 'table', caption: text(caption), rows: (grid?.content ?? []).length }
  })
}

test('a sentence that opens with 表 N stays a body paragraph', async () => {
  const result = await importDocx(
    packageOf(paragraph('表 1 给出三种方法在三个数据集上的平均耗时。') + table(['方法', '耗时']))
  )
  assert.deepEqual(blocks(result.manuscript.doc.toJSON()), [
    { type: 'paragraph', text: '表 1 给出三种方法在三个数据集上的平均耗时。' },
    { type: 'table', caption: '', rows: 1 }
  ])
})

test('a table gets no caption when nothing beside it reads as one', async () => {
  const result = await importDocx(
    packageOf(
      paragraph('本节报告评测结果。') + table(['方法', '耗时']) + paragraph('数据来自 2020 年。')
    )
  )
  assert.deepEqual(
    blocks(result.manuscript.doc.toJSON()).map((block) => block.type),
    ['paragraph', 'table', 'paragraph']
  )
})

test('表 N followed by a title is the table caption, label stripped', async () => {
  const result = await importDocx(packageOf(paragraph('表 1 数据集划分') + table(['方法', '耗时'])))
  assert.deepEqual(blocks(result.manuscript.doc.toJSON()), [
    { type: 'table', caption: '数据集划分', rows: 1 }
  ])
})

test('Table N in English counts too', async () => {
  const result = await importDocx(packageOf(paragraph('Table 2. Results by method') + table(['A'])))
  assert.deepEqual(blocks(result.manuscript.doc.toJSON()), [
    { type: 'table', caption: 'Results by method', rows: 1 }
  ])
})

test('a paragraph styled as a caption is one even when it reads like a sentence', async () => {
  const styles =
    '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/></w:style>'
  const result = await importDocx(
    packageOf(paragraph('图 3 显示，准确率随层数增长。', 'Caption') + table(['方法']), styles)
  )
  assert.deepEqual(blocks(result.manuscript.doc.toJSON()), [
    { type: 'table', caption: '显示，准确率随层数增长。', rows: 1 }
  ])
})

// ---------------------------------------------------------------------------
// Headings that arrive already numbered
// ---------------------------------------------------------------------------

const heading = (text, level = 1) =>
  `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`

const HEADING_STYLES = [1, 2, 3]
  .map(
    (level) =>
      `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`
  )
  .join('')

function headings(json) {
  return (json.content ?? [])
    .filter((node) => node.type === 'heading')
    .map((node) => ({ level: node.attrs.level, numbered: node.attrs.numbered, text: text(node) }))
}

test('a heading that carries its own number twice is stored unnumbered', async () => {
  // Word numbering plus a hand-typed "1.1 " in the text is the shape that
  // printed "1.1 1.1 国内外研究现状".
  const result = await importDocx(
    packageOf(heading('1 总述') + heading('1.1 1.1 国内外研究现状', 2), HEADING_STYLES)
  )
  assert.deepEqual(headings(result.manuscript.doc.toJSON()), [
    { level: 1, numbered: true, text: '总述' },
    { level: 2, numbered: false, text: '1.1 国内外研究现状' }
  ])
})

test('a heading written as 第一章 keeps its words and no automatic number', async () => {
  const result = await importDocx(
    packageOf(heading('第一章 绪论') + heading('第二章 相关工作'), HEADING_STYLES)
  )
  assert.deepEqual(headings(result.manuscript.doc.toJSON()), [
    { level: 1, numbered: false, text: '第一章 绪论' },
    { level: 1, numbered: false, text: '第二章 相关工作' }
  ])
})

test('a numbered heading after a plain one is still numbered', async () => {
  const result = await importDocx(
    packageOf(heading('摘要') + heading('1 研究背景与意义'), HEADING_STYLES)
  )
  assert.deepEqual(headings(result.manuscript.doc.toJSON()), [
    { level: 1, numbered: false, text: '摘要' },
    { level: 1, numbered: true, text: '研究背景与意义' }
  ])
})
