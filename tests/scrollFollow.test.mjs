import assert from 'node:assert/strict'
import test from 'node:test'

import { followAfterScroll } from '../src/renderer/src/scrollFollow.ts'

const state = (stick, top) => ({ stick, top })

test('跟随中向下移动不停止跟随：离屏消息落位会把末尾推远', () => {
  // content-visibility replaces an estimate with a taller real height below the
  // viewport: scrollTop moves down while the tail is no longer "near". This is
  // exactly the scroll event that used to stop following halfway through an open.
  assert.deepEqual(followAfterScroll(state(true, 100), 900, false), state(true, 900))
  // A small move down while still near the tail is equally the layout's.
  assert.deepEqual(followAfterScroll(state(true, 100), 120, true), state(true, 120))
})

test('跟随中向上就是读者在往回读，离开尾部就停止', () => {
  assert.deepEqual(followAfterScroll(state(true, 500), 300, false), state(false, 300))
  // Still within the 96px slack: the reader has not really left.
  assert.deepEqual(followAfterScroll(state(true, 500), 460, true), state(true, 460))
})

test('不跟随时向下回到尾部恢复跟随，没到尾部就继续不动', () => {
  assert.deepEqual(followAfterScroll(state(false, 300), 420, true), state(true, 420))
  assert.deepEqual(followAfterScroll(state(false, 300), 420, false), state(false, 420))
})

test('滚轮没动、只有一次相同的 scroll 事件，不改变状态', () => {
  assert.deepEqual(followAfterScroll(state(true, 300), 300, false), state(true, 300))
  assert.deepEqual(followAfterScroll(state(false, 300), 300, false), state(false, 300))
})
