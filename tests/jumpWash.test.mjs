import assert from 'node:assert/strict'
import test from 'node:test'

import { jumpTiming } from '../src/renderer/src/jumpWash.ts'

test('跳转高亮：全强度 1.2 秒，淡出 0.8 秒', () => {
  const timing = jumpTiming(false)
  assert.equal(timing.hold, 1200)
  assert.equal(timing.fade, 800)
  assert.equal(timing.total, timing.hold + timing.fade)
})

test('跳转高亮：减少动态效果时不淡出，2 秒后移除', () => {
  const timing = jumpTiming(true)
  assert.equal(timing.fade, 0)
  assert.equal(timing.total, 2000)
})
