import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clampLauncher,
  clampPanel,
  defaultPanel,
  FLOAT_INSET,
  launcherDragged,
  launcherSpot,
  LAUNCHER_MARGIN,
  movePanel,
  PANEL_HEIGHT,
  PANEL_MARGIN,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
  PANEL_WIDTH,
  parseLauncherSpot,
  placeLauncher,
  resizePanel,
  sameRect,
  sanitizeLauncherSpot,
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

const pen = { width: 32, height: 32 }

test('笔记笔：拖到四边都留在窗内', () => {
  const small = clampLauncher({ x: -200, y: -200 }, pen, viewport)
  assert.deepEqual(small, { x: LAUNCHER_MARGIN, y: LAUNCHER_MARGIN })

  const big = clampLauncher({ x: 5000, y: 5000 }, pen, viewport)
  assert.deepEqual(big, {
    x: viewport.width - LAUNCHER_MARGIN - pen.width,
    y: viewport.height - LAUNCHER_MARGIN - pen.height
  })

  // A window smaller than the pen cannot hold both margins; the top-left one wins.
  assert.deepEqual(clampLauncher({ x: 500, y: 500 }, pen, { width: 20, height: 20 }), {
    x: LAUNCHER_MARGIN,
    y: LAUNCHER_MARGIN
  })

  // Rounded: a dragged pen never lands on a half pixel.
  assert.deepEqual(clampLauncher({ x: 10.6, y: 20.4 }, pen, viewport), { x: 11, y: 20 })
})

test('笔记笔：四像素以内是点击，超过才是拖动', () => {
  assert.equal(launcherDragged(0, 0), false)
  assert.equal(launcherDragged(4, 0), false)
  assert.equal(launcherDragged(-4, 0), false)
  assert.equal(launcherDragged(0, 4.1), true)
  // Diagonal travel counts by distance, not by the larger axis.
  assert.equal(launcherDragged(3, 3), true)
  assert.equal(launcherDragged(2.8, 2.8), false)
})

test('笔记笔：停在右下角，窗口变大仍是右下角', () => {
  const spot = launcherSpot(
    { x: viewport.width - pen.width - 42, y: viewport.height - pen.height - 18 },
    pen,
    viewport
  )
  assert.deepEqual(spot, { h: 'right', v: 'bottom', dx: 42, dy: 18 })

  const grown = { width: 1800, height: 1100 }
  assert.deepEqual(placeLauncher(spot, pen, grown), {
    x: grown.width - pen.width - 42,
    y: grown.height - pen.height - 18
  })

  // A window too small to keep the distance clamps the pen, but the remembered
  // spot is untouched: growing back puts it at the same edge distance.
  const tiny = { width: 60, height: 60 }
  assert.deepEqual(placeLauncher(spot, pen, tiny), { x: LAUNCHER_MARGIN, y: 10 })
  assert.deepEqual(placeLauncher(spot, pen, viewport), {
    x: viewport.width - pen.width - 42,
    y: viewport.height - pen.height - 18
  })
})

test('笔记笔：拖到左上角，远离窗口按钮', () => {
  const controls = { x: 0, y: 0, width: 80, height: 40 }
  // Room to the right of the controls: the pen steps over them.
  assert.deepEqual(clampLauncher({ x: 4, y: 4 }, pen, viewport, controls), {
    x: 88,
    y: LAUNCHER_MARGIN
  })
  // Too narrow to pass: it goes below instead.
  assert.deepEqual(clampLauncher({ x: 4, y: 4 }, pen, { width: 100, height: 300 }, controls), {
    x: LAUNCHER_MARGIN,
    y: 48
  })
  // Anywhere clear of the controls is left alone.
  assert.deepEqual(clampLauncher({ x: 120, y: 4 }, pen, viewport, controls), {
    x: 120,
    y: LAUNCHER_MARGIN
  })
})

test('笔记笔：坏掉的或缺失的位置回到默认处', () => {
  assert.deepEqual(sanitizeLauncherSpot({ h: 'left', v: 'top', dx: 8, dy: 9 }), {
    h: 'left',
    v: 'top',
    dx: 8,
    dy: 9
  })
  assert.equal(sanitizeLauncherSpot(null), null)
  assert.equal(sanitizeLauncherSpot('x'), null)
  assert.equal(sanitizeLauncherSpot({ h: 'middle', v: 'top', dx: 1, dy: 2 }), null)
  assert.equal(sanitizeLauncherSpot({ h: 'left', v: 'up', dx: 1, dy: 2 }), null)
  assert.equal(sanitizeLauncherSpot({ h: 'left', v: 'top', dx: -1, dy: 2 }), null)
  assert.equal(
    sanitizeLauncherSpot({ h: 'left', v: 'top', dx: Number.POSITIVE_INFINITY, dy: 2 }),
    null
  )

  assert.equal(parseLauncherSpot(null), null)
  assert.equal(parseLauncherSpot(''), null)
  assert.equal(parseLauncherSpot('{'), null)
  assert.equal(parseLauncherSpot('{}'), null)
  assert.deepEqual(parseLauncherSpot('{"h":"right","v":"bottom","dx":42,"dy":18}'), {
    h: 'right',
    v: 'bottom',
    dx: 42,
    dy: 18
  })
})
