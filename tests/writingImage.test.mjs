import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MIN_COLUMN_SHARE,
  dropPositionAt,
  resizeImage,
  scaledPercent,
  zoomFactor
} from '../src/renderer/src/writing/editor/image/geometry.ts'

/**
 * The arithmetic behind the picture's two gestures.
 *
 * Both are pure functions on purpose: what a drag *looks like* while the
 * pointer moves is a DOM matter, but which width it settles on and where a
 * dropped figure lands are decisions the e2e cannot check pixel by pixel —
 * they are checked here, and the e2e only proves the gesture reaches them.
 */

const box = (from, to, top, bottom) => ({ from, to, top, bottom })

test('拖角等比缩放：右下角向左 100px，宽高按原比例一起变小', () => {
  const size = resizeImage({
    start: { width: 400, height: 300 },
    corner: 'se',
    dx: -100,
    dy: 0,
    columnWidth: 500
  })
  assert.deepEqual(size, { width: 300, height: 225 })
  assert.ok(Math.abs(size.width / size.height - 4 / 3) < 0.01)
})

test('拖角等比缩放：四个角的方向都朝指针走', () => {
  const start = { width: 400, height: 300 }
  const columnWidth = 800
  // 右侧两角向右是变大，左侧两角向右是变小。
  assert.equal(resizeImage({ start, corner: 'se', dx: 60, dy: 0, columnWidth }).width, 460)
  assert.equal(resizeImage({ start, corner: 'ne', dx: 60, dy: 0, columnWidth }).width, 460)
  assert.equal(resizeImage({ start, corner: 'sw', dx: 60, dy: 0, columnWidth }).width, 340)
  assert.equal(resizeImage({ start, corner: 'nw', dx: 60, dy: 0, columnWidth }).width, 340)
})

test('拖角等比缩放：上下拖动也改宽度，取位移大的那个方向', () => {
  // 下边往上拖 180px：高度 120，宽 160 —— 比横向不动（400）更远，取竖向。
  const size = resizeImage({
    start: { width: 400, height: 300 },
    corner: 'se',
    dx: 5,
    dy: -180,
    columnWidth: 500
  })
  assert.deepEqual(size, { width: 160, height: 120 })
})

test('下限是版心宽的 10%，上限是整栏', () => {
  const start = { width: 400, height: 200 }
  const columnWidth = 500
  const tiny = resizeImage({ start, corner: 'se', dx: -5000, dy: 0, columnWidth })
  assert.equal(tiny.width, Math.round(columnWidth * MIN_COLUMN_SHARE))
  assert.equal(tiny.width, 50)
  assert.equal(tiny.height, 25)

  const huge = resizeImage({ start, corner: 'se', dx: 5000, dy: 0, columnWidth })
  assert.equal(huge.width, columnWidth)
  assert.equal(huge.height, 250)
})

test('下限同样管住向内的左边手柄', () => {
  const size = resizeImage({
    start: { width: 120, height: 80 },
    corner: 'nw',
    dx: 400,
    dy: 0,
    columnWidth: 500
  })
  assert.equal(size.width, 50)
  assert.equal(size.height, 33)
})

test('落笔的宽高是整数像素', () => {
  const size = resizeImage({
    start: { width: 333, height: 250 },
    corner: 'se',
    dx: -100,
    dy: 0,
    columnWidth: 500
  })
  assert.equal(size.width, 233)
  assert.ok(Number.isInteger(size.width) && Number.isInteger(size.height))
  // 233 / 175 = 1.331：取整只让比例差千分之几，不会拉歪。
  assert.ok(Math.abs(size.width / size.height - 333 / 250) < 0.01)
})

test('版心量不出来时用它自己的宽做上限，不会除零', () => {
  const size = resizeImage({
    start: { width: 300, height: 150 },
    corner: 'se',
    dx: 40,
    dy: 0,
    columnWidth: 0
  })
  assert.equal(size.width, 300)
  assert.equal(size.height, 150)
})

test('拖动中显示的百分比按版心宽算，取整', () => {
  assert.equal(scaledPercent(310, 500), 62)
  assert.equal(scaledPercent(500, 500), 100)
  assert.equal(scaledPercent(50, 500), 10)
  assert.equal(scaledPercent(10, 0), 0)
})

test('缩放的换算：屏幕像素 ÷ 页面像素，量不到就是 1', () => {
  // 100 的尺子画出来 67 / 100 / 150 像素。
  assert.equal(zoomFactor(67, 100), 0.67)
  assert.equal(zoomFactor(100, 100), 1)
  assert.equal(zoomFactor(150, 100), 1.5)
  // 量不到东西的时候不改变任何数：调用方可以无条件除。
  assert.equal(zoomFactor(0, 100), 1)
  assert.equal(zoomFactor(100, 0), 1)
  assert.equal(zoomFactor(Number.NaN, 100), 1)
})

test('缩放下拖动 +40 屏幕像素：存下的是 40 ÷ 系数，屏幕上的变化仍是 40', () => {
  // What the gesture does: the picture's drawn box and the pointer's travel are
  // both screen pixels; both are divided by the factor before `resizeImage`.
  for (const scale of [0.67, 1, 1.5]) {
    const stored = 200
    const start = { width: stored * scale, height: (stored * scale) / 2.4 }
    const column = 480
    const size = resizeImage({
      start: { width: start.width / scale, height: start.height / scale },
      corner: 'se',
      dx: 40 / scale,
      dy: 0,
      columnWidth: column
    })
    const expected = stored + 40 / scale
    assert.ok(
      Math.abs(size.width - expected) <= expected * 0.03,
      `${scale}：应为 ${expected} 上下，实际 ${size.width}`
    )
    // And the picture on screen grew by the reader's own 40 pixels.
    const drawnBefore = start.width
    const drawnAfter = Math.min(size.width, column) * scale
    assert.ok(Math.abs(drawnAfter - drawnBefore - 40) <= 3, `${scale}：屏幕上变了 ${drawnAfter - drawnBefore}`)
  }
})

test('落点：只认两个顶层块之间的缝，段落中间按上下半区吸到最近的缝', () => {
  const blocks = [box(1, 20, 100, 160), box(20, 40, 160, 240), box(40, 60, 240, 300)]
  // 第一块上半区：落在它前面；下半区：落在它后面。
  assert.equal(dropPositionAt(blocks, 110), 1)
  assert.equal(dropPositionAt(blocks, 150), 20)
  // 中间那一块的下半区：落在它后面。
  assert.equal(dropPositionAt(blocks, 220), 40)
  // 纸面上方、下方：分别是第一块之前、最后一块之后，越界不会跑出文档。
  assert.equal(dropPositionAt(blocks, 20), 1)
  assert.equal(dropPositionAt(blocks, 900), 60)
})

test('落点：拖到自己身上没有落点（不显示指示线）', () => {
  const blocks = [box(1, 20, 100, 160), box(20, 40, 160, 240), box(40, 60, 240, 300)]
  const moving = { from: 20, to: 40 }
  // 自己的上半区、下半区、以及正好落在自己的缝上，都不算落点。
  assert.equal(dropPositionAt(blocks, 170, { moving }), null)
  assert.equal(dropPositionAt(blocks, 230, { moving }), null)
  assert.equal(dropPositionAt(blocks, 160, { moving }), null)
  assert.equal(dropPositionAt(blocks, 240, { moving }), null)
  // 别人家的缝照常是落点。
  assert.equal(dropPositionAt(blocks, 310, { moving }), 60)
  assert.equal(dropPositionAt(blocks, 110, { moving }), 1)
})

test('落点：没有块时没有落点', () => {
  assert.equal(dropPositionAt([], 100), null)
})
