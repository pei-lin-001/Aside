import assert from 'node:assert/strict'
import test from 'node:test'

import { branchGroups, newestAnswer } from '../src/renderer/src/branchList.ts'
import { appendNode, createSession, forkThread } from '../src/renderer/src/session.ts'

let seq = 0
const node = (role, content) => {
  seq += 1
  return { id: `n${seq}`, role, content, createdAt: seq }
}

/** A conversation with one answered round and a branch under that answer. */
function withAnswer() {
  let session = createSession()
  const main = session.mainThreadId
  const ask = node('user', '为什么盲设定下监督就够了？')
  const answer = node('assistant', '因为监督只通过估计结果的再退化完成。')
  session = appendNode(session, main, ask)
  session = appendNode(session, main, answer)
  return { session, answerId: answer.id }
}

test('分支列表：按所属回答分组，组内与组间都按时间倒序', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const older = forkThread(session, main, answerId, undefined)
  session = {
    ...older.session,
    threads: {
      ...older.session.threads,
      [older.threadId]: { ...older.session.threads[older.threadId], createdAt: 100 }
    }
  }
  session = appendNode(session, older.threadId, node('user', '第一个问题'))

  const newer = forkThread(session, main, answerId, undefined)
  session = {
    ...newer.session,
    threads: {
      ...newer.session.threads,
      [newer.threadId]: { ...newer.session.threads[newer.threadId], createdAt: 200 }
    }
  }
  session = appendNode(session, newer.threadId, node('user', '第二个问题'))

  const groups = branchGroups(session)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].nodeId, answerId)
  assert.equal(groups[0].question, '为什么盲设定下监督就够了？')
  assert.deepEqual(
    groups[0].rows.map((row) => [row.label, row.createdAt]),
    [
      ['第二个问题', 200],
      ['第一个问题', 100]
    ]
  )
  // A branch nobody asked in yet is not a row: it is dropped when left.
  assert.ok(groups[0].rows.every((row) => row.id !== undefined))
})

test('分支列表：没有回答的空白分支不列出', () => {
  const { session, answerId } = withAnswer()
  const empty = forkThread(session, session.mainThreadId, answerId, undefined)
  assert.deepEqual(branchGroups(empty.session), [])
})

test('分支列表：不同回答分成两组，新的组在前', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const first = forkThread(session, main, answerId, undefined)
  session = appendNode(first.session, first.threadId, node('user', '早的问题'))

  // A second answered round in the main conversation, then a branch under it.
  const ask = node('user', '那核还要归一化吗？')
  const answer = node('assistant', '要，每轮一次。')
  session = appendNode(session, main, ask)
  session = appendNode(session, main, answer)
  const second = forkThread(session, main, answer.id, undefined)
  // Both forks were made in the same millisecond; the older one is stamped so
  // the ordering under test is the branches' own, not the clock's resolution.
  session = {
    ...second.session,
    threads: {
      ...second.session.threads,
      [first.threadId]: { ...second.session.threads[first.threadId], createdAt: 1 },
      [second.threadId]: { ...second.session.threads[second.threadId], createdAt: 2 }
    }
  }
  session = appendNode(session, second.threadId, node('user', '晚的问题'))

  const groups = branchGroups(session)
  assert.equal(groups.length, 2, '两个回答各一组')
  assert.equal(groups[0].nodeId, answer.id, '新的回答在前')
  assert.equal(groups[0].question, '那核还要归一化吗？')
  assert.deepEqual(groups[0].rows.map((row) => row.label), ['晚的问题'])
  assert.deepEqual(groups[1].rows.map((row) => row.label), ['早的问题'])
})

test('分支列表：轮数只算这条分支自己的回答', () => {
  let { session, answerId } = withAnswer()
  const forked = forkThread(session, session.mainThreadId, answerId, undefined)
  session = appendNode(forked.session, forked.threadId, node('user', '问题'))
  session = appendNode(session, forked.threadId, node('assistant', '回答一'))
  session = appendNode(session, forked.threadId, node('user', '追问'))
  session = appendNode(session, forked.threadId, node('assistant', '回答二'))

  const row = branchGroups(session)[0].rows[0]
  // The inherited answer above the fork is the conversation's, not the branch's.
  assert.equal(row.rounds, 2)
})

test('newestAnswer：取这条线程最新的回答，没有回答时为空', () => {
  const { session, answerId } = withAnswer()
  assert.equal(newestAnswer(session, session.mainThreadId), answerId)

  const empty = createSession()
  assert.equal(newestAnswer(empty, empty.mainThreadId), null)
  // An answer with no text is not something to fork from.
  const blank = appendNode(empty, empty.mainThreadId, node('user', '还没有回答'))
  assert.equal(newestAnswer(blank, blank.mainThreadId), null)
})

test('newestAnswer：在分支里取的是这条分支的回答', () => {
  let { session, answerId } = withAnswer()
  const forked = forkThread(session, session.mainThreadId, answerId, undefined)
  session = appendNode(forked.session, forked.threadId, node('user', '分支的问题'))
  const own = node('assistant', '分支的回答')
  session = appendNode(session, forked.threadId, own)
  assert.equal(newestAnswer(session, forked.threadId), own.id)
  assert.equal(newestAnswer(session, session.mainThreadId), answerId)
})
