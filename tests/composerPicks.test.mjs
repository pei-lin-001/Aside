import assert from 'node:assert/strict'
import test from 'node:test'

import { choosePicks } from '../src/renderer/src/composerPicks.ts'

/**
 * 底栏三个选择的退化顺序：放不下时先收权限，再收思考强度，预设名最后才让位。
 * 宽度是在页面里量出来的（见 Composer），这里只决定用哪一种。
 */

const wide = { full: 300, permission: 250, icons: 210 }

test('放得下：三个都带名字', () => {
  assert.equal(choosePicks({ available: 320, ...wide }), 'full')
  // Exactly on the edge still counts as fitting.
  assert.equal(choosePicks({ available: 300, ...wide }), 'full')
})

test('放不下：先收权限，再收思考强度', () => {
  assert.equal(choosePicks({ available: 280, ...wide }), 'permission')
  assert.equal(choosePicks({ available: 240, ...wide }), 'icons')
  // Neither fits: the preset's name is the last thing to give.
  assert.equal(choosePicks({ available: 180, ...wide }), 'preset')
})

test('升级要留出余量：刚好放得下时不来回换', () => {
  // At 300 the full row fits exactly; sitting in `permission` it stays there
  // until there are 8px to spare.
  assert.equal(choosePicks({ available: 300, ...wide, current: 'permission' }), 'permission')
  assert.equal(choosePicks({ available: 308, ...wide, current: 'permission' }), 'full')
  assert.equal(choosePicks({ available: 250, ...wide, current: 'icons' }), 'icons')
  assert.equal(choosePicks({ available: 258, ...wide, current: 'icons' }), 'permission')
})

test('已经收起来且仍然放不下：不升级，也不掉到最后一步', () => {
  // `preset` is only reached when even the two icons do not fit.
  assert.equal(choosePicks({ available: 214, ...wide, current: 'icons' }), 'icons')
  assert.equal(choosePicks({ available: 209, ...wide, current: 'icons' }), 'preset')
})
