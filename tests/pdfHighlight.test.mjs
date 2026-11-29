import assert from 'node:assert/strict'
import test from 'node:test'

import { mergeRects, multiply, pdfJumpRects } from '../src/renderer/src/pdfHighlight.ts'

const identity = [1, 0, 0, 1, 0, 0]

test('PDF 高亮：区域锚点按页面尺寸还原成矩形', () => {
  const rects = pdfJumpRects({
    locator: { kind: 'pdfRegion', page: 1, rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }, docHash: 'h' },
    pageCount: 3,
    width: 1000,
    height: 500
  })
  assert.deepEqual(rects, [{ left: 100, top: 100, width: 300, height: 200 }])
})

test('PDF 高亮：文本锚点落在文字条目上，部分选中按比例收窄', () => {
  const item = {
    str: 'hello',
    hasEOL: false,
    transform: [10, 0, 0, 10, 10, 100],
    width: 5,
    height: 10
  }
  const locator = {
    kind: 'pdfText',
    page: 1,
    start: 1,
    end: 4,
    lineStart: 1,
    lineEnd: 1,
    text: 'ell',
    before: 'h',
    after: 'lo',
    docHash: 'h'
  }
  const rects = pdfJumpRects({
    locator,
    pageCount: 1,
    width: 500,
    height: 700,
    items: [item],
    viewport: identity
  })
  assert.deepEqual(rects, [{ left: 11, top: 90, width: 3, height: 10 }])
})

test('PDF 高亮：找不到文字时没有矩形，交给整页高亮', () => {
  const rects = pdfJumpRects({
    locator: {
      kind: 'pdfText',
      page: 1,
      start: 0,
      end: 5,
      lineStart: 1,
      lineEnd: 1,
      text: 'other',
      before: '',
      after: '',
      docHash: 'h'
    },
    pageCount: 1,
    width: 500,
    height: 700,
    items: [{ str: 'hello', transform: [1, 0, 0, 1, 0, 100], width: 50 }],
    viewport: identity
  })
  assert.equal(rects, undefined)
})

test('PDF 高亮：同一行的相邻条目合并成一个矩形', () => {
  assert.deepEqual(
    mergeRects([
      { left: 10, top: 90, width: 50, height: 10 },
      { left: 62, top: 90, width: 20, height: 10 }
    ]),
    [{ left: 10, top: 90, width: 72, height: 10 }]
  )
  assert.deepEqual(multiply(identity, identity), identity)
})
