import assert from 'node:assert/strict'
import test from 'node:test'

import { placeNameTip } from '../src/renderer/src/nameTip.ts'

const anchor = (left, top, width = 26, height = 26) => ({ left, top, width, height })

test('hover name opens above a control when the whole tip clears the drag strip', () => {
  const place = placeNameTip({
    anchor: anchor(500, 200),
    tipWidth: 120,
    tipHeight: 24,
    viewportWidth: 1280,
    viewportHeight: 860,
    dragRegionHeight: 40
  })

  assert.deepEqual(place, { x: 453, y: 169, below: false })
})

test('hover name uses the drag-strip height plus its own height, not a fixed 42', () => {
  const input = {
    anchor: anchor(500, 71),
    tipWidth: 100,
    tipHeight: 24,
    viewportWidth: 1280,
    viewportHeight: 860,
    dragRegionHeight: 40
  }
  // 71 - 7 - 24 = 40: the tip's top edge lands exactly on the strip's edge.
  assert.equal(placeNameTip(input).below, false)
  // One pixel higher and it would enter the strip.
  assert.equal(placeNameTip({ ...input, anchor: anchor(500, 70) }).below, true)
  assert.equal(placeNameTip({ ...input, anchor: anchor(500, 70) }).y, 103)
})

test('hover name opens below the unfolded-rail button instead of over the traffic lights', () => {
  const place = placeNameTip({
    anchor: anchor(45, 44),
    tipWidth: 140,
    tipHeight: 24,
    viewportWidth: 900,
    viewportHeight: 860,
    dragRegionHeight: 40,
    trafficLights: { x: 0, y: 0, w: 80, h: 40 }
  })

  assert.equal(place.below, true)
  assert.equal(place.y, 77)
  assert.equal(place.x, 12)
})

test('hover name stays inside the right edge of the window', () => {
  const place = placeNameTip({
    anchor: anchor(1250, 200),
    tipWidth: 140,
    tipHeight: 24,
    viewportWidth: 1280,
    viewportHeight: 860,
    dragRegionHeight: 40
  })

  assert.equal(place.x, 1128)
  assert.equal(place.x + 140, 1268)
})

test('hover name moves right of the traffic lights when it would cover them', () => {
  const place = placeNameTip({
    anchor: anchor(20, 0),
    tipWidth: 60,
    tipHeight: 20,
    viewportWidth: 300,
    viewportHeight: 600,
    dragRegionHeight: 0,
    trafficLights: { x: 0, y: 0, w: 80, h: 40 }
  })

  assert.equal(place.below, true)
  assert.equal(place.x, 87)
  assert.equal(place.y, 33)
})

test('hover name drops below the traffic lights when there is no room to the right', () => {
  const place = placeNameTip({
    anchor: anchor(20, 0),
    tipWidth: 260,
    tipHeight: 20,
    viewportWidth: 300,
    viewportHeight: 600,
    dragRegionHeight: 0,
    trafficLights: { x: 0, y: 0, w: 80, h: 40 }
  })

  assert.equal(place.below, true)
  assert.equal(place.y, 47)
})

test('hover name opens below a control against the top of a non-macOS window', () => {
  const place = placeNameTip({
    anchor: anchor(20, 10),
    tipWidth: 80,
    tipHeight: 24,
    viewportWidth: 900,
    viewportHeight: 600,
    dragRegionHeight: 0
  })

  assert.equal(place.below, true)
  assert.equal(place.y, 43)
})

test('hover name on a top band opens below, even with room above', () => {
  const place = placeNameTip({
    anchor: anchor(500, 200),
    tipWidth: 120,
    tipHeight: 24,
    viewportWidth: 1280,
    viewportHeight: 860,
    dragRegionHeight: 40,
    preferBelow: true
  })

  assert.equal(place.below, true)
  assert.equal(place.y, 233)
  assert.equal(place.x, 453)
})

test('hover name preferring below goes back above when the bottom has no room', () => {
  const place = placeNameTip({
    anchor: anchor(500, 800),
    tipWidth: 120,
    tipHeight: 24,
    viewportWidth: 1280,
    viewportHeight: 860,
    dragRegionHeight: 40,
    preferBelow: true
  })

  // 800 + 26 + 7 = 833; 833 + 24 = 857 > 860 - 12, so it opens above.
  assert.equal(place.below, false)
  assert.equal(place.y, 769)
})

test('hover name without preferBelow keeps opening above', () => {
  const input = {
    anchor: anchor(500, 200),
    tipWidth: 120,
    tipHeight: 24,
    viewportWidth: 1280,
    viewportHeight: 860,
    dragRegionHeight: 40
  }

  assert.deepEqual(placeNameTip(input), placeNameTip({ ...input, preferBelow: false }))
  assert.deepEqual(placeNameTip(input), { x: 453, y: 169, below: false })
})
