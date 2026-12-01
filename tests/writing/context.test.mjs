import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { CLOSE_MARK, manuscriptContext, OPEN_MARK } from '../../src/shared/writing/context/index.ts'
import { ATOM } from '../../src/shared/writing/anchor/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { minDuration } from '../helpers/timing.mjs'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')

function load(name, references = 'references-zh') {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(readFileSync(join(FIXTURES, `${references}.json`), 'utf8'))
  return { file, references: refs, ...parseManuscript(file, refs) }
}

function rangeOf(doc, needle, occurrence = 0) {
  let found = null
  let seen = 0
  doc.descendants((node, pos) => {
    if (found || !node.isText) return !found
    let at = node.text.indexOf(needle)
    while (at >= 0) {
      if (seen === occurrence) {
        found = { from: pos + at, to: pos + at + needle.length }
        return false
      }
      seen += 1
      at = node.text.indexOf(needle, at + 1)
    }
    return true
  })
  assert.ok(found, `nothing matched "${needle}"`)
  return found
}

function marks(markdown) {
  return {
    open: markdown.split(OPEN_MARK).length - 1,
    close: markdown.split(CLOSE_MARK).length - 1
  }
}

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

test('the selection is fenced exactly once, around the selected words', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '传统的所见即所得编辑器')
  const context = manuscriptContext(doc, references, range)
  assert.deepEqual(marks(context.markdown), { open: 1, close: 1 })
  assert.ok(context.markdown.includes(`${OPEN_MARK}传统的所见即所得编辑器${CLOSE_MARK}`), context.markdown.slice(0, 400))
  assert.equal(context.truncated, false)
})

test('a collapsed selection still marks its position', () => {
  const { doc, references } = load('zh-proposal')
  const at = rangeOf(doc, '传统的所见即所得编辑器').from
  const context = manuscriptContext(doc, references, { from: at, to: at })
  assert.deepEqual(marks(context.markdown), { open: 1, close: 1 })
  assert.ok(context.markdown.includes(OPEN_MARK))
})

test('the whole chapter of the selection is kept, with headings and their numbers', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '结构化的操作日志')
  const context = manuscriptContext(doc, references, range)
  assert.ok(context.markdown.includes('## 1 研究背景与意义'))
  assert.ok(context.markdown.includes('### 1.1 国内外研究现状'))
  assert.ok(context.markdown.includes('近年来的协同编辑研究'))
})

test('formulas, cross references, figures, tables and footnotes render as text', () => {
  const { doc, references } = load('stress')
  const range = rangeOf(doc, '单条引用')
  const context = manuscriptContext(doc, references, range)
  const markdown = context.markdown
  assert.ok(markdown.includes('$\\alpha^2+\\beta_3=\\gamma$'), 'inline formula')
  assert.ok(markdown.includes('$$\\int_{0}^{\\infty}'), 'display formula')
  assert.ok(markdown.includes('图 1'), 'figure caption or cross reference')
  assert.ok(markdown.includes('表 1　合并单元格的表格'), 'table caption')
  assert.ok(markdown.includes('[^1]'), 'footnote reference')
  assert.ok(markdown.includes('[^1]: 脚注正文'), 'footnote body at the end')
})

test('a table is a GFM grid under its caption, merged cells left empty', () => {
  const { doc, references } = load('stress')
  const range = rangeOf(doc, '合并单元格的表格')
  const context = manuscriptContext(doc, references, range)
  const markdown = context.markdown
  assert.ok(markdown.includes('表 1　⟦选中⟧合并单元格的表格⟦/选中⟧'), markdown)
  assert.ok(markdown.includes('| 纵向合并 | b1 | c1 | d1 |'))
  assert.ok(markdown.includes('| --- | --- | --- | --- |'), 'a header separator row')
  // A rowspan leaves a hole in the row below, printed as an empty cell.
  assert.ok(markdown.includes('\n|  | b2 | c2 | d2 |'))
  // The caption stays above the grid, and the grid counts towards the budget.
  assert.ok(markdown.indexOf('表 1') < markdown.indexOf('| 横向合并'))
  const tiny = manuscriptContext(doc, references, range, { budgetChars: 300 })
  assert.equal(tiny.truncated, true)
})

test('citations are numeric markers and the cited entries follow in GB/T form', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '王提出的增量排版')
  const context = manuscriptContext(doc, references, range)
  assert.ok(/\[\d+(,\d+)*\]/.test(context.markdown), 'a bracket marker')
  assert.ok(context.markdown.includes('参考文献'))
  assert.ok(context.markdown.includes('李明, 王芳. 面向长文档的增量排版方法[J/OL]'))
  // Only what the included text cites: the stress fixture's other entries stay out.
  assert.ok(!context.markdown.includes('KANAMORI'))
})

test('an English manuscript gets English headings and the same bibliography', () => {
  const { doc, references } = load('en-paper', 'references-en')
  const range = rangeOf(doc, 'Structured editors')
  const context = manuscriptContext(doc, references, range)
  assert.ok(context.markdown.startsWith('# Incremental Typesetting'))
  assert.ok(context.markdown.includes('[1]'))
  assert.ok(context.markdown.includes('SMITH J A, GLUSHKO R J.'))
})

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

test('a tiny budget keeps the selection chapter and shortens the others to a line', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '结构化的操作日志')
  const full = manuscriptContext(doc, references, range)
  const tight = manuscriptContext(doc, references, range, { budgetChars: 200 })

  assert.equal(full.truncated, false)
  assert.equal(tight.truncated, true)
  assert.ok(tight.markdown.length < full.markdown.length)

  // The selection's own text survives, marks and all, plus its whole chapter.
  assert.ok(tight.markdown.includes(`${OPEN_MARK}结构化的操作日志`))
  assert.ok(tight.markdown.includes('研究背景与意义'))
  // A chapter that did not fit keeps its heading and says how much is missing.
  assert.match(tight.markdown, /…（本节省略 \d+ 字）/)
  assert.ok(tight.markdown.includes('## 2 研究方法'))
  assert.ok(!tight.markdown.includes('从结构化文稿到三种输出格式的导出管线'))
})

test('the selection and its whole paragraph survive a budget of nothing', () => {
  const { doc, references } = load('zh-proposal')
  const needle = '传统的所见即所得编辑器'
  const range = rangeOf(doc, needle)
  const context = manuscriptContext(doc, references, range, { budgetChars: 0 })
  const paragraph = doc
    .textBetween(0, doc.content.size, '\n', () => ATOM)
    .split('\n')
    .find((line) => line.includes(needle))
  assert.ok(paragraph)
  // The paragraph is rendered with marks and the selection fence, so it is
  // compared by its opening and closing words rather than byte for byte.
  assert.ok(context.markdown.includes(paragraph.slice(0, 18)), 'the paragraph starts complete')
  assert.ok(context.markdown.includes(paragraph.slice(-18)), 'and ends complete')
  assert.ok(context.markdown.includes(`${OPEN_MARK}${needle}${CLOSE_MARK}`))
  assert.equal(context.truncated, true)
})

test('chapters nearest the selection are kept before distant ones', () => {
  // Five equal chapters, a selection in the middle one. The budget fits the
  // current chapter and one more, so the two neighbours must be the ones kept.
  const body = '这一章的内容大约二十来个字，用来占住预算。'
  const content = []
  for (const name of ['一', '二', '三', '四', '五']) {
    content.push({
      type: 'heading',
      attrs: { level: 1, id: `h${name}` },
      content: [{ type: 'text', text: `第${name}章` }]
    })
    for (let i = 0; i < 3; i += 1) content.push({ type: 'paragraph', content: [{ type: 'text', text: `${name}-${i} ${body}` }] })
  }
  const doc = parseManuscript(
    { schemaVersion: 1, doc: { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content } },
    []
  ).doc
  const range = rangeOf(doc, '三-1')
  const chapterChars = 3 * (`三-1 ${body}`.length + 2) + 20
  const context = manuscriptContext(doc, [], range, { budgetChars: chapterChars * 3 })
  assert.equal(context.truncated, true)
  assert.ok(context.markdown.includes('三-1'), 'the current chapter')
  assert.ok(context.markdown.includes('四-1') || context.markdown.includes('二-1'), 'one neighbour')
  assert.ok(!context.markdown.includes('一-1'), 'the far chapter is dropped')
  assert.ok(!context.markdown.includes('五-1'), 'and so is the other far one')
  assert.match(context.markdown, /…（本节省略 \d+ 字）/)
})

test('offsets outside the document, reversed ranges and the document end all behave', () => {
  const { doc, references } = load('zh-proposal')
  const size = doc.content.size
  const cases = [
    { from: 0, to: 0 },
    { from: 50, to: 20 },
    { from: size - 2, to: size },
    { from: size + 5, to: size + 9 }
  ]
  for (const range of cases) {
    const context = manuscriptContext(doc, references, range, { budgetChars: 400 })
    assert.ok(context.markdown.length > 0, JSON.stringify(range))
    assert.deepEqual(marks(context.markdown), { open: 1, close: 1 }, JSON.stringify(range))
    assert.ok(
      context.markdown.indexOf(OPEN_MARK) < context.markdown.indexOf(CLOSE_MARK),
      'the marks are never reversed'
    )
  }
})

test('a small budget never produces an empty context', () => {
  const { doc, references } = load('zh-proposal')
  const range = rangeOf(doc, '研究')
  for (const budgetChars of [0, 1, 20, 100]) {
    const context = manuscriptContext(doc, references, range, { budgetChars })
    assert.ok(context.markdown.length > 0, `budget ${budgetChars}`)
    assert.deepEqual(marks(context.markdown), { open: 1, close: 1 })
  }
})

test('the long fixture renders inside the budget in well under 50 ms', async () => {
  const { doc } = load('long')
  const range = rangeOf(doc, '结构化文档模型的优势')
  const { ms, result: context } = await minDuration(() => manuscriptContext(doc, [], range))
  assert.ok(context.markdown.length <= 14000, `rendered ${context.markdown.length} chars`)
  assert.equal(context.truncated, true)
  assert.ok(ms < 50, `manuscriptContext took ${ms.toFixed(1)} ms`)
  assert.deepEqual(marks(context.markdown), { open: 1, close: 1 })
})

test('the same document rendered twice gives the same text', () => {
  const { doc, references } = load('stress')
  const range = rangeOf(doc, '单条引用')
  assert.equal(manuscriptContext(doc, references, range).markdown, manuscriptContext(doc, references, range).markdown)
})

test('a manuscript without citations has no bibliography tail', () => {
  const { doc } = load('long')
  const range = rangeOf(doc, '结构化文档模型的优势')
  const context = manuscriptContext(doc, [], range)
  assert.ok(!context.markdown.includes('## 参考文献'))
})
