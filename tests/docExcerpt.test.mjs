import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EXCERPT_MAX_CHARS,
  excerptText,
  normalizeExcerpt
} from '../src/shared/docExcerpt.ts'
import {
  EXCERPT_TOKENS,
  WINDOW_LINES,
  WINDOW_TOKENS,
  planExcerpt,
  planPdfExcerpt
} from '../src/renderer/src/documentContext.ts'
import { estimateTokens } from '../src/shared/tokens.ts'

/** A text locator only carries line numbers for planning; offsets are not read. */
function at(lineStart, lineEnd = lineStart) {
  return {
    kind: 'text',
    start: 0,
    end: 1,
    lineStart,
    lineEnd,
    text: '引文',
    before: '',
    after: '',
    docHash: 'hash'
  }
}

/** Three short sections: too long as a whole, but one window still fits. */
function shortSections() {
  const lines = ['# 甲']
  for (let i = 1; i <= 100; i += 1) lines.push(`第一节第${i}行。`)
  lines.push('## 乙')
  for (let i = 1; i <= 100; i += 1) lines.push(`第二节第${i}行。`)
  lines.push('## 丙')
  for (let i = 1; i <= 100; i += 1) lines.push(`第三节第${i}行。`)
  return lines.join('\n')
}

/** Three sections of long prose, so the whole text cannot fit the budget. */
function markdownDoc() {
  const lines = ['# 第一章 起点']
  for (let i = 1; i <= 120; i += 1)
    lines.push(`第一章第 ${i} 行：这一段写得很长，目的是让整篇正文放不进摘录预算。`)
  lines.push('## 1.1 梯度下降')
  for (let i = 1; i <= 120; i += 1)
    lines.push(`梯度下降第 ${i} 行：沿着负梯度方向走一步，步长由学习率决定。`)
  lines.push('## 1.2 学习率')
  for (let i = 1; i <= 120; i += 1)
    lines.push(`学习率第 ${i} 行：太大就震荡，太小就走得慢。`)
  return lines.join('\n')
}

test('摘录预算的常量与设计一致', () => {
  assert.equal(EXCERPT_TOKENS, 2000)
  assert.equal(WINDOW_LINES, 120)
  assert.equal(WINDOW_TOKENS, 2000)
  assert.equal(EXCERPT_MAX_CHARS, 12000)
})

test('整份放得下就给全文，不带行号', () => {
  const text = '# 优化笔记\n\n每一步都往低处走。'
  const excerpt = planExcerpt({ title: 'notes/optimize.md', text, locator: at(3) })

  assert.deepEqual(excerpt, { title: 'notes/optimize.md', text, mode: 'whole' })
  // The whole file wins even for a passage anchor: it is smaller and complete.
  assert.ok(estimateTokens(excerptText(excerpt)) <= EXCERPT_TOKENS)
})

test('放不下就给锚点附近的一窗，附近有标题就吸附过去', () => {
  const text = shortSections()
  const lines = text.split('\n')
  // The anchor sits inside 乙; the window's start snaps back to the `## 乙`
  // heading rather than beginning mid-section.
  const excerpt = planExcerpt({ title: 'notes/optimize.md', text, locator: at(200, 201) })

  assert.equal(excerpt.mode, 'lines')
  assert.equal(excerpt.fromLine, 102)
  assert.equal(excerpt.toLine, 261)
  assert.equal(excerpt.text, lines.slice(101, 261).join('\n'))
  assert.ok(estimateTokens(excerpt.text) <= WINDOW_TOKENS)
  // The window really contains the anchor's own line.
  assert.ok(excerpt.text.includes(lines[199]))
})

test('窗口被 token 上限收紧，但锚点自己的行永远留下', () => {
  const lines = []
  for (let i = 1; i <= 400; i += 1) lines.push(`${i}:${'x'.repeat(500)}`)
  const excerpt = planExcerpt({
    title: 'notes/wide.txt',
    text: lines.join('\n'),
    locator: at(200, 201)
  })

  assert.equal(excerpt.mode, 'lines')
  assert.ok(estimateTokens(excerpt.text) <= WINDOW_TOKENS)
  assert.ok(excerpt.fromLine <= 200)
  assert.ok(excerpt.toLine >= 201)
  assert.ok(excerpt.text.includes(lines[199]))
  assert.ok(excerpt.text.includes(lines[200]))
})

test('整个文件的锚点只可能给全文，放不下就不带', () => {
  const whole = { kind: 'whole' }
  const small = planExcerpt({ title: 'a.md', text: '一小段。', locator: whole })
  assert.equal(small.mode, 'whole')

  assert.equal(planExcerpt({ title: 'a.md', text: markdownDoc(), locator: whole }), undefined)
  // A locator kind a later build wrote is not a passage this build can window.
  assert.equal(
    planExcerpt({ title: 'a.md', text: markdownDoc(), locator: { kind: 'page', page: 2 } }),
    undefined
  )
})

test('空文件没有可带的文字', () => {
  assert.equal(planExcerpt({ title: 'a.md', text: '', locator: at(1) }), undefined)
})

test('窗口正文硬截到 EXCERPT_MAX_CHARS，行号跟着截断', () => {
  // One minified line: the token cap cannot take lines away, so the character
  // cap is what stops it.
  const text = 'x'.repeat(EXCERPT_MAX_CHARS + 8000)
  const excerpt = planExcerpt({ title: 'bundle.js', text, locator: at(1) })

  assert.equal(excerpt.mode, 'lines')
  assert.equal(excerpt.text.length, EXCERPT_MAX_CHARS)
  assert.equal(excerpt.fromLine, 1)
  assert.equal(excerpt.toLine, 1)
})

test('excerptText 的字节：路径行、行号行、正文', () => {
  assert.equal(
    excerptText({ title: 'src/main/turn.ts', text: 'const a = 1', mode: 'whole' }),
    '文件：src/main/turn.ts\nconst a = 1'
  )
  assert.equal(
    excerptText({
      title: 'src/main/turn.ts',
      text: '第一行\n第二行',
      mode: 'lines',
      fromLine: 120,
      toLine: 121
    }),
    '文件：src/main/turn.ts\n第 120–121 行：\n第一行\n第二行'
  )
})

test('normalizeExcerpt 只收完整、有界的一种形状', () => {
  const whole = { title: 'a.md', text: '正文', mode: 'whole' }
  assert.deepEqual(normalizeExcerpt(whole), whole)

  const lines = { title: 'a.md', text: '正文', mode: 'lines', fromLine: 3, toLine: 9 }
  assert.deepEqual(normalizeExcerpt(lines), lines)

  for (const value of [
    null,
    'excerpt',
    {},
    { title: '', text: 'x', mode: 'whole' },
    { title: 'a.md', text: 42, mode: 'whole' },
    { title: 'a.md', text: 'x', mode: 'outline' },
    { title: 'a.md', text: 'x', mode: 'lines' },
    { title: 'a.md', text: 'x', mode: 'lines', fromLine: 0, toLine: 1 },
    { title: 'a.md', text: 'x', mode: 'lines', fromLine: 2, toLine: 1 },
    { title: 'a.md', text: 'x', mode: 'lines', fromLine: 1.5, toLine: 2 },
    { title: 'a.md', text: 'x'.repeat(EXCERPT_MAX_CHARS + 1), mode: 'whole' }
  ])
    assert.equal(normalizeExcerpt(value), undefined, JSON.stringify(value))
})

/** A page locator only carries line numbers here; planning reads no offsets. */
function pageLocator(lineStart, lineEnd = lineStart) {
  return {
    kind: 'pdfText',
    page: 3,
    start: 0,
    end: 1,
    lineStart,
    lineEnd,
    text: '引文',
    before: '',
    after: '',
    docHash: 'hash'
  }
}

test('excerptText 的 PDF 字节：页行、页号与行号', () => {
  assert.equal(
    excerptText({
      title: 'papers/attention.pdf',
      text: '整页文字',
      mode: 'whole',
      page: 3
    }),
    '文件：papers/attention.pdf\n第 3 页：\n整页文字'
  )
  assert.equal(
    excerptText({
      title: 'papers/attention.pdf',
      text: '第一行\n第二行',
      mode: 'lines',
      fromLine: 12,
      toLine: 131,
      page: 3
    }),
    '文件：papers/attention.pdf\n第 3 页 · 第 12–131 行：\n第一行\n第二行'
  )
  // No page keeps the text-file bytes exactly.
  assert.equal(
    excerptText({ title: 'a.md', text: '整页文字', mode: 'whole' }),
    '文件：a.md\n整页文字'
  )
})

test('normalizeExcerpt 接受页号，拒绝坏的页号', () => {
  const whole = { title: 'papers/a.pdf', text: '正文', mode: 'whole', page: 7 }
  assert.deepEqual(normalizeExcerpt(whole), whole)
  for (const page of [0, -1, 1.5, '7', null])
    assert.equal(normalizeExcerpt({ ...whole, page }), undefined, String(page))
})

test('planPdfExcerpt：整页放得下就带整页和页号', () => {
  const pageText = '第一页第一行。\n第二行。\n第三行。'
  const excerpt = planPdfExcerpt({
    title: 'papers/a.pdf',
    page: 2,
    pageText,
    locator: pageLocator(2)
  })
  assert.deepEqual(excerpt, {
    title: 'papers/a.pdf',
    text: pageText,
    mode: 'whole',
    page: 2
  })
  assert.ok(estimateTokens(excerptText(excerpt)) <= EXCERPT_TOKENS)
})

test('planPdfExcerpt：一页放不下就给页内一窗，页号与页内行号都在', () => {
  const lines = []
  for (let i = 1; i <= 400; i += 1) lines.push(`${i}:${'x'.repeat(500)}`)
  const pageText = lines.join('\n')
  const excerpt = planPdfExcerpt({
    title: 'papers/a.pdf',
    page: 5,
    pageText,
    locator: pageLocator(200, 201)
  })

  assert.equal(excerpt.mode, 'lines')
  assert.equal(excerpt.page, 5)
  assert.ok(excerpt.fromLine <= 200)
  assert.ok(excerpt.toLine >= 201)
  assert.ok(excerpt.text.includes(lines[199]))
  assert.ok(excerpt.text.includes(lines[200]))
  assert.ok(estimateTokens(excerpt.text) <= WINDOW_TOKENS)
})

test('planPdfExcerpt：字符上限硬截，行号跟着截断', () => {
  const pageText = 'x'.repeat(EXCERPT_MAX_CHARS + 8000)
  const excerpt = planPdfExcerpt({
    title: 'papers/a.pdf',
    page: 1,
    pageText,
    locator: pageLocator(1)
  })
  assert.equal(excerpt.mode, 'lines')
  assert.equal(excerpt.text.length, EXCERPT_MAX_CHARS)
  assert.equal(excerpt.fromLine, 1)
  assert.equal(excerpt.toLine, 1)
  assert.equal(excerpt.page, 1)
})

test('planPdfExcerpt：空页和坏页号没有可带的材料', () => {
  assert.equal(
    planPdfExcerpt({ title: 'a.pdf', page: 1, pageText: '', locator: pageLocator(1) }),
    undefined
  )
  for (const page of [0, -1, 1.5])
    assert.equal(
      planPdfExcerpt({ title: 'a.pdf', page, pageText: '正文', locator: pageLocator(1) }),
      undefined,
      String(page)
    )
})
