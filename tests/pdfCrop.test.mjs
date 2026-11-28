import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CAPTURE_JPEG_QUALITY,
  CAPTURE_MAX_BYTES,
  CAPTURE_SHRINK,
  CAPTURE_TARGET_EDGE,
  captureCanvasSize,
  captureRetry,
  captureScale,
  clampRect,
  cropCanvasSize,
  displaySize,
  rectFromPoints,
  rotateRect
} from '../src/renderer/src/pdfCrop.ts'

const close = (actual, expected, message) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${message ?? 'value'}: ${actual} !== ${expected}`
  )

const page = { width: 1000, height: 500 }

test('rectFromPoints：正向、反向与越界都归一到页内', () => {
  const forward = rectFromPoints({ start: { x: 100, y: 50 }, end: { x: 400, y: 250 }, page })
  assert.ok(forward)
  close(forward.x, 0.1)
  close(forward.y, 0.1)
  close(forward.width, 0.3)
  close(forward.height, 0.4)

  const backward = rectFromPoints({ start: { x: 400, y: 250 }, end: { x: 100, y: 50 }, page })
  assert.deepEqual(backward, forward)

  // Points outside the page clamp to its edge, so a drag that leaves the page
  // still frames the part that is on it.
  const outside = rectFromPoints({
    start: { x: -50, y: -50 },
    end: { x: 1200, y: 600 },
    page
  })
  assert.deepEqual(outside, { x: 0, y: 0, width: 1, height: 1 })
})

test('rectFromPoints：小于 4×4 CSS px 的拖动不算框选', () => {
  assert.equal(
    rectFromPoints({ start: { x: 10, y: 10 }, end: { x: 13, y: 200 }, page }),
    undefined
  )
  assert.equal(
    rectFromPoints({ start: { x: 10, y: 10 }, end: { x: 200, y: 13 }, page }),
    undefined
  )
  assert.ok(rectFromPoints({ start: { x: 10, y: 10 }, end: { x: 14, y: 14 }, page }))
  // The caller may ask for a different minimum.
  assert.ok(
    rectFromPoints({ start: { x: 10, y: 10 }, end: { x: 12, y: 12 }, page, minPx: 1 })
  )
})

test('rectFromPoints：没有页尺寸就没有矩形', () => {
  assert.equal(
    rectFromPoints({ start: { x: 0, y: 0 }, end: { x: 10, y: 10 }, page: { width: 0, height: 500 } }),
    undefined
  )
  assert.equal(
    rectFromPoints({
      start: { x: 0, y: 0 },
      end: { x: 10, y: 10 },
      page: { width: Number.NaN, height: 500 }
    }),
    undefined
  )
})

test('clampRect：钳在 0–1，宽度不会越过右边缘', () => {
  assert.deepEqual(clampRect({ x: -0.2, y: 0.5, width: 0.5, height: 2 }), {
    x: 0,
    y: 0.5,
    width: 0.5,
    height: 0.5
  })
  const edge = clampRect({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 })
  assert.equal(edge.x, 0.9)
  assert.equal(edge.y, 0.9)
  close(edge.width, 0.1)
  close(edge.height, 0.1)
  // A value that is not a number is no width, not an infinite one.
  assert.deepEqual(clampRect({ x: Number.NaN, y: 0, width: 0.4, height: 0.4 }), {
    x: 0,
    y: 0,
    width: 0.4,
    height: 0.4
  })
  assert.deepEqual(clampRect({ x: 0, y: 0, width: Number.NaN, height: 0.4 }), {
    x: 0,
    y: 0,
    width: 0,
    height: 0.4
  })
})

test('captureScale：2× 下限、8× 上限、1600px 目标与 2048px / 4MP 封顶', () => {
  // The long edge is 800, so 1600 / 800 is exactly the 2× floor.
  assert.equal(captureScale({ width: 800, height: 600 }), 2)
  // Small pages are enlarged to the target, up to 8×.
  assert.equal(captureScale({ width: 400, height: 300 }), 4)
  assert.equal(captureScale({ width: 100, height: 100 }), 8)
  // A big page cannot take 2×: the 2048px edge wins.
  close(captureScale({ width: 1600, height: 900 }), 2048 / 1600)
  close(captureScale({ width: 2000, height: 1000 }), 2048 / 2000)
  // A square page hits the 4 MP area cap before the edge cap.
  close(captureScale({ width: 1200, height: 1200 }), Math.sqrt(4_000_000 / (1200 * 1200)))
  assert.equal(CAPTURE_TARGET_EDGE, 1600)

  for (const size of [
    { width: 3000, height: 100 },
    { width: 100, height: 3000 },
    { width: 1200, height: 1200 },
    { width: 2000, height: 1000 }
  ]) {
    const scale = captureScale(size)
    const canvas = captureCanvasSize({ page: size, scale })
    assert.ok(Math.max(canvas.width, canvas.height) <= 2048, `${size.width}×${size.height}`)
    assert.ok(canvas.width * canvas.height <= 4_000_000, `${size.width}×${size.height}`)
  }
})

test('captureCanvasSize：四舍五入到像素，至少 1px', () => {
  assert.deepEqual(captureCanvasSize({ page: { width: 800, height: 600 }, scale: 2 }), {
    width: 1600,
    height: 1200
  })
  assert.deepEqual(captureCanvasSize({ page: { width: 0, height: 0 }, scale: 2 }), {
    width: 1,
    height: 1
  })
})

test('cropCanvasSize：归一化矩形落到像素，旋转页用显示后的尺寸', () => {
  const rect = { x: 0.25, y: 0.2, width: 0.5, height: 0.4 }
  assert.deepEqual(cropCanvasSize({ rect, page: { width: 1000, height: 500 } }), {
    x: 250,
    y: 100,
    width: 500,
    height: 200
  })
  // 90°: the displayed page is 500×1000, and the same rect maps into it.
  assert.deepEqual(cropCanvasSize({ rect, page: { width: 500, height: 1000 } }), {
    x: 125,
    y: 200,
    width: 250,
    height: 400
  })
  // A rect clipped at the right edge never runs past the page.
  assert.deepEqual(
    cropCanvasSize({
      rect: { x: 0.9, y: 0.9, width: 0.5, height: 0.5 },
      page: { width: 1000, height: 1000 }
    }),
    { x: 900, y: 900, width: 100, height: 100 }
  )
  // An empty source never becomes a one-pixel crop.
  assert.deepEqual(cropCanvasSize({ rect, page: { width: 0, height: 0 } }), {
    x: 0,
    y: 0,
    width: 0,
    height: 0
  })
})

test('rotateRect：0 / 90 / 180 / 270 的已知映射与四次 90° 回到原处', () => {
  const rect = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
  assert.deepEqual(rotateRect(rect, 0), rect)

  const r90 = rotateRect(rect, 90)
  close(r90.x, 0.4)
  close(r90.y, 0.1)
  close(r90.width, 0.4)
  close(r90.height, 0.3)

  const r180 = rotateRect(rect, 180)
  close(r180.x, 0.6)
  close(r180.y, 0.4)
  close(r180.width, 0.3)
  close(r180.height, 0.4)

  const r270 = rotateRect(rect, 270)
  close(r270.x, 0.2)
  close(r270.y, 0.6)
  close(r270.width, 0.4)
  close(r270.height, 0.3)

  let turned = rect
  for (let i = 0; i < 4; i += 1) turned = rotateRect(turned, 90)
  for (const key of ['x', 'y', 'width', 'height']) close(turned[key], rect[key], key)
})

test('displaySize：90° 与 270° 交换宽高', () => {
  const size = { width: 1000, height: 500 }
  assert.deepEqual(displaySize({ ...size, rotation: 0 }), size)
  assert.deepEqual(displaySize({ ...size, rotation: 90 }), { width: 500, height: 1000 })
  assert.deepEqual(displaySize({ ...size, rotation: 180 }), size)
  assert.deepEqual(displaySize({ ...size, rotation: 270 }), { width: 500, height: 1000 })
})

test('captureRetry：5 MB 的 PNG / JPEG 边界与 0.75 递减', () => {
  assert.equal(captureRetry({ mime: 'image/png', scale: 2, bytes: CAPTURE_MAX_BYTES }), undefined)
  assert.deepEqual(
    captureRetry({ mime: 'image/png', scale: 2, bytes: CAPTURE_MAX_BYTES + 1 }),
    { mime: 'image/jpeg', quality: CAPTURE_JPEG_QUALITY, scale: 2 }
  )
  assert.deepEqual(
    captureRetry({ mime: 'image/jpeg', scale: 2, bytes: CAPTURE_MAX_BYTES + 1 }),
    { mime: 'image/jpeg', quality: CAPTURE_JPEG_QUALITY, scale: 2 * CAPTURE_SHRINK }
  )
  assert.equal(captureRetry({ mime: 'image/jpeg', scale: 1, bytes: 1024 }), undefined)
})
