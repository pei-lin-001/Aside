import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveImageRegionAnchor,
  resolvePdfRegionAnchor,
  resolvePdfTextAnchor
} from '../src/renderer/src/pdfAnchor.ts'
import { buildPageText } from '../src/renderer/src/pdfText.ts'

/** A page whose text is all this module needs: `findTextAnchor` reads `text`. */
const page = (text) => buildPageText([{ str: text }])

const at = (start, text, { before = '', after = '', docHash = 'h1', page: pageNumber = 2 } = {}) => ({
  kind: 'pdfText',
  page: pageNumber,
  start,
  end: start + text.length,
  lineStart: 1,
  lineEnd: 1,
  text,
  before,
  after,
  docHash
})

const resolve = (locator, text, pageCount = 12) =>
  resolvePdfTextAnchor(locator, text === undefined ? undefined : page(text), pageCount)

test('同一个哈希：原偏移仍是原文就 exact', () => {
  const text = '第一段。目标句。第三段。'
  const locator = at(text.indexOf('目标句'), '目标句')
  assert.deepEqual(resolve(locator, text + '\n追加的一句。'), {
    state: 'exact',
    range: { start: 4, end: 7 }
  })
})

test('哈希变了但原位置仍是原文：exact', () => {
  const text = '第一段。目标句。第三段。'
  const locator = at(text.indexOf('目标句'), '目标句')
  assert.deepEqual(resolve(locator, text + '\n追加的一句。'), {
    state: 'exact',
    range: { start: 4, end: 7 }
  })
})

test('同一页里换了位置：moved 到新偏移', () => {
  const text = '第一行\n第二行：目标在这里。\n第三行\n'
  const locator = at(text.indexOf('目标在这里'), '目标在这里')
  const inserted = '新的一行\n再加一行\n'
  const result = resolve(locator, inserted + text)
  assert.equal(result.state, 'moved')
  assert.deepEqual(result.range, {
    start: locator.start + inserted.length,
    end: locator.end + inserted.length
  })
})

test('同一句出现两次：before/after 收窄到读者选的那一处', () => {
  const original = '开头。目标句。中间。目标句。结尾。'
  const second = original.lastIndexOf('目标句')
  const locator = at(second, '目标句', { before: '中间。', after: '。结尾。' })
  const current = '新插一句。' + original
  const result = resolve(locator, current)
  assert.equal(result.state, 'moved')
  assert.equal(current.slice(result.range.start, result.range.end), '目标句')
  // The second copy, not the newly inserted first one.
  assert.equal(result.range.start, current.lastIndexOf('目标句'))
})

test('上下文全改了但句子还在：取离原偏移最近的一处，不报 lost', () => {
  const locator = at(0, '目标', { before: '不存在的前文', after: '不存在的后文' })
  const result = resolve(locator, 'A目标B目标C')
  assert.equal(result.state, 'moved')
  assert.deepEqual(result.range, { start: 1, end: 3 })
})

test('这一页没有这句话：lost，不跨页找', () => {
  const locator = at(0, '只在别页出现')
  assert.deepEqual(resolve(locator, '本页的其它文字。'), { state: 'lost' })
})

test('页不存在：lost', () => {
  for (const pageNumber of [0, -1, 13, 1.5]) {
    assert.deepEqual(resolve(at(0, '原文', { page: pageNumber }), '原文'), { state: 'lost' })
  }
  assert.deepEqual(resolve(at(0, '原文', { page: 1 }), '原文', 0), { state: 'lost' })
})

test('页文本还没取到：unknown，不是 lost', () => {
  const result = resolvePdfTextAnchor(at(0, '原文'), undefined, 12)
  assert.deepEqual(result, { state: 'unknown' })
})

test('页文本是空的（扫描页）：lost', () => {
  assert.deepEqual(resolve(at(0, '原文'), ''), { state: 'lost' })
  // An empty locator text is not a passage either.
  assert.deepEqual(resolve(at(0, ''), '原文'), { state: 'lost' })
})

const PDF_REGION = {
  kind: 'pdfRegion',
  page: 3,
  rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  docHash: 'h1'
}

const IMAGE_REGION = {
  kind: 'imageRegion',
  rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  docHash: 'h1'
}

test('矩形旁问：页还在就画，哈希相同 exact，不同 moved，页没了 lost', () => {
  assert.equal(resolvePdfRegionAnchor(PDF_REGION, 12, 'h1'), 'exact')
  // Position is not content: a changed file still has this page rectangle.
  assert.equal(resolvePdfRegionAnchor(PDF_REGION, 12, 'h2'), 'moved')
  for (const pageCount of [0, 2])
    assert.equal(resolvePdfRegionAnchor(PDF_REGION, pageCount, 'h1'), 'lost')
  assert.equal(resolvePdfRegionAnchor({ ...PDF_REGION, page: 0 }, 12, 'h1'), 'lost')
})

test('图片矩形旁问：哈希相同 exact，不同 moved', () => {
  assert.equal(resolveImageRegionAnchor(IMAGE_REGION, 'h1'), 'exact')
  assert.equal(resolveImageRegionAnchor(IMAGE_REGION, 'h2'), 'moved')
  assert.equal(resolveImageRegionAnchor(null, 'h1'), 'lost')
})
