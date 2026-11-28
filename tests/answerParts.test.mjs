import assert from 'node:assert/strict'
import test from 'node:test'

import {
  elapsedSeconds,
  lastSentence,
  liveSteps,
  partitionAnswer,
  processDuration,
  processSeconds,
  stripMarkdown
} from '../src/renderer/src/answerParts.ts'

const text = (value) => ({ kind: 'text', text: value })
const reasoning = (value) => ({ kind: 'reasoning', text: value })
const call = (id, name, status, args = '', output) => ({
  kind: 'tool',
  call: { id, name, args, status, ...(output ? { output } : {}) }
})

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

test('预览思考：去掉 Markdown 记号，只留最后一句，太短就带上上一句', () => {
  assert.equal(stripMarkdown('## 标题\n**粗体** `code` $x$'), ' 标题\n粗体 code x')
  assert.equal(
    lastSentence('## 先看定义\n把 **$dS = dQ/T$** 写成路径积分，`T` 在分母上。最后核对单位'),
    '把 dS = dQ/T 写成路径积分，T 在分母上。最后核对单位'
  )
  assert.equal(lastSentence('先读文件。再想想'), '先读文件。再想想')
  assert.equal(lastSentence('First read the file. Then check the units.'), 'Then check the units.')
  assert.equal(lastSentence('先读文件。再核对公式里的每一个符号是否都对'), '再核对公式里的每一个符号是否都对')
})

test('预览思考：过长时切掉开头，保留最新的话', () => {
  const long = '这是一段很长的思考'.repeat(10)
  const [step] = liveSteps([reasoning(long)])
  assert.ok(step.text.startsWith('…'))
  assert.equal([...step.text].length, 49)
  assert.ok(step.text.endsWith(long.slice(-12)))
})

test('预览步骤：思考、叙述和工具按发生顺序排列，最多三步', () => {
  const steps = liveSteps([
    call('t1', 'read', 'ok', 'notes/ch02.md', '$ read notes/ch02.md\n  1│熵\n  2│自由能'),
    reasoning('先核对符号'),
    call('t2', 'grep', 'running', 'S = k_B')
  ])
  assert.deepEqual(steps.map((step) => step.kind), ['tool', 'reasoning', 'tool'])
  assert.deepEqual(steps.map((step) => step.text), [
    '读取 notes/ch02.md',
    '先核对符号',
    '搜索 S = k_B'
  ])
  assert.deepEqual(steps.map((step) => step.state), ['done', 'done', 'running'])

  const capped = liveSteps([
    reasoning('第一段'),
    reasoning('第二段'),
    call('t1', 'read', 'running', 'a.md'),
    reasoning('第三段')
  ])
  assert.deepEqual(capped.map((step) => step.text), ['第二段', '读取 a.md', '第三段'])

  const narrated = liveSteps([
    reasoning('先核对符号'),
    text('读到关键段落了。再搜一下墓碑出现的位置'),
    call('t3', 'grep', 'running', 'S = k_B')
  ])
  assert.deepEqual(narrated.map((step) => step.kind), ['reasoning', 'text', 'tool'])
  assert.equal(narrated[1].text, '再搜一下墓碑出现的位置')
})

test('预览工具：运行、完成时给计数、失败时给失败', () => {
  const running = liveSteps([call('t1', 'read', 'running', 'a.md')])[0]
  assert.equal(running.state, 'running')
  assert.equal(running.icon, 'file')
  assert.equal(running.detail, undefined)

  const read = liveSteps([
    call('t2', 'read', 'ok', 'a.md', '$ read a.md\n  1│a\n  2│b\n…（还有更多行）')
  ])[0]
  assert.equal(read.state, 'done')
  assert.equal(read.detail, '2 行')

  const grep = liveSteps([
    call('t3', 'grep', 'ok', 'needle', '$ grep needle .\na.md:1:needle\nb.md:2:needle')
  ])[0]
  assert.equal(grep.detail, '2 处')

  const none = liveSteps([call('t4', 'find', 'ok', '*.md', '$ find *.md .\n（没有命中）')])[0]
  assert.equal(none.detail, '0 个')

  const failed = liveSteps([call('t5', 'edit', 'error', 'a.md', '写不进去')])[0]
  assert.equal(failed.state, 'failed')
  assert.equal(failed.detail, undefined)
})

test('预览：等待批准不出现，隐藏的思考也不占行', () => {
  assert.deepEqual(liveSteps([call('t1', 'write', 'pending', 'a.md')]), [])
  assert.deepEqual(liveSteps([]), [])
  assert.deepEqual(liveSteps([reasoning('')]), [])
  assert.deepEqual(liveSteps([reasoning('   \n  ')]), [])
})

test('用时：从节点创建算到过程结束，旧消息没有这个字段', () => {
  const node = { createdAt: 10_000, parts: [reasoning('想')] }
  assert.equal(processDuration(node, 14_900), 4_900)
  assert.equal(processSeconds(4_900), 4)
  assert.equal(processSeconds(4_999), 4)
  assert.equal(processSeconds(undefined), undefined)
  assert.equal(processDuration({ ...node, processMs: 2_000 }, 20_000), undefined)
  assert.equal(processDuration({ createdAt: 10_000, parts: [text('答案')] }, 14_900), undefined)
  assert.equal(elapsedSeconds(10_000, 14_900), 4)
})
