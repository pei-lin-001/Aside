import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clampPanel,
  defaultPanel,
  FLOAT_INSET,
  movePanel,
  PANEL_HEIGHT,
  PANEL_MARGIN,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
  PANEL_WIDTH,
  resizePanel,
  sameRect,
  sanitizePanelRect
} from '../src/renderer/src/noteGeometry.ts'

const viewport = { width: 1400, height: 900 }

test('笔记面板：正文右边够宽就停在空白里', () => {
  const rect = defaultPanel({
    viewport,
    pageRight: 1400,
    columnRight: 900,
    frameTop: 80,
    composerTop: 760
  })
  // 1400 - 900 - 34 - 12 = 454px of gutter: enough for the asked 400px.
  assert.equal(rect.x, 912)
  assert.equal(rect.y, 92)
  assert.equal(rect.width, PANEL_WIDTH)
  assert.equal(rect.height, PANEL_HEIGHT)
  // The panel stays inside the window's own margin.
  assert.ok(rect.x + rect.width <= 1400 - PANEL_MARGIN)

  // Just enough gutter: the panel becomes narrower rather than moving over text.
  const tight = defaultPanel({
    viewport,
    pageRight: 1400,
    columnRight: 1400 - 34 - 12 - PANEL_MIN_WIDTH,
    frameTop: 80,
    composerTop: 760
  })
  assert.equal(tight.width, PANEL_MIN_WIDTH)
  assert.equal(tight.x, 1400 - 34 - 12 - PANEL_MIN_WIDTH + 12)
})

test('笔记面板：空白不够就浮在输入框上方偏右', () => {
  const rect = defaultPanel({
    viewport,
    pageRight: 1400,
    columnRight: 1150,
    frameTop: 80,
    composerTop: 760
  })
  assert.equal(rect.width, PANEL_WIDTH)
  // Clear of the jump rail and the scrollbar at the pane's right edge, or the
  // panel's default place would hide the reader's way through the round.
  assert.equal(rect.x + rect.width, 1400 - FLOAT_INSET)
  assert.ok(rect.x + rect.width <= 1400 - PANEL_MARGIN)
  // 12px of air above the composer, plus the launcher's own room.
  assert.equal(rect.y + rect.height, 760 - 12 - 38)
  assert.equal(rect.y, 760 - 12 - 38 - PANEL_HEIGHT)
})

test('笔记面板：正文右边够宽时，面板不盖住输入框', () => {
  const shallow = defaultPanel({
    viewport,
    pageRight: 1400,
    columnRight: 900,
    frameTop: 80,
    composerTop: 600
  })
  // The asked 560px would reach past 600; the sheet stops above the composer.
  assert.equal(shallow.height, 600 - 12 - (80 + 12))
  assert.equal(shallow.y, 92)
  assert.ok(shallow.y + shallow.height <= 600)
})

test('笔记面板：小窗口把面板收进窗内，最小尺寸让位', () => {
  const small = defaultPanel({
    viewport: { width: 500, height: 500 },
    pageRight: 500,
    columnRight: 200,
    frameTop: 40,
    composerTop: 400
  })
  assert.equal(small.width, 400)
  assert.equal(small.height, PANEL_MIN_HEIGHT)
  assert.equal(small.x, 500 - FLOAT_INSET - 400)
  assert.ok(small.y + small.height <= 400)

  // A window narrower than the minimum: the panel is as big as the window
  // allows, not larger.
  const tiny = clampPanel({ x: 40, y: 40, width: 900, height: 900 }, { width: 200, height: 200 })
  assert.deepEqual(tiny, { x: 12, y: 12, width: 176, height: 176 })
})

test('笔记面板：拖动不会跑出窗口，尺寸有下限也有上限', () => {
  const start = { x: 100, y: 100, width: 400, height: 400 }
  assert.deepEqual(movePanel(start, 10, 20, viewport), {
    x: 110,
    y: 120,
    width: 400,
    height: 400
  })

  const pushed = movePanel(start, 5000, 5000, viewport)
  assert.equal(pushed.x, viewport.width - PANEL_MARGIN - 400)
  assert.equal(pushed.y, viewport.height - PANEL_MARGIN - 400)

  const pulled = movePanel(start, -5000, -5000, viewport)
  assert.equal(pulled.x, PANEL_MARGIN)
  assert.equal(pulled.y, PANEL_MARGIN)

  assert.deepEqual(clampPanel({ x: 0, y: 0, width: 100, height: 100 }, viewport), {
    x: PANEL_MARGIN,
    y: PANEL_MARGIN,
    width: PANEL_MIN_WIDTH,
    height: PANEL_MIN_HEIGHT
  })

  assert.deepEqual(clampPanel({ x: 900, y: 800, width: 2000, height: 2000 }, viewport), {
    x: PANEL_MARGIN,
    y: PANEL_MARGIN,
    width: viewport.width - PANEL_MARGIN * 2,
    height: viewport.height - PANEL_MARGIN * 2
  })
})

test('笔记面板：从四边四角缩放，对边不动', () => {
  const start = { x: 100, y: 100, width: 400, height: 400 }

  // A roomy sheet can lose 100px from the west without reaching the minimum.
  assert.deepEqual(resizePanel({ ...start, width: 500 }, 'w', 100, 0, viewport), {
    x: 200,
    y: 100,
    width: 400,
    height: 400
  })
  // The west edge stops at the minimum size of the east edge stays put.
  assert.deepEqual(resizePanel(start, 'w', 5000, 0, viewport), {
    x: 500 - PANEL_MIN_WIDTH,
    y: 100,
    width: PANEL_MIN_WIDTH,
    height: 400
  })
  // The east edge stops at the window margin.
  const east = resizePanel(start, 'e', 5000, 0, viewport)
  assert.equal(east.x, 100)
  assert.equal(east.x + east.width, viewport.width - PANEL_MARGIN)

  const north = resizePanel(start, 'n', 0, 5000, viewport)
  assert.equal(north.y, 500 - PANEL_MIN_HEIGHT)
  assert.equal(north.y + north.height, 500)

  // A corner moves both axes; the opposite corner is still where it was.
  const corner = resizePanel(start, 'se', 5000, 5000, viewport)
  assert.deepEqual(
    { x: corner.x, y: corner.y, right: corner.x + corner.width, bottom: corner.y + corner.height },
    {
      x: 100,
      y: 100,
      right: viewport.width - PANEL_MARGIN,
      bottom: viewport.height - PANEL_MARGIN
    }
  )
  const topLeft = resizePanel(start, 'nw', -5000, -5000, viewport)
  assert.equal(topLeft.x, PANEL_MARGIN)
  assert.equal(topLeft.y, PANEL_MARGIN)
  assert.equal(topLeft.x + topLeft.width, 500)
  assert.equal(topLeft.y + topLeft.height, 500)

  assert.ok(sameRect(resizePanel(start, 'n', 0, 0, viewport), start))
})

test('笔记面板：记住的尺寸只认四个有限的数', () => {
  const rect = { x: 10, y: 20, width: 320, height: 380 }
  assert.deepEqual(sanitizePanelRect(rect), rect)
  assert.equal(sanitizePanelRect(null), null)
  assert.equal(sanitizePanelRect('x'), null)
  assert.equal(sanitizePanelRect({ x: 1, y: 2, width: 3 }), null)
  assert.equal(sanitizePanelRect({ x: 1, y: 2, width: 3, height: Number.NaN }), null)
  assert.equal(
    sanitizePanelRect({ x: 1, y: 2, width: 3, height: Number.POSITIVE_INFINITY }),
    null
  )
})
