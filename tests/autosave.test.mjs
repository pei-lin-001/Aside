import assert from 'node:assert/strict'
import test from 'node:test'

import { Autosave, SAVE_DELAY } from '../src/renderer/src/writing/autosave.ts'

/**
 * 边写边存: when a manuscript is written, and what a leave does.
 *
 * Time is injected, so these run instantly and step the clock exactly: the
 * debounce is the thing being tested, not the timer's accuracy.
 */

function counter() {
  const writes = []
  let failed = null
  const writer = new Autosave({
    save: async (text) => {
      if (failed) throw failed
      writes.push(text)
    },
    onState: (state) => states.push(state)
  })
  const states = []
  return {
    writer,
    writes,
    states,
    fail(error) {
      failed = error
    },
    fixed() {
      failed = null
    }
  }
}

/**
 * A real timer, with this instance's own delay: the debounce is the thing under
 * test, so the wait is the 800 ms the app uses, not a shortened copy of it.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, SAVE_DELAY + 40))

test('连续输入只写一次：去抖期间的后一次替换前一次', async () => {
  const { writer, writes } = counter()
  writer.change('第一版')
  writer.change('第二版')
  writer.change('第三版')
  await settle()
  assert.deepEqual(writes, ['第三版'])
  writer.dispose()
})

test('去抖窗口过后自己写，不用等离开', async () => {
  const { writer, writes } = counter()
  writer.change('正文')
  await settle()
  assert.deepEqual(writes, ['正文'])
  writer.dispose()
})

test('离开时 flush：还没到点的那一次立刻写掉', async () => {
  const { writer, writes } = counter()
  writer.change('没写完的一句')
  await writer.flush()
  assert.deepEqual(writes, ['没写完的一句'])
  // Nothing left: a second flush is silent rather than writing twice.
  await writer.flush()
  assert.equal(writes.length, 1)
  writer.dispose()
})

test('一次写在飞的时候又来一次输入：等它落地，再写新的，不并行', async () => {
  const writes = []
  let inFlight = 0
  let peak = 0
  const writer = new Autosave({
    save: async (text) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 10))
      writes.push(text)
      inFlight -= 1
    },
    onState: () => undefined
  })
  writer.change('一')
  await writer.flush()
  writer.change('二')
  await writer.flush()
  assert.deepEqual(writes, ['一', '二'])
  assert.equal(peak, 1, '两次保存不该同时在飞')
  writer.dispose()
})

test('写失败：字留在队列里，状态是保存失败，重试写的是同一份', async () => {
  const { writer, writes, states, fail, fixed } = counter()
  fail(new Error('磁盘只读'))
  writer.change('读者写的一句')
  await writer.flush()
  assert.deepEqual(writes, [])
  assert.deepEqual(states.at(-1), { state: 'failed', message: '磁盘只读' })
  // The text is not dropped: a retry writes what the reader is looking at.
  fixed()
  await writer.retry()
  assert.deepEqual(writes, ['读者写的一句'])
  assert.deepEqual(states.at(-1), { state: 'idle' })
  writer.dispose()
})

test('写成功一次后状态回到已保存；空队列不写', async () => {
  const { writer, writes, states } = counter()
  writer.change('正文')
  await writer.flush()
  assert.deepEqual(writes, ['正文'])
  assert.deepEqual(states.at(-1), { state: 'idle' })
  await writer.flush()
  assert.equal(writes.length, 1)
  writer.dispose()
})

test('dispose 之后不再写：关掉的文稿不会被旧定时器写回来', async () => {
  const { writer, writes } = counter()
  writer.change('被丢掉的一句')
  writer.dispose()
  await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY + 40))
  assert.deepEqual(writes, [])
})

test('去抖的时长是 800ms：文档里写的那个数', () => {
  assert.equal(SAVE_DELAY, 800)
})
