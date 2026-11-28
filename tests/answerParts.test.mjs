import assert from 'node:assert/strict'
import test from 'node:test'

import { partitionAnswer } from '../src/renderer/src/answerParts.ts'

const text = (value) => ({ kind: 'text', text: value })
const reasoning = (value) => ({ kind: 'reasoning', text: value })
const call = (id, name, status, args = '') => ({ kind: 'tool', call: { id, name, args, status } })

test('纯文本：过程为空，整段文本是答案', () => {
  const result = partitionAnswer([text('你好')], false)

  assert.deepEqual(result.process, [])
  assert.deepEqual(result.answer, [text('你好')])
  assert.equal(result.answerText, '你好')
  assert.deepEqual(result.summary, { thinking: 0, calls: 0, failed: 0 })
  assert.equal(result.liveStatus, null)
  assert.deepEqual(result.pending, [])
})

test('没有工具时思考单独折叠，答案留在外面', () => {
  const result = partitionAnswer([reasoning('想一想'), text('答案')], false)

  assert.deepEqual(result.process, [reasoning('想一想')])
  assert.deepEqual(result.answer, [text('答案')])
  assert.deepEqual(result.summary, { thinking: 1, calls: 0, failed: 0 })
  assert.equal(result.liveStatus, null)
})

test('流式思考中显示状态，结束后只留摘要', () => {
  const parts = [reasoning('还在想')]

  assert.deepEqual(partitionAnswer(parts, true).liveStatus, { label: '思考中' })
  assert.equal(partitionAnswer(parts, false).liveStatus, null)
})

test('多轮调用与中间叙述按原顺序折进过程，只有收尾文本是答案', () => {
  const parts = [
    reasoning('先想'),
    text('我先看看项目结构。'),
    call('t1', 'read', 'ok', '思路与方法.md'),
    reasoning('再想'),
    text('文件里讲了方法。'),
    call('t2', 'ls', 'ok', 'src'),
    text('正式答案')
  ]
  const result = partitionAnswer(parts, false)

  assert.deepEqual(result.process, parts.slice(0, 6))
  assert.deepEqual(result.answer, [text('正式答案')])
  assert.equal(result.answerText, '正式答案')
  assert.deepEqual(result.summary, { thinking: 2, calls: 2, failed: 0 })
})

test('流式时收尾文本先是答案，后一个调用一到就折进过程', () => {
  const running = partitionAnswer([call('t1', 'read', 'running', '思路与方法.md')], true)
  assert.deepEqual(running.liveStatus, { label: '读取', target: '思路与方法.md' })
  // A finished call is no longer what the turn is doing; the next round is.
  assert.deepEqual(partitionAnswer([call('t1', 'read', 'ok', 'a.md')], true).liveStatus, {
    label: '思考中'
  })

  const before = partitionAnswer([call('t1', 'read', 'running', 'a.md'), text('正在形成')], true)
  assert.deepEqual(before.answer, [text('正在形成')])
  assert.equal(before.answerText, '正在形成')
  assert.deepEqual(before.liveStatus, { label: '回答中' })

  const after = partitionAnswer(
    [call('t1', 'read', 'ok', 'a.md'), text('正在形成'), call('t2', 'ls', 'running', 'src')],
    true
  )
  assert.deepEqual(after.answer, [])
  assert.equal(after.answerText, '')
  assert.deepEqual(after.process, [
    call('t1', 'read', 'ok', 'a.md'),
    text('正在形成'),
    call('t2', 'ls', 'running', 'src')
  ])
  assert.deepEqual(after.summary, { thinking: 0, calls: 2, failed: 0 })
  assert.deepEqual(after.liveStatus, { label: '列目录', target: 'src' })
})

test('失败和拒绝都计入失败，只有存在的组出现在摘要里', () => {
  const result = partitionAnswer(
    [
      call('t1', 'read', 'error', 'a.md'),
      call('t2', 'write', 'denied', 'b.md'),
      call('t3', 'ls', 'ok', 'src'),
      text('答案')
    ],
    false
  )

  assert.deepEqual(result.answer, [text('答案')])
  assert.deepEqual(result.summary, { thinking: 0, calls: 3, failed: 2 })
})

test('等待批准的调用单独列出，过程里仍然保留它的位置', () => {
  const pending = { kind: 'tool', call: { id: 't1', name: 'write', args: 'a.md', status: 'pending' } }
  const result = partitionAnswer([reasoning('改一下'), text('现在写入。'), pending], true)

  assert.deepEqual(result.pending, [pending.call])
  assert.deepEqual(result.process, [reasoning('改一下'), text('现在写入。'), pending])
  assert.deepEqual(result.summary, { thinking: 1, calls: 1, failed: 0 })
  assert.deepEqual(result.liveStatus, { label: '等待批准', target: 'a.md' })
})

test('停止或出错后不再显示进行中的状态，答案和失败计数仍然可读', () => {
  const result = partitionAnswer([call('t1', 'read', 'error', 'a.md'), text('停下前写下的')], false)

  assert.equal(result.liveStatus, null)
  assert.deepEqual(result.answer, [text('停下前写下的')])
  assert.deepEqual(result.summary, { thinking: 0, calls: 1, failed: 1 })
})

test('答案只拼接收尾的文本段', () => {
  const result = partitionAnswer(
    [call('t1', 'ls', 'ok', 'src'), text('第一段'), reasoning('补一句'), text('第二段')],
    false
  )

  assert.equal(result.answerText, '第一段\n\n第二段')
  assert.deepEqual(result.process, [call('t1', 'ls', 'ok', 'src'), reasoning('补一句')])
})
