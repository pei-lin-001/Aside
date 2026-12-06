/**
 * 审计 doc#2：一次写入失败撞上「离开文稿」，队列里的字不能消失。
 *
 * 规则（Word 式）：没有成功写盘的内容不会因为离开文稿页、切换文稿或关窗而
 * 丢掉。失败的那份文本留在模块级的登记表里（按文稿 id），`flushAutosave()`
 * 够得到它；重新打开那篇文稿时，界面以登记的文本为准并继续重试。
 *
 * 这些测试只用 writer 层：没有窗口，时间与保存都是注入的。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  Autosave,
  bindAutosave,
  flushAutosave,
  retainedDraft
} from '../../src/renderer/src/writing/autosave.ts'

const KEY = 'manuscript:proj:开题报告'
const OTHER = 'manuscript:proj:另一篇'

/** One manuscript's writer, with a save that can be made to fail. */
function writerFor(key = KEY) {
  const writes = []
  const states = []
  const box = { failing: true }
  const writer = new Autosave({
    key,
    save: async (payload) => {
      if (box.failing) throw new Error('磁盘只读')
      writes.push(payload)
    },
    onState: (state) => states.push(state)
  })
  return { writer, writes, states, box }
}

/** What ManuscriptView's cleanup does on a leave: flush, unbind, dispose. */
function leave(writer, release) {
  const inFlight = writer.flush()
  release()
  writer.dispose()
  return inFlight
}

test('前置：写入失败时 queue 里的字没有任何地方落地', async () => {
  const { writer, writes, box } = writerFor()
  const release = bindAutosave(writer)
  writer.change('读者写的一句')
  assert.equal(writer.dirty, true, '前置：还有没写的内容')
  await leave(writer, release)
  assert.deepEqual(writes, [], '前置：一次也没写成功')
  box.failing = false
})

test('写失败后离开文稿：文本留在登记表里，flushAutosave 重写成功', async () => {
  const { writer, writes, box } = writerFor()
  const release = bindAutosave(writer)
  writer.change('读者写的一句')
  await leave(writer, release)
  // The leave is over: nothing is bound, and the writer is disposed.
  assert.deepEqual(writes, [])
  const held = retainedDraft(KEY)
  assert.ok(held, '失败的那份文本留在了登记表里')
  assert.equal(held.payload, '读者写的一句')
  assert.equal(held.message, '磁盘只读')
  // The disk comes back.
  box.failing = false
  await flushAutosave()
  assert.deepEqual(writes, ['读者写的一句'], 'flushAutosave 够得到离开时那份文本')
  assert.equal(retainedDraft(KEY), null, '写成功之后登记表清空')
})

test('登记表按文稿分开：一篇的残留不会被另一篇读走', async () => {
  const first = writerFor(KEY)
  const release = bindAutosave(first.writer)
  first.writer.change('第一篇的一句')
  await leave(first.writer, release)
  assert.ok(retainedDraft(KEY))
  assert.equal(retainedDraft(OTHER), null)
  first.box.failing = false
  await flushAutosave()
})

test('重试还失败时保留，且登记的是最新那份文本', async () => {
  const { writer, writes, box } = writerFor()
  const release = bindAutosave(writer)
  writer.change('第一句')
  await leave(writer, release)
  assert.equal(retainedDraft(KEY).payload, '第一句', '前置：第一次失败留在登记表里')
  // 读者切回来、又打了字、再离开，还是失败。
  const again = writerFor()
  const release2 = bindAutosave(again.writer)
  again.writer.change('第一句第二句')
  await leave(again.writer, release2)
  await flushAutosave()
  assert.deepEqual(writes, [])
  assert.equal(retainedDraft(KEY).payload, '第一句第二句', '登记的是最新文本，不是第一份')
  box.failing = false
  again.box.failing = false
  await flushAutosave()
  assert.deepEqual(again.writes, ['第一句第二句'])
  assert.equal(retainedDraft(KEY), null)
})

test('成功路径不变：写成功就没有残留，flushAutosave 不会多写一次', async () => {
  const { writer, writes, box } = writerFor()
  box.failing = false
  const release = bindAutosave(writer)
  writer.change('正常保存的一句')
  await leave(writer, release)
  assert.deepEqual(writes, ['正常保存的一句'])
  assert.equal(retainedDraft(KEY), null)
  await flushAutosave()
  assert.deepEqual(writes, ['正常保存的一句'], '没有残留时 flushAutosave 什么也不做')
})

test('没有文稿 id 的 writer 不登记（单测与其它用法不受影响）', async () => {
  const writes = []
  const writer = new Autosave({
    save: async (payload) => {
      void payload
      throw new Error('磁盘只读')
    },
    onState: () => undefined
  })
  writer.change('无键的一句')
  await writer.flush()
  assert.deepEqual(writes, [])
  await writer.dispose()
})
