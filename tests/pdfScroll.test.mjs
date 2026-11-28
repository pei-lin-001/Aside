import assert from 'node:assert/strict'
import test from 'node:test'

import { pageAtScroll, pageBoxes, placeFromScroll, scrollForPlace } from '../src/renderer/src/pdfScroll.ts'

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

test('pageBoxes：页宽 × 各自比例，页缝只在页与页之间', () => {
  const boxes = pageBoxes({ width: 600, gap: 24, ratios: [1.5, 1.5, 0.75] })
  assert.deepEqual(boxes, [
    { top: 0, height: 900 },
    { top: 924, height: 900 },
    { top: 1848, height: 450 }
  ])
  // The head's page comes from the same boxes the slots are laid out with.
  assert.equal(pageAtScroll({ scrollTop: 0, pages: boxes }), 1)
  assert.equal(pageAtScroll({ scrollTop: 899, pages: boxes }), 1)
  assert.equal(pageAtScroll({ scrollTop: 924, pages: boxes }), 2)
  assert.equal(pageAtScroll({ scrollTop: 1850, pages: boxes }), 3)
})

test('pageBoxes：空栈、零宽和坏比例都不产生负高度', () => {
  assert.deepEqual(pageBoxes({ width: 600, ratios: [] }), [])
  assert.deepEqual(pageBoxes({ width: 0, gap: 24, ratios: [1.5] }), [{ top: 0, height: 0 }])
  assert.deepEqual(
    pageBoxes({
      width: 300,
      gap: 10,
      ratios: [Number.NaN, 0.5, Number.POSITIVE_INFINITY]
    }),
    [
      { top: 0, height: 0 },
      { top: 10, height: 150 },
      { top: 170, height: 0 }
    ]
  )
  // A negative gap is no gap, never an overlap.
  assert.deepEqual(pageBoxes({ width: 100, gap: -20, ratios: [1, 1] }), [
    { top: 0, height: 100 },
    { top: 100, height: 100 }
  ])
})

test('pageBoxes：比例修正后，页槽与页眉仍读同一份几何', () => {
  // Page 2 was placed with page 1's 1.5 until it mounted; its own 0.5 pulls
  // page 3 up, and the same scroll now sits on a later page.
  const before = pageBoxes({ width: 600, gap: 24, ratios: [1.5, 1.5, 1.5] })
  const after = pageBoxes({ width: 600, gap: 24, ratios: [1.5, 0.5, 1.5] })
  assert.equal(before[2].top, 1848)
  assert.equal(after[2].top, 1248)
  assert.equal(pageAtScroll({ scrollTop: 1500, pages: before }), 2)
  assert.equal(pageAtScroll({ scrollTop: 1500, pages: after }), 3)
  assert.equal(pageAtScroll({ scrollTop: 1000, pages: after }), 2)
})
