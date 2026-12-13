import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildPageText,
  buildPdfTextLocator,
  normalizeTextItems,
  pageRangeOf
} from '../src/renderer/src/pdfText.ts'
import { CONTEXT_CHARS, SELECTION_MAX } from '../src/renderer/src/anchor.ts'

/** A pdf.js text item, as `TextContent.items` carries it. */
const item = (str, hasEOL = false) => ({ str, hasEOL })

const textOf = (...items) => buildPageText(items)

test('buildPageText：空页没有文本、项和偏移', () => {
  assert.deepEqual(buildPageText([]), { text: '', starts: [], items: [], eol: [] })
})

test('buildPageText：项不额外插空格，只有 hasEOL 补换行', () => {
  const page = textOf(item('第一行', true), item('第二行'), item('同一行继续'))
  assert.equal(page.text, '第一行\n第二行同一行继续')
  assert.deepEqual(page.items, ['第一行', '第二行', '同一行继续'])
  assert.deepEqual(page.starts, [0, 4, 7])
  assert.deepEqual(page.eol, [true, false, false])
  // Every start really is where its own string begins.
  page.items.forEach((value, index) =>
    assert.equal(page.text.slice(page.starts[index], page.starts[index] + value.length), value)
  )
})

test('buildPageText：空字符串项保留，下标与 textDivs 对齐', () => {
  const page = textOf(item('甲'), item(''), item('乙', true), item(''))
  assert.equal(page.text, '甲乙\n')
  assert.deepEqual(page.items, ['甲', '', '乙', ''])
  assert.deepEqual(page.starts, [0, 1, 1, 3])
  assert.deepEqual(page.eol, [false, false, true, false])
})

test('buildPageText：marked content 没有 str，按 TextLayer 的顺序跳过', () => {
  const page = buildPageText([
    { str: 'A' },
    { type: 'beginMarkedContent', tag: 'P' },
    { str: 'B', hasEOL: true },
    { type: 'endMarkedContent' },
    { str: 'C' }
  ])
  assert.equal(page.text, 'AB\nC')
  assert.deepEqual(page.items, ['A', 'B', 'C'])
  assert.deepEqual(page.starts, [0, 1, 3])
  assert.deepEqual(page.eol, [false, true, false])
})

test('buildPageText：空的 hasEOL 项也补换行，后面的偏移跟着走', () => {
  const page = textOf(item('', true), item('B'))
  assert.equal(page.text, '\nB')
  assert.deepEqual(page.starts, [0, 1])
})

test('pageRangeOf：同项、跨项、反向与换行后的偏移', () => {
  const page = textOf(item('abcd'), item('efgh', true), item('ijkl'))
  assert.deepEqual(
    pageRangeOf({ start: { item: 0, offset: 1 }, end: { item: 0, offset: 3 }, pageText: page }),
    { start: 1, end: 3 }
  )
  assert.deepEqual(
    pageRangeOf({ start: { item: 0, offset: 2 }, end: { item: 1, offset: 2 }, pageText: page }),
    { start: 2, end: 6 }
  )
  // A backwards drag resolves like a forwards one.
  assert.deepEqual(
    pageRangeOf({ start: { item: 2, offset: 1 }, end: { item: 0, offset: 3 }, pageText: page }),
    { start: 3, end: 10 }
  )
  // 'efgh' is followed by the newline, so item 2 starts at 9; equal ends are empty.
  assert.deepEqual(
    pageRangeOf({ start: { item: 2, offset: 0 }, end: { item: 2, offset: 0 }, pageText: page }),
    null
  )
  assert.deepEqual(
    pageRangeOf({ start: { item: 2, offset: 0 }, end: { item: 2, offset: 2 }, pageText: page }),
    { start: 9, end: 11 }
  )
})

test('pageRangeOf：空选区和越界的项没有范围，偏移被钳住', () => {
  const page = textOf(item('abcd'), item('efgh'))
  assert.equal(
    pageRangeOf({ start: { item: 0, offset: 2 }, end: { item: 0, offset: 2 }, pageText: page }),
    null
  )
  assert.equal(
    pageRangeOf({ start: { item: 3, offset: 0 }, end: { item: 0, offset: 1 }, pageText: page }),
    null
  )
  // Offsets are clamped to their item, not thrown away.
  assert.deepEqual(
    pageRangeOf({ start: { item: 0, offset: -5 }, end: { item: 1, offset: 99 }, pageText: page }),
    { start: 0, end: 8 }
  )
  assert.deepEqual(
    pageRangeOf({ start: { item: 0, offset: Number.NaN }, end: { item: 1, offset: 0 }, pageText: page }),
    { start: 0, end: 4 }
  )
})

test('pageRangeOf：两端都被钳到同一位置时是空选区', () => {
  const page = textOf(item('abcd'))
  assert.equal(
    pageRangeOf({ start: { item: 0, offset: 99 }, end: { item: 0, offset: 42 }, pageText: page }),
    null
  )
})

test('buildPdfTextLocator：页内偏移、页内行号与上下文', () => {
  const page = textOf(item('一、梯度下降', true), item('沿着负梯度方向更新参数，学习率决定每一步走多远。'))
  const passage = '负梯度方向'
  const start = page.text.indexOf(passage)
  const locator = buildPdfTextLocator({
    page: 3,
    pageText: page,
    start,
    end: start + passage.length,
    docHash: 'h1'
  })

  assert.equal(locator.kind, 'pdfText')
  assert.equal(locator.page, 3)
  assert.equal(locator.start, start)
  assert.equal(locator.end, start + passage.length)
  assert.equal(locator.text, passage)
  assert.equal(locator.lineStart, 2)
  assert.equal(locator.lineEnd, 2)
  assert.equal(locator.before, page.text.slice(Math.max(0, start - CONTEXT_CHARS), start))
  assert.equal(locator.after, page.text.slice(start + passage.length))
  assert.equal(locator.docHash, 'h1')
})

test('buildPdfTextLocator：前后文各最多 48 个字符', () => {
  const text = '甲'.repeat(100) + '目标' + '乙'.repeat(100)
  const locator = buildPdfTextLocator({
    page: 1,
    pageText: textOf(item(text)),
    start: 100,
    end: 102,
    docHash: 'h'
  })
  assert.equal(locator.before.length, CONTEXT_CHARS)
  assert.equal(locator.after.length, CONTEXT_CHARS)
  assert.equal(locator.before, '甲'.repeat(CONTEXT_CHARS))
  assert.equal(locator.after, '乙'.repeat(CONTEXT_CHARS))
})

test('buildPdfTextLocator：超过 4000 字只留前 4000，end 跟着截断', () => {
  const text = '前'.repeat(10) + '目'.repeat(SELECTION_MAX + 500) + '尾'
  const locator = buildPdfTextLocator({
    page: 2,
    pageText: textOf(item(text)),
    start: 10,
    end: 10 + SELECTION_MAX + 500,
    docHash: 'h'
  })
  assert.equal(locator.text.length, SELECTION_MAX)
  assert.equal(locator.end, 10 + SELECTION_MAX)
  assert.equal(locator.lineEnd, 1)
})

test('buildPdfTextLocator：空选区、越界与坏页号退回 whole', () => {
  const page = textOf(item('正文'))
  for (const input of [
    { page: 1, start: 1, end: 1 },
    { page: 1, start: 99, end: 120 },
    { page: 0, start: 0, end: 1 },
    { page: 1.5, start: 0, end: 1 },
    { page: 1, start: -5, end: 0 }
  ]) {
    assert.deepEqual(buildPdfTextLocator({ ...input, pageText: page, docHash: 'h' }), {
      kind: 'whole'
    })
  }
})

test('buildPdfTextLocator：跨行选区覆盖首尾两行，落在换行后仍算前一行', () => {
  const page = textOf(item('一', true), item('二', true), item('三'))
  const crossing = buildPdfTextLocator({
    page: 1,
    pageText: page,
    start: 2,
    end: 5,
    docHash: 'h'
  })
  assert.equal(crossing.text, '二\n三')
  assert.equal(crossing.lineStart, 2)
  assert.equal(crossing.lineEnd, 3)

  const through = buildPdfTextLocator({
    page: 1,
    pageText: page,
    start: 2,
    end: 4,
    docHash: 'h'
  })
  assert.equal(through.text, '二\n')
  assert.equal(through.lineEnd, 2)
})

test('buildPageText：康熙部首与部首补充换成统一汉字，长度与页内偏移不变', () => {
  // cupsfilter 排出来的中文 PDF 把「文」「一」「用」写成 U+2F42、U+2F00、
  // U+2F64 这些部首码位；引文、问模型和查找用的都是这一份页文字。
  const first = `中\u2F42测试`
  const second = `这是\u2F00段\u2F64法`
  const page = textOf(item(first, true), item(second))
  assert.equal(page.text, '中文测试\n这是一段用法')
  // NFKC 在这里一码换一码：偏移、行号和 DOM 里 span 的字符位置都不动。
  assert.equal(page.text.length, first.length + 1 + second.length)
  assert.deepEqual(page.items, ['中文测试', '这是一段用法'])
  assert.deepEqual(page.starts, [0, first.length + 1])
  assert.deepEqual(page.eol, [true, false])
  page.items.forEach((value, index) =>
    assert.equal(page.text.slice(page.starts[index], page.starts[index] + value.length), value)
  )

  // 全角标点不在两个部首区块里，原样保留：整串 NFKC 会把「：」变成「:」。
  const punctuation = textOf(item('中文测试：这是（一段），“用法”'))
  assert.equal(punctuation.text, '中文测试：这是（一段），“用法”')

  // 选区落在部首上时，存下的引文是汉字，偏移仍指向同一个字符。
  const range = pageRangeOf({ start: { item: 0, offset: 1 }, end: { item: 0, offset: 3 }, pageText: page })
  assert.deepEqual(range, { start: 1, end: 3 })
  const locator = buildPdfTextLocator({ page: 1, pageText: page, start: 0, end: 4, docHash: 'h' })
  assert.equal(locator.text, '中文测试')
})

test('normalizeTextItems：文字层的每一项换成同样长度的汉字，其余字段不动', () => {
  const items = [
    { str: '⽂', hasEOL: true, transform: [1, 0, 0, 1, 0, 0] },
    { type: 'beginMarkedContent', tag: 'P' },
    { str: '⽤：', width: 2 }
  ]
  const normalized = normalizeTextItems(items)
  assert.deepEqual(normalized, [
    { str: '文', hasEOL: true, transform: [1, 0, 0, 1, 0, 0] },
    { type: 'beginMarkedContent', tag: 'P' },
    { str: '用：', width: 2 }
  ])
  assert.equal(normalized[0].transform, items[0].transform)
  // 源数组不动：pdf.js 的 TextContent 还归它的调用方。
  assert.equal(items[0].str, '⽂')
})
