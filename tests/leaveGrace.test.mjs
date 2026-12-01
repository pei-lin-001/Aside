import assert from 'node:assert/strict'
import test from 'node:test'

import { createLeaveAsker } from '../src/main/leaveGrace.ts'

/**
 * The leaving grace. Every case here is a way the app can fail to quit, and the
 * timer is the only thing that keeps the last one from being permanent. Real
 * timers with a 30 ms grace: the code that matters is the ordering, not the
 * clock.
 */

const GRACE = 30

/** Waits a little longer than the grace, so the timer has certainly fired. */
const past = () => new Promise((resolve) => setTimeout(resolve, GRACE * 4))

test('渲染进程回应：回调立刻跑，计时器被取消', async () => {
  let sent = 0
  const asker = createLeaveAsker({ grace: GRACE, send: () => sent++ })
  const ran = []
  asker.ask(() => ran.push('a'))
  assert.equal(sent, 1)
  assert.deepEqual(ran, [], 'does not run before the answer')
  asker.answer()
  assert.deepEqual(ran, ['a'])
  await past()
  assert.deepEqual(ran, ['a'], 'the cancelled timer does not run it twice')
})

test('渲染进程不回应：到点照样放行', async () => {
  const asker = createLeaveAsker({ grace: GRACE, send: () => {} })
  const ran = []
  asker.ask(() => ran.push('quit'))
  assert.deepEqual(ran, [], 'still waiting right after the ask')
  await past()
  assert.deepEqual(ran, ['quit'])
})

test('关窗和退出同时问：只发一次，两边都放行', async () => {
  let sent = 0
  const asker = createLeaveAsker({ grace: GRACE, send: () => sent++ })
  const ran = []
  asker.ask(() => ran.push('close'))
  asker.ask(() => ran.push('quit'))
  assert.equal(sent, 1, 'the renderer flushes once')
  asker.answer()
  assert.deepEqual(ran, ['close', 'quit'])
})

test('回应之后再来一次：新的一轮，不是旧的', () => {
  let sent = 0
  const asker = createLeaveAsker({ grace: GRACE, send: () => sent++ })
  const ran = []
  asker.ask(() => ran.push('first'))
  asker.answer()
  asker.ask(() => ran.push('second'))
  assert.equal(sent, 2)
  assert.deepEqual(ran, ['first'])
  asker.answer()
  assert.deepEqual(ran, ['first', 'second'])
})

test('定时器已经放行、回应才到：不重复跑，也不卡住下一轮', async () => {
  const asker = createLeaveAsker({ grace: GRACE, send: () => {} })
  const ran = []
  asker.ask(() => ran.push('timeout'))
  await past()
  asker.answer()
  assert.deepEqual(ran, ['timeout'])
  // A late answer must not be mistaken for the next round's: nothing is armed,
  // so the following ask starts a new cycle that its own answer releases.
  asker.ask(() => ran.push('next'))
  assert.deepEqual(ran, ['timeout'], 'a new ask waits again')
  asker.answer()
  assert.deepEqual(ran, ['timeout', 'next'])
})

test('没有页面可以问：立刻放行，不留计时器', () => {
  const asker = createLeaveAsker({
    grace: GRACE,
    send: () => {
      throw new Error('no webContents')
    }
  })
  const ran = []
  asker.ask(() => ran.push('gone'))
  assert.deepEqual(ran, ['gone'])
})
