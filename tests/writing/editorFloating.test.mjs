/**
 * Where a floating panel lands.
 *
 * The arithmetic is the part that goes wrong quietly: a menu that flips at the
 * wrong moment still works, it just covers the line it belongs to. These tests
 * pin the four decisions — below or above, how tall, how far left, and what
 * happens at the edges of the pane — without a browser.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { attachPanel, computePlacement, paneBounds, pointRect } from '../../src/renderer/src/writing/editor/floating.ts'

/** A pane 900 wide, from y=38 (under the bar) to y=800. */
const BOUNDS = { top: 38, bottom: 800, left: 0, right: 900 }

const rect = (top, height = 20, left = 100, width = 200) => ({
  top,
  bottom: top + height,
  left,
  right: left + width,
  width,
  height
})

const size = (width, height) => ({ width, height })

// ---------------------------------------------------------------------------

test('a panel that fits goes below its anchor, lined up with its left edge', () => {
  const placement = computePlacement(rect(100), size(200, 120), { bounds: BOUNDS })
  assert.equal(placement.side, 'below')
  assert.equal(placement.top, 126, 'anchor bottom plus the gap')
  assert.equal(placement.left, 100)
  // The whole panel fits, so the cap is the room it has, not its own height.
  assert.equal(placement.maxHeight, 800 - 8 - 126)
})

test('a panel that does not fit below flips above', () => {
  const placement = computePlacement(rect(700), size(240, 150), { bounds: BOUNDS })
  assert.equal(placement.side, 'above')
  // Above means the panel's *bottom* sits the gap above the anchor's top.
  assert.equal(placement.top, 700 - 6 - 150)
  assert.equal(placement.side, 'above')
})

test('when neither side fits, it goes where there is more room and scrolls', () => {
  const placement = computePlacement(rect(90), size(240, 700), { bounds: BOUNDS })
  assert.equal(placement.side, 'below', 'more room below')
  assert.equal(placement.maxHeight, BOUNDS.bottom - 8 - (90 + 20 + 6))
  assert.ok(placement.maxHeight < 700, 'too tall for the room, so it is capped')
})

test('when there is more room above, that is the side it takes', () => {
  const placement = computePlacement(rect(600), size(240, 700), { bounds: BOUNDS })
  assert.equal(placement.side, 'above')
  assert.equal(placement.maxHeight, 600 - 6 - (BOUNDS.top + 8))
})

test('the preferred side wins while it fits, even if the other is roomier', () => {
  const below = computePlacement(rect(120), size(200, 100), { bounds: BOUNDS, prefer: 'below' })
  assert.equal(below.side, 'below')
  // 120 is close to the top of the pane: above it there are only 76px, so the
  // preferred side is the one that does not fit and it flips.
  const tight = computePlacement(rect(120), size(200, 100), { bounds: BOUNDS, prefer: 'above' })
  assert.equal(tight.side, 'below')

  // With room on both sides, the preference decides.
  const above = computePlacement(rect(300), size(200, 100), { bounds: BOUNDS, prefer: 'above' })
  assert.equal(above.side, 'above')
  assert.equal(above.top, 300 - 6 - 100)
})

test('a panel never covers the line being edited: the other side wins', () => {
  // The anchor is at 300–320; the caret's line sits just below at 326–344.
  // Below would cover it, above has room, so the panel flips up.
  const placement = computePlacement(rect(300), size(200, 120), {
    bounds: BOUNDS,
    avoid: rect(326, 18)
  })
  assert.equal(placement.side, 'above')
  assert.equal(placement.top, 300 - 6 - 120)
})

test('with the caret line above the anchor, below is still preferred', () => {
  const placement = computePlacement(rect(300), size(200, 120), {
    bounds: BOUNDS,
    avoid: rect(250, 18)
  })
  assert.equal(placement.side, 'below')
  assert.equal(placement.top, 326)
})

test('when neither side fits, the side that leaves the line readable wins', () => {
  // Taller than either side's room; only below would cover the caret's line.
  const placement = computePlacement(rect(300), size(200, 700), {
    bounds: BOUNDS,
    avoid: rect(326, 18)
  })
  assert.equal(placement.side, 'above')
  assert.ok(placement.maxHeight < 700, 'it scrolls on the side it chose')
})

test('the maximum height is respected even when the pane has room', () => {
  const placement = computePlacement(rect(100), size(240, 900), { bounds: BOUNDS, maxHeight: 400 })
  assert.equal(placement.maxHeight, 400)
  // Capped to 400, it fits below, so it stays there instead of flipping — a
  // scrolling list belongs under its button, not over the text above it.
  assert.equal(placement.side, 'below')
})

test('beside the anchor: to its right, vertically centred on it, never on the text', () => {
  const placement = computePlacement(rect(300, 24, 200, 300), size(60, 28), { bounds: BOUNDS, prefer: 'right' })
  assert.equal(placement.side, 'right')
  assert.equal(placement.left, 506, 'one gap past the anchor’s right edge')
  assert.equal(placement.top, 300, 'level with the line it belongs to')
  assert.equal(placement.maxHeight, 800 - 8 - 300)
})

test('beside the anchor is clamped when the margin runs out', () => {
  // Against the right edge of the pane: it slides back to stay inside.
  const right = computePlacement(rect(300, 24, 600, 290), size(120, 28), { bounds: BOUNDS, prefer: 'right' })
  assert.equal(right.left, 900 - 8 - 120)

  // Near the bottom: pulled up so it is not half off the pane.
  const low = computePlacement(rect(790, 10, 200, 300), size(60, 28), { bounds: BOUNDS, prefer: 'right' })
  assert.equal(low.top, 800 - 8 - 28)
})

test('a horizontal position is clamped into the pane at both edges', () => {
  // Too far left: the leftmost it may be is one margin in from the pane edge.
  assert.equal(computePlacement(rect(100, 20, -120), size(300, 100), { bounds: BOUNDS }).left, 8)
  // Too far right: it is pulled back so its right edge is one margin inside.
  assert.equal(computePlacement(rect(100, 20, 800), size(300, 100), { bounds: BOUNDS }).left, 900 - 8 - 300)
})

test('aligning to the end uses the anchor\u2019s right edge', () => {
  const placement = computePlacement(rect(100, 20, 300, 160), size(200, 100), { bounds: BOUNDS, align: 'end' })
  assert.equal(placement.left, 460 - 200, 'right edges line up')

  // …and is still clamped when that would push it off the left side.
  const narrow = computePlacement(rect(100, 20, 20, 40), size(600, 100), { bounds: BOUNDS, align: 'end' })
  assert.equal(narrow.left, 8)
})

test('a panel wider than the pane starts at the pane\u2019s left margin', () => {
  const placement = computePlacement(rect(100), size(1200, 100), { bounds: BOUNDS })
  assert.equal(placement.left, 8)
})

test('a zero-height anchor (a caret) is handled like any other', () => {
  const placement = computePlacement(pointRect(300, 400), size(200, 100), { bounds: BOUNDS })
  assert.equal(placement.side, 'below')
  assert.equal(placement.top, 406)
  assert.equal(placement.left, 300)
})

test('a pane with no room left still returns a box inside its bounds', () => {
  const tiny = { top: 300, bottom: 320, left: 10, right: 60 }
  const placement = computePlacement(rect(305), size(200, 200), { bounds: tiny })
  assert.equal(placement.maxHeight, 0, 'no room is reported as none')
  assert.ok(placement.top >= tiny.top - 1)
  assert.ok(placement.left >= tiny.left)
})

test('paneBounds keeps the panel below the bar and inside the window', () => {
  globalThis.window = { innerWidth: 1200, innerHeight: 800 }
  const scroller = {
    getBoundingClientRect: () => ({ top: 38, bottom: 780, left: 100, right: 1000, width: 900, height: 742 })
  }
  const bounds = paneBounds(scroller, 38)
  assert.equal(bounds.top, 46, 'the bar’s bottom plus the margin')
  assert.equal(bounds.bottom, 772)
  assert.equal(bounds.left, 108)
  assert.equal(bounds.right, 992)
})

test('paneBounds uses the visible part when the pane runs past the window', () => {
  globalThis.window = { innerWidth: 1200, innerHeight: 500 }
  const scroller = {
    getBoundingClientRect: () => ({ top: -200, bottom: 900, left: 0, right: 1200, width: 1200, height: 1100 })
  }
  const bounds = paneBounds(scroller, 38)
  // Neither the part scrolled past the top nor the part below the window.
  assert.equal(bounds.top, 46)
  assert.equal(bounds.bottom, 492)
})

test('attachPanel places, follows scroll and stops following when hidden', () => {
  const listeners = new Set()
  const removals = []
  globalThis.window = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener: (type) => listeners.add(type),
    removeEventListener: (type) => {
      removals.push(type)
      listeners.delete(type)
    }
  }
  globalThis.requestAnimationFrame = (callback) => {
    callback(0)
    return 1
  }
  globalThis.cancelAnimationFrame = () => {}

  const panel = {
    hidden: false,
    dataset: {},
    style: {},
    offsetWidth: 200,
    offsetHeight: 120
  }
  let anchorTop = 100
  const attached = attachPanel(panel, () => rect(anchorTop), { bounds: BOUNDS })

  attached.show()
  assert.equal(panel.hidden, false)
  assert.equal(Number(panel.style.top.replace('px', '')), 126)
  assert.deepEqual([...listeners].sort(), ['resize', 'scroll'])

  // The page scrolls: the anchor moves, and so does the panel — that is what
  // makes it read as attached to the node rather than to the window.
  anchorTop = 200
  attached.reposition()
  assert.equal(Number(panel.style.top.replace('px', '')), 226)

  attached.hide()
  assert.equal(panel.hidden, true)
  assert.deepEqual(removals.sort(), ['resize', 'scroll'], 'the listeners are taken off again')

  // After hiding, a reposition does nothing: a closed panel must not jump.
  anchorTop = 400
  attached.reposition()
  assert.equal(Number(panel.style.top.replace('px', '')), 226)
  attached.destroy()
})

test('an anchor that has gone away hides the panel instead of leaving it stranded', () => {
  globalThis.window = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {}
  }
  globalThis.requestAnimationFrame = (callback) => {
    callback(0)
    return 1
  }
  const panel = { hidden: false, dataset: {}, style: {}, offsetWidth: 100, offsetHeight: 40 }
  const attached = attachPanel(panel, () => null, { bounds: BOUNDS })
  attached.show()
  assert.equal(panel.hidden, true)
  attached.destroy()
})
