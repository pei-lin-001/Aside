import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BAR_GAP,
  BAR_HEIGHT,
  BAR_WIDTH,
  PANEL_GAP,
  PALETTE_HEIGHT,
  barPosition
} from '../src/renderer/src/formatPlacement.ts'

/** The note sheet's own title bar, which neither panel may be laid on. */
const HEAD = 50

/** A sheet like the note panel's: 500 wide, 700 tall. */
const sheet = { clientWidth: 500, clientHeight: 700 }

const place = (over = {}) => ({
  x: 300,
  top: 200,
  bottom: 218,
  from: 200,
  to: 220,
  ...over
})

const row = { row: BAR_HEIGHT, palette: 0, gap: PANEL_GAP }
const open = { row: BAR_HEIGHT, palette: PALETTE_HEIGHT, gap: PANEL_GAP }

test('格式浮层先放选区上方，下方的正文保持不被遮住', () => {
  const at = barPosition(place(), sheet, row)
  assert.equal(at.top, 200 - BAR_GAP - BAR_HEIGHT)
  assert.ok(at.top + BAR_HEIGHT <= 200, '不压住选区')
  assert.equal(at.palette, 'above')
})

test('上方放不下时整组落到选区下方', () => {
  // A selection on the first line, right under the title bar.
  const at = barPosition(place({ top: 56, from: 56, bottom: 74, to: 74 }), sheet, row, HEAD)
  assert.equal(at.top, 74 + BAR_GAP)
  assert.equal(at.palette, 'below')
})

test('色板与浮层同在选区上方，色板在浮层上面', () => {
  const at = barPosition(place(), sheet, open, HEAD)
  assert.equal(at.palette, 'above')
  // The colours take the space above the row; their own top still clears the
  // head and they never come between the row and the words.
  assert.ok(at.top + BAR_HEIGHT <= 200, '浮层不压住选区')
  assert.ok(at.top - PANEL_GAP - PALETTE_HEIGHT >= HEAD, '色板不压住标题栏')
})

test('上方容不下浮层和色板时，整组改到下方', () => {
  // Room above for the row alone, but not for the colours too.
  const at = barPosition(place({ top: 96, from: 96, bottom: 114, to: 114 }), sheet, open, HEAD)
  assert.equal(at.palette, 'below')
  assert.equal(at.top, 114 + BAR_GAP)
  assert.ok(at.top >= 114, '不压住选区')
})

test('色板不开时只按浮层本身决定上下', () => {
  const closed = barPosition(place({ top: 96, from: 96, bottom: 114, to: 114 }), sheet, row, HEAD)
  assert.equal(closed.palette, 'above')
  assert.ok(closed.top + BAR_HEIGHT <= 96)
})

test('浮层不会压住笔记自己的标题栏', () => {
  const under = place({ top: 60, from: 60, bottom: 78, to: 78 })
  const at = barPosition(under, sheet, row, HEAD)
  assert.ok(at.top >= HEAD, '不压住标题栏的按钮')
  assert.ok(at.top >= 78, '不压住选区')
})

test('面板比浮层还矮时，浮层仍然画在面板里', () => {
  const at = barPosition(
    place({ top: 2, from: 2, bottom: 40, to: 40 }),
    { clientWidth: 500, clientHeight: 40 },
    row,
    0
  )
  assert.ok(at.top >= 0)
  assert.ok(at.top <= 40)
})

test('浮层横向停在选区的字尾一侧，但不越出面板', () => {
  assert.equal(barPosition(place(), sheet, row).left, 300 - BAR_WIDTH)
  assert.equal(barPosition(place({ x: 20 }), sheet, row).left, 8)
  const right = barPosition(place({ x: 1000 }), sheet, row).left
  assert.equal(right + BAR_WIDTH, 500 - 8)
})

test('没有面板尺寸时不会算出 NaN', () => {
  const at = barPosition(place(), null, row)
  assert.ok(Number.isFinite(at.left))
  assert.ok(Number.isFinite(at.top))
})
