import assert from 'node:assert/strict'
import test from 'node:test'

import { pageAtScroll, placeFromScroll, scrollForPlace } from '../src/renderer/src/pdfScroll.ts'

// The last page is shorter, as a PDF's final page often is.
const pages = [
  { top: 0, height: 1000 },
  { top: 1024, height: 500 }
]

test('pageAtScroll：页内、页缝、最后一页与空栈', () => {
  assert.equal(pageAtScroll({ scrollTop: 0, pages }), 1)
  assert.equal(pageAtScroll({ scrollTop: 999, pages }), 1)
  assert.equal(pageAtScroll({ scrollTop: 1024, pages }), 2)
  assert.equal(pageAtScroll({ scrollTop: 5000, pages }), 2)
  assert.equal(pageAtScroll({ scrollTop: -50, pages }), 1)
  assert.equal(pageAtScroll({ scrollTop: 0, pages: [] }), 1)
})

test('placeFromScroll：页顶 / 页中 / 页底 / 最后一页之后', () => {
  assert.deepEqual(placeFromScroll({ scrollTop: 0, pages }), { page: 1, fraction: 0 })
  assert.deepEqual(placeFromScroll({ scrollTop: 500, pages }), { page: 1, fraction: 0.5 })
  assert.deepEqual(placeFromScroll({ scrollTop: 1000, pages }), { page: 2, fraction: 0 })
  assert.deepEqual(placeFromScroll({ scrollTop: 1274, pages }), { page: 2, fraction: 0.5 })
  assert.deepEqual(placeFromScroll({ scrollTop: 5000, pages }), { page: 2, fraction: 1 })
  assert.deepEqual(placeFromScroll({ scrollTop: -10, pages }), { page: 1, fraction: 0 })
  assert.deepEqual(placeFromScroll({ scrollTop: 0, pages: [] }), { page: 1, fraction: 0 })
})

test('scrollForPlace：页顶、页中、页底都回到同一个位置', () => {
  assert.equal(scrollForPlace({ place: { page: 1, fraction: 0 }, pages }), 0)
  assert.equal(scrollForPlace({ place: { page: 1, fraction: 0.5 }, pages }), 500)
  assert.equal(scrollForPlace({ place: { page: 1, fraction: 1 }, pages }), 1000)
  assert.equal(scrollForPlace({ place: { page: 2, fraction: 0 }, pages }), 1024)
  assert.equal(scrollForPlace({ place: { page: 2, fraction: 1 }, pages }), 1524)
  assert.equal(scrollForPlace({ place: { page: 2, fraction: 0.5 }, pages }), 1274)
})

test('scrollForPlace：页数变少时钳到最后一页，分数保留', () => {
  const shorter = [{ top: 0, height: 1000 }]
  assert.equal(scrollForPlace({ place: { page: 9, fraction: 0.5 }, pages: shorter }), 500)
  assert.equal(scrollForPlace({ place: { page: 0, fraction: 0.25 }, pages }), 250)
  assert.equal(scrollForPlace({ place: { page: 1, fraction: 2 }, pages }), 1000)
  assert.equal(scrollForPlace({ place: { page: 1, fraction: -1 }, pages }), 0)
  assert.equal(scrollForPlace({ place: { page: 1, fraction: 0.5 }, pages: [] }), 0)
})

test('placeFromScroll 与 scrollForPlace 往返一致', () => {
  for (const scrollTop of [0, 1, 250, 500, 999, 1024, 1300, 1524, 9000]) {
    const place = placeFromScroll({ scrollTop, pages })
    const again = scrollForPlace({ place, pages })
    // Past the end the place clamps to the last page's bottom, so the round
    // trip stops at the last pixel of content.
    assert.equal(again, Math.min(scrollTop, 1524), String(scrollTop))
  }
})
