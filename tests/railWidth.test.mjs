import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RAIL_COLLAPSE_X,
  RAIL_DEFAULT,
  RAIL_MAX,
  RAIL_MIN,
  clampRailWidth,
  collapsesRail,
  manuscriptPage,
  maxRailWidth,
  readRailWidth
} from '../src/renderer/src/railWidth.ts'

const storage = (value) => ({
  getItem: (key) => (key === 'railWidth' ? value : null)
})

test('默认 220；存储坏掉或没有时也是 220', () => {
  assert.equal(readRailWidth(storage(null)), RAIL_DEFAULT)
  assert.equal(readRailWidth(storage('')), RAIL_DEFAULT)
  assert.equal(readRailWidth(storage('宽一点')), RAIL_DEFAULT)
  assert.equal(readRailWidth(null), RAIL_DEFAULT)
  assert.equal(readRailWidth({ getItem: () => { throw new Error('no') } }), RAIL_DEFAULT)
  assert.equal(readRailWidth(storage('300')), 300)
})

test('clamp：200–400，且给页面留 520', () => {
  assert.equal(clampRailWidth(300, 1440), 300)
  assert.equal(clampRailWidth(50, 1440), RAIL_MIN)
  assert.equal(clampRailWidth(999, 1440), RAIL_MAX)
  assert.equal(clampRailWidth(300.4, 1440), 300)
  // Window 900: the rail may only take 380 before the page drops below 520.
  assert.equal(maxRailWidth(900), 380)
  assert.equal(clampRailWidth(400, 900), 380)
  // A small window may not push the rail under its own minimum.
  assert.equal(maxRailWidth(500), RAIL_MIN)
  assert.equal(clampRailWidth(999, 500), RAIL_MIN)
})

test('右栏打开时，最大值先扣掉右栏的宽度', () => {
  assert.equal(maxRailWidth(1440, 330), RAIL_MAX)
  assert.equal(maxRailWidth(1100, 330), 250)
  assert.equal(clampRailWidth(400, 1100, 330), 250)
  assert.equal(maxRailWidth(700, 330), RAIL_MIN)
})

test('松手在 140 左边才折叠；140 本身不折叠', () => {
  assert.equal(RAIL_COLLAPSE_X, 140)
  assert.equal(collapsesRail(139), true)
  assert.equal(collapsesRail(140), false)
  assert.equal(collapsesRail(200), false)
})

test('适宽下限决定中栏要多宽：845 的纸桌在 75% 下加内边距', () => {
  assert.equal(manuscriptPage(845, 113), 747)
  assert.equal(manuscriptPage(845, 0), 634)
})
