import assert from 'node:assert/strict'
import test from 'node:test'

import { branchGroups, newestAnswer } from '../src/renderer/src/branchList.ts'
import {
  appendNode,
  createSession,
  forkDocThread,
  forkThread
} from '../src/renderer/src/session.ts'

let seq = 0
const node = (role, content) => {
  seq += 1
  return { id: `n${seq}`, role, content, createdAt: seq }
}

/** `createdAt` is the one clock the list sorts by; a scenario sets it itself. */
const stamp = (session, threadId, createdAt) => ({
  ...session,
  threads: {
    ...session.threads,
    [threadId]: { ...session.threads[threadId], createdAt }
  }
})

const docFile = (path, projectId = 'p1') => ({ kind: 'file', projectId, path })

/** A text locator only carries line numbers here; resolving is another module. */
function docLocator(lineStart, lineEnd, text) {
  return {
    kind: 'text',
    start: 0,
    end: 1,
    lineStart,
    lineEnd,
    text,
    before: '',
    after: '',
    docHash: 'hash'
  }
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

/** One asked question and its answer inside a thread; returns the answer id. */
function askIn(session, threadId, question, answer = '回答') {
  const user = node('user', question)
  const reply = node('assistant', answer)
  session = appendNode(session, threadId, user)
  session = appendNode(session, threadId, reply)
  return { session, answerId: reply.id }
}

test('分支列表：按所属回答分组，组内与组间都按时间倒序', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const older = forkThread(session, main, answerId, undefined)
  session = stamp(older.session, older.threadId, 100)
  session = appendNode(session, older.threadId, node('user', '第一个问题'))

  const newer = forkThread(session, main, answerId, undefined)
  session = stamp(newer.session, newer.threadId, 200)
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
  session = stamp(second.session, first.threadId, 1)
  session = stamp(session, second.threadId, 2)
  session = appendNode(session, second.threadId, node('user', '晚的问题'))

  const groups = branchGroups(session)
  assert.equal(groups.length, 2, '两个回答各一组')
  assert.equal(groups[0].nodeId, answer.id, '新的回答在前')
  assert.equal(groups[0].question, '那核还要归一化吗？')
  assert.deepEqual(groups[0].rows.map((row) => row.label), ['晚的问题'])
  assert.deepEqual(groups[1].rows.map((row) => row.label), ['早的问题'])
})

test('分支列表：在一级分支里开的分支挂在它下面，不另起一组', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const first = forkThread(session, main, answerId, undefined)
  session = stamp(first.session, first.threadId, 100)
  const asked = askIn(session, first.threadId, '一级分支的问题', '一级分支的回答')
  session = asked.session

  const second = forkThread(session, first.threadId, asked.answerId, undefined)
  session = stamp(second.session, second.threadId, 200)
  session = appendNode(session, second.threadId, node('user', '二级分支的问题'))

  const groups = branchGroups(session)
  assert.equal(groups.length, 1, '二级分支没有另起一组')
  assert.equal(groups[0].question, '为什么盲设定下监督就够了？')
  assert.deepEqual(
    groups[0].rows.map((row) => [row.label, row.depth, row.last]),
    [['一级分支的问题', 1, true]]
  )
  const child = groups[0].rows[0].children[0]
  assert.equal(child.label, '二级分支的问题')
  assert.equal(child.depth, 2)
  // The parent is the last of its siblings, so the child's ancestor column is
  // blank and its own cell turns from the row above.
  assert.deepEqual(child.guides, [false])
  assert.equal(child.last, true)
})

test('分支列表：三级分支逐级缩进，同级按最新在前，连线跟着顺序', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const parent = forkThread(session, main, answerId, undefined)
  session = stamp(parent.session, parent.threadId, 100)
  const first = askIn(session, parent.threadId, '一级的问题')
  session = first.session

  const older = forkThread(session, parent.threadId, first.answerId, undefined)
  session = stamp(older.session, older.threadId, 200)
  session = appendNode(session, older.threadId, node('user', '二级较早的问题'))

  const newer = forkThread(session, parent.threadId, first.answerId, undefined)
  session = stamp(newer.session, newer.threadId, 300)
  const newerAsked = askIn(session, newer.threadId, '二级较新的问题', '二级的回答')
  session = newerAsked.session

  const third = forkThread(session, newer.threadId, newerAsked.answerId, undefined)
  session = stamp(third.session, third.threadId, 400)
  session = appendNode(session, third.threadId, node('user', '三级的问题'))

  const [group] = branchGroups(session)
  const top = group.rows[0]
  assert.equal(top.depth, 1)
  assert.equal(top.last, true)
  assert.deepEqual(top.guides, [])
  // The newer sibling's subtree is 400, the older one's is 200.
  assert.deepEqual(top.children.map((row) => row.label), ['二级较新的问题', '二级较早的问题'])
  assert.equal(top.children[0].last, false)
  assert.equal(top.children[1].last, true)
  assert.equal(top.children[0].depth, 2)
  assert.deepEqual(top.children[1].guides, [false])

  const thirdRow = top.children[0].children[0]
  assert.equal(thirdRow.depth, 3)
  assert.equal(thirdRow.label, '三级的问题')
  // Its parent is not the last sibling, so that ancestor's stem runs on.
  assert.deepEqual(thirdRow.guides, [false, true])
  assert.equal(thirdRow.last, true)
  assert.equal(top.children[1].children.length, 0)
})

test('分支列表：子树里更新的一条把整条分支顶到兄弟前面', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const old = forkThread(session, main, answerId, undefined)
  session = stamp(old.session, old.threadId, 100)
  const oldAsked = askIn(session, old.threadId, '较早的一级分支', '较早一级的回答')
  session = oldAsked.session

  const young = forkThread(session, main, answerId, undefined)
  session = stamp(young.session, young.threadId, 300)
  session = appendNode(session, young.threadId, node('user', '较新的一级分支'))

  // A question asked a moment ago inside the older branch: the subtree is what
  // "recent" means, so the older row comes first.
  const deep = forkThread(session, old.threadId, oldAsked.answerId, undefined)
  session = stamp(deep.session, deep.threadId, 500)
  session = appendNode(session, deep.threadId, node('user', '刚问的二级分支'))

  const [group] = branchGroups(session)
  assert.deepEqual(group.rows.map((row) => row.label), ['较早的一级分支', '较新的一级分支'])
  assert.equal(group.rows[0].newest, 500)
  assert.equal(group.rows[1].newest, 300)
  assert.equal(group.newest, 500)
})

test('分支列表：组也按子树最新排序，旧的组里有新问题就顶上来', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const first = forkThread(session, main, answerId, undefined)
  session = stamp(first.session, first.threadId, 100)
  const firstAsked = askIn(session, first.threadId, '旧组的一级分支', '旧组的回答')
  session = firstAsked.session

  const ask = node('user', '第二个回答前的提问')
  const answer = node('assistant', '第二个回答')
  session = appendNode(session, main, ask)
  session = appendNode(session, main, answer)
  const second = forkThread(session, main, answer.id, undefined)
  session = stamp(second.session, second.threadId, 200)
  session = appendNode(session, second.threadId, node('user', '新组的分支'))

  // The old group's own branch was made first, but something was asked inside
  // it later than anything in the new group.
  const deep = forkThread(session, first.threadId, firstAsked.answerId, undefined)
  session = stamp(deep.session, deep.threadId, 900)
  session = appendNode(session, deep.threadId, node('user', '旧组里刚问的问题'))

  const groups = branchGroups(session)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].nodeId, answerId, '旧组带着它刚问了问题的子分支排到前面')
  assert.equal(groups[0].newest, 900)
  assert.equal(groups[1].newest, 200)
})

test('分支列表：文件分支按文件分组，子分支挂在文件分支那一行下面', () => {
  let session = createSession()
  const main = session.mainThreadId
  const docA = docFile('notes/a.md')
  const docB = docFile('notes/b.md')
  const whole = forkDocThread(
    session,
    main,
    { doc: docB, locator: { kind: 'whole' }, after: null },
    'quick'
  )
  session = stamp(whole.session, whole.threadId, 400)
  session = appendNode(session, whole.threadId, node('user', '整份文件的问题'))

  const passage = forkDocThread(
    session,
    main,
    { doc: docA, locator: docLocator(12, 13, '原文'), after: null },
    'quick'
  )
  session = stamp(passage.session, passage.threadId, 100)
  const passageAsked = askIn(session, passage.threadId, '这段原文的问题', '这段原文的回答')
  session = passageAsked.session

  const child = forkThread(session, passage.threadId, passageAsked.answerId, undefined)
  session = stamp(child.session, child.threadId, 200)
  session = appendNode(session, child.threadId, node('user', '文件分支里的追问'))

  const groups = branchGroups(session)
  assert.equal(groups.length, 2, '两个文件各一组')
  assert.equal(groups[0].doc, 'b', '新的文件组在前')
  assert.equal(groups[0].nodeId, null)
  assert.equal(groups[1].doc, 'a')
  assert.equal(groups[1].nodeId, null)
  const row = groups[1].rows[0]
  assert.equal(row.label, '这段原文的问题')
  assert.equal(row.children.length, 1)
  assert.equal(row.children[0].label, '文件分支里的追问')
  assert.equal(row.children[0].depth, 2)
})

test('分支列表：空白子分支不列，但带子分支的空白父分支保留', () => {
  let { session, answerId } = withAnswer()
  const main = session.mainThreadId
  const parent = forkThread(session, main, answerId, undefined)
  // The parent was never typed in; the child is what keeps it on the tree.
  const child = forkThread(parent.session, parent.threadId, answerId, undefined)
  session = appendNode(child.session, child.threadId, node('user', '子分支的问题'))

  // A second, blank branch under the same answer never asked anything.
  const blank = forkThread(session, main, answerId, undefined)
  session = blank.session

  const [group] = branchGroups(session)
  assert.deepEqual(group.rows.map((row) => row.label), ['新分支'])
  assert.deepEqual(group.rows[0].children.map((row) => row.label), ['子分支的问题'])
  const ids = JSON.stringify(branchGroups(session))
  assert.ok(!ids.includes(blank.threadId), '空白分支不在树里')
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
