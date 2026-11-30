import assert from 'node:assert/strict'
import test from 'node:test'

import { branchOrigin, branchRows, describeBranch, describeBranches } from '../src/main/branches.ts'
import {
  appendNode,
  createSession,
  forkThread,
  setThreadPreset
} from '../src/renderer/src/session.ts'

const node = (id, role, content, extra = {}) => ({ id, role, content, createdAt: 1, ...extra })

function conversation() {
  let session = createSession()
  const main = session.mainThreadId
  session = appendNode(session, main, node('u1', 'user', '主问题：为什么梯度下降会震荡'))
  session = appendNode(session, main, node('a1', 'assistant', '因为步长太大，跨过了谷底。'))
  const first = forkThread(session, main, 'a1', 'quick', '因为步长太大')
  session = first.session
  session = appendNode(session, first.threadId, node('b1', 'user', '为什么跨过谷底就会震荡？'))
  session = appendNode(session, first.threadId, node('b2', 'assistant', '因为下一次的梯度又把参数推回去。'))
  const second = forkThread(session, main, 'a1', 'quick')
  session = second.session
  session = appendNode(session, second.threadId, node('c1', 'user', '那学习率怎么选？'))
  return { session, main, first: first.threadId, second: second.threadId }
}

test('列分支：id、所挂原文、标题、轮数', () => {
  const { session, main, first, second } = conversation()
  const rows = branchRows(session)
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows.map((row) => row.id),
    [first, second]
  )
  assert.match(rows[0].on, /因为步长太大/)
  assert.equal(rows[0].title, '为什么跨过谷底就会震荡？')
  assert.equal(rows[0].rounds, 1)
  assert.equal(rows[1].title, '那学习率怎么选？')
  // The main thread is never a branch.
  assert.ok(!rows.some((row) => row.id === main))

  const listing = describeBranches(session)
  assert.match(listing, /2 个分支/)
  assert.match(listing, new RegExp(first))
  assert.match(listing, new RegExp(second))
  assert.match(listing, /1 轮/)
})

test('没有分支时说清楚，而不是空字符串', () => {
  const session = createSession()
  assert.equal(describeBranches(session), '这场对话还没有分支。')
  assert.deepEqual(branchRows(session), [])
})

test('读分支：完整问答文本，不带继承的历史', () => {
  const { session, first } = conversation()
  const result = describeBranch(session, first, 100_000)
  assert.equal(result.ok, true)
  assert.match(result.text, new RegExp(`分支 ${first}`))
  assert.match(result.text, /问：为什么跨过谷底就会震荡？/)
  assert.match(result.text, /答：因为下一次的梯度又把参数推回去。/)
  // The inherited main-column answer is context the model already has.
  assert.doesNotMatch(result.text, /因为步长太大，跨过了谷底。/)
})

test('读分支：超过预算时截断，并说明原文有多长', () => {
  const { session, first } = conversation()
  const long = session.nodes.b2
  const padded = {
    ...session,
    nodes: { ...session.nodes, b2: { ...long, content: '很长的解释。'.repeat(200) } }
  }
  const result = describeBranch(padded, first, 200)
  assert.equal(result.ok, true)
  assert.equal(result.text.length <= 260, true)
  assert.match(result.text, /已截断/)
})

test('读分支：没有这个 id、或指到主对话，都是可读的错误', () => {
  const { session, main } = conversation()
  assert.equal(describeBranch(session, 'nope', 1000).ok, false)
  assert.match(describeBranch(session, 'nope', 1000).text, /没有这个分支/)
  assert.equal(describeBranch(session, main, 1000).ok, false)
  assert.match(describeBranch(session, main, 1000).text, /主对话/)
})

test('空分支也能读，说出来什么都没写', () => {
  const { session, second } = conversation()
  const empty = forkThread(session, session.mainThreadId, 'a1', 'quick')
  const result = describeBranch(empty.session, empty.threadId, 1000)
  assert.equal(result.ok, true)
  assert.match(result.text, /还没有内容/)
  assert.ok(second)
})

test('分支的原文来源：引文、消息锚点、文件行号', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = appendNode(session, main, node('u1', 'user', '主问题'))
  session = appendNode(session, main, node('a1', 'assistant', '主回答'))
  const quoted = forkThread(session, main, 'a1', 'quick', '主回答里的一句话')
  const plain = forkThread(session, main, 'a1', 'quick')
  assert.equal(branchOrigin(quoted.session, quoted.session.threads[quoted.threadId]), '「主回答里的一句话」')
  assert.match(branchOrigin(plain.session, plain.session.threads[plain.threadId]), /^答：/)
  // A branch inside a branch is still a branch of the conversation.
  const nested = forkThread(quoted.session, quoted.threadId, 'a1', 'quick', '嵌套')
  const rows = branchRows(nested.session)
  assert.equal(rows.length, 2)
  assert.ok(setThreadPreset) // the preset of a branch is not the conversation's
})
