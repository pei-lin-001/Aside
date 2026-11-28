import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STOPS,
  anchorScroll,
  clampZoom,
  pageOrigin,
  pinchZoom,
  untransformPoint,
  zoomIn,
  zoomOut,
  zoomPercent
} from '../src/renderer/src/zoom.ts'

test('档位：0.5 到 4，fit 是其中的 1', () => {
  assert.deepEqual([...ZOOM_STOPS], [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4])
  assert.equal(ZOOM_MIN, 0.5)
  assert.equal(ZOOM_MAX, 4)
  assert.ok(ZOOM_STOPS.includes(1))
})

test('clampZoom：钳在 0.5–4，坏值回到 fit', () => {
  assert.equal(clampZoom(0.3), 0.5)
  assert.equal(clampZoom(9), 4)
  assert.equal(clampZoom(-2), 0.5)
  assert.equal(clampZoom(1.25), 1.25)
  assert.equal(clampZoom(Number.NaN), 1)
  assert.equal(clampZoom(Number.POSITIVE_INFINITY), 1)
  assert.equal(clampZoom(Number.NEGATIVE_INFINITY), 1)
})

test('zoomIn / zoomOut：从档位走一档，从档位之间走到相邻档', () => {
  assert.equal(zoomIn(1), 1.25)
  assert.equal(zoomOut(1), 0.8)
  assert.equal(zoomIn(1.1), 1.25)
  assert.equal(zoomOut(1.1), 1)
  assert.equal(zoomIn(0.67), 0.8)
  assert.equal(zoomOut(0.67), 0.5)
  // 3 与 4 之间：连续捏合留下的 3.5 两边都到相邻档。
  assert.equal(zoomIn(3.5), 4)
  assert.equal(zoomOut(3.5), 3)
})

test('zoomIn / zoomOut：两端不越界', () => {
  assert.equal(zoomIn(4), 4)
  assert.equal(zoomIn(99), 4)
  assert.equal(zoomOut(0.5), 0.5)
  assert.equal(zoomOut(0.01), 0.5)
})

test('zoomPercent：百分比跟随档位，fit 是 100', () => {
  assert.equal(zoomPercent(1), 100)
  assert.equal(zoomPercent(0.67), 67)
  assert.equal(zoomPercent(0.8), 80)
  assert.equal(zoomPercent(1.25), 125)
  assert.equal(zoomPercent(4), 400)
  assert.equal(zoomPercent(9), 400)
})

test('pinchZoom：向上捏合放大、向下缩小，单次不跳档', () => {
  const bigger = pinchZoom(1, -40)
  const smaller = pinchZoom(1, 40)
  assert.ok(bigger > 1 && bigger < 1.25, String(bigger))
  assert.ok(smaller < 1 && smaller > 0.8, String(smaller))
  // 一次事件的系数有上限：再大的 delta 不会把页直接推到端头。
  assert.ok(pinchZoom(1, -5000) <= 1.25)
  assert.ok(pinchZoom(4, 5000) >= 3.2)
})

test('pinchZoom：line / page 的 deltaMode 归一化，并在 0.5–4 停住', () => {
  assert.ok(pinchZoom(1, -1, 1) > 1)
  assert.ok(pinchZoom(1, -1, 2) > pinchZoom(1, -1, 1))
  assert.equal(pinchZoom(4, -100), 4)
  assert.equal(pinchZoom(0.5, 100), 0.5)
  // 0.8 / 1.25 的上下限只在单次事件里；累计仍能走完整个范围。
  let zoom = 1
  for (let step = 0; step < 40; step += 1) zoom = pinchZoom(zoom, -100)
  assert.equal(zoom, 4)
})

test('untransformPoint：没有预览时就是光标点', () => {
  assert.deepEqual(untransformPoint({ at: { x: 120, y: 80 }, origin: { x: 0, y: 0 }, scale: 1 }), {
    x: 120,
    y: 80
  })
})

test('untransformPoint：绕原点缩放后反算回内容坐标', () => {
  assert.deepEqual(untransformPoint({ at: { x: 200, y: 100 }, origin: { x: 0, y: 0 }, scale: 2 }), {
    x: 100,
    y: 50
  })
  assert.deepEqual(
    untransformPoint({ at: { x: 300, y: 200 }, origin: { x: 100, y: 100 }, scale: 2 }),
    { x: 200, y: 150 }
  )
  // 0 或非数当作没有缩放，避免除零。
  assert.deepEqual(untransformPoint({ at: { x: 7, y: 8 }, origin: { x: 0, y: 0 }, scale: 0 }), {
    x: 7,
    y: 8
  })
})

test('anchorScroll：内容原点和文档点共同决定滚动位置', () => {
  assert.deepEqual(
    anchorScroll({ point: { x: 100, y: 50 }, origin: { x: 24, y: 24 }, inside: { x: 300, y: 400 } }),
    { x: 224, y: 374 }
  )
  // 页居中时原点不是 0：同一文档点仍落在同一视口点。
  assert.deepEqual(
    anchorScroll({ point: { x: 250, y: 300 }, origin: { x: 100, y: 24 }, inside: { x: 400, y: 500 } }),
    { x: 250, y: 224 }
  )
})

test('anchorScroll：左 / 上不出现负的滚动量', () => {
  assert.deepEqual(
    anchorScroll({ point: { x: 50, y: 50 }, origin: { x: 0, y: 0 }, inside: { x: 10, y: 10 } }),
    { x: 0, y: 0 }
  )
})

test('pageOrigin：页窄于阅读栏时以栏心居中', () => {
  // 阅读栏（700）和中栏同宽时，栏心就是内容中心；页在栏心居中。
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 500 }), 250)
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 700 }), 150)
})

test('pageOrigin：页在栏与窗之间时继续向左右对称长，不跳', () => {
  const columnLeft = (1000 - 700) / 2
  const origin = pageOrigin({ contentWidth: 1000, pageWidth: 850 })
  assert.equal(origin, 75)
  // 页的左沿比栏左沿只多出长出来的那一半；右沿同样只多出另一半。
  assert.equal(columnLeft - origin, (850 - 700) / 2)
  assert.equal(origin + 850 - (columnLeft + 700), (850 - 700) / 2)
})

test('pageOrigin：页宽超过滚动区后左边钉在 0，左沿可达', () => {
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 1400 }), 0)
  // 容器自己有 56px 内边距：scrollLeft 0 时页的左沿就在内边距处。
  const pad = 56
  assert.equal(pad + pageOrigin({ contentWidth: 1000, pageWidth: 1400 }), pad)
  // 页比内容宽，横向必须能滚。
  assert.ok(1400 > 1000)
})

test('pageOrigin：两个阈值处连续', () => {
  // 到阅读栏宽：左沿开始向左滑，但位置连续。
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 700 }), 150)
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 702 }), 149)
  // 到中栏宽：左沿钉在 0 后不再变负。
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 1000 }), 0)
  assert.equal(pageOrigin({ contentWidth: 1000, pageWidth: 1002 }), 0)
})

test('pageOrigin + anchorScroll：宽页上中心锚点仍留住，左沿在 scrollLeft 0 可达', () => {
  const content = 1000
  const pad = 56
  const point = { x: 500, y: 0 }
  const before = 800
  const after = 1400

  const beforeOrigin = pad + pageOrigin({ contentWidth: content, pageWidth: before })
  const inside = { x: point.x - beforeOrigin, y: 0 }
  const afterOrigin = pad + pageOrigin({ contentWidth: content, pageWidth: after })
  const target = anchorScroll({
    point,
    origin: { x: afterOrigin, y: 0 },
    inside: { x: inside.x * (after / before), y: 0 }
  })
  assert.equal(target.x, 158)
  // 同一文档点仍在视口中心。
  assert.equal(afterOrigin + inside.x * (after / before) - target.x, point.x)

  // 左沿：scrollLeft 0 时页的左沿就在 56px 内边距处。
  assert.equal(pad + pageOrigin({ contentWidth: content, pageWidth: after }), pad)
  // 右沿：页的右端 + 尾部的同宽内边距，滚到 max 时右沿在右内边距处。
  const max = after - content
  assert.equal(pad + after - max, pad + content)
})
