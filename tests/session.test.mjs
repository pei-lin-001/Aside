import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addUsage,
  appendNode,
  contextMessages,
  contextSize,
  createSession,
  depthOf,
  effectiveContextLimit,
  estimateTokens,
  forkThread,
  inheritedNodes,
  patchNode,
  promptReserve,
  setThreadPreset,
  setThreadThinking,
  threadChain,
  threadLabel,
  threadOutline,
  threadsForkedAt,
  totalUsage
} from '../src/renderer/src/session.ts'

function message(id, role, content, extra = {}) {
  return { id, role, content, createdAt: id.length, ...extra }
}

function append(session, threadId, node) {
  return appendNode(session, threadId, node)
}

function buildBranchTree() {
  let session = createSession()
  const mainThreadId = session.mainThreadId

  session = append(session, mainThreadId, message('u1', 'user', '主问题'))
  session = append(session, mainThreadId, message('a1', 'assistant', '主回答'))
  session = append(session, mainThreadId, message('u2', 'user', '后续问题'))
  session = append(session, mainThreadId, message('a2', 'assistant', '后续回答'))

  const firstFork = forkThread(session, mainThreadId, 'a1', 'quick', '主回答')
  session = firstFork.session
  const firstBranchId = firstFork.threadId
  session = append(session, firstBranchId, message('b1', 'user', '分支追问'))
  session = append(session, firstBranchId, message('b2', 'assistant', '分支回答'))

  const nestedFork = forkThread(session, firstBranchId, 'b1', 'main')
  session = nestedFork.session
  const nestedBranchId = nestedFork.threadId
  session = append(session, nestedBranchId, message('c1', 'user', '更深追问'))
  session = append(session, nestedBranchId, message('c2', 'assistant', '更深回答'))

  return {
    session,
    mainThreadId,
    firstBranchId,
    nestedBranchId
  }
}

test('新会话只有一条空主线程，并可绑定项目', () => {
  const session = createSession('project-1')
  const threads = Object.values(session.threads)

  assert.equal(threads.length, 1)
  assert.equal(session.mainThreadId, threads[0].id)
  assert.equal(threads[0].parentThreadId, null)
  assert.deepEqual(threads[0].nodeIds, [])
  assert.equal(session.projectId, 'project-1')
  assert.deepEqual(session.nodes, {})
})

test('分支上下文只继承到分叉节点，不会带入分叉后的消息', () => {
  const { session, mainThreadId, firstBranchId, nestedBranchId } = buildBranchTree()

  assert.deepEqual(
    contextMessages(session, firstBranchId).map(({ role, content }) => [role, content]),
    [
      ['user', '主问题'],
      ['assistant', '主回答'],
      ['user', '分支追问'],
      ['assistant', '分支回答']
    ]
  )
  assert.deepEqual(
    inheritedNodes(session, firstBranchId).map((node) => node.id),
    ['u1', 'a1']
  )
  assert.deepEqual(
    contextMessages(session, nestedBranchId).map(({ content }) => content),
    ['主问题', '主回答', '分支追问', '更深追问', '更深回答']
  )
  assert.deepEqual(
    inheritedNodes(session, nestedBranchId).map((node) => node.id),
    ['u1', 'a1', 'b1']
  )
  assert.deepEqual(contextMessages(session, mainThreadId).map(({ content }) => content), [
    '主问题',
    '主回答',
    '后续问题',
    '后续回答'
  ])
})

test('线程链、深度、标签和分叉索引反映实际树结构', () => {
  const { session, mainThreadId, firstBranchId, nestedBranchId } = buildBranchTree()

  assert.deepEqual(
    threadChain(session, nestedBranchId).map((thread) => thread.id),
    [mainThreadId, firstBranchId, nestedBranchId]
  )
  assert.deepEqual(threadChain(session, 'missing'), [])
  assert.equal(depthOf(session, mainThreadId), 0)
  assert.equal(depthOf(session, firstBranchId), 1)
  assert.equal(depthOf(session, nestedBranchId), 2)
  assert.equal(threadLabel(session, session.threads[firstBranchId]), '分支追问')
  assert.equal(session.threads[firstBranchId].quote, '主回答')
  assert.deepEqual(threadsForkedAt(session, 'a1').map((thread) => thread.id), [firstBranchId])
  assert.deepEqual(threadsForkedAt(session, 'b1').map((thread) => thread.id), [nestedBranchId])
})

test('空内容或失败的回答不会回放给模型', () => {
  let session = createSession()
  const mainThreadId = session.mainThreadId
  session = append(session, mainThreadId, message('u1', 'user', '先问'))
  session = append(
    session,
    mainThreadId,
    message('empty', 'assistant', '  \n', { error: '请求失败' })
  )
  const fork = forkThread(session, mainThreadId, 'u1', 'quick')
  session = append(fork.session, fork.threadId, message('b1', 'user', '再问'))

  assert.deepEqual(
    contextMessages(session, fork.threadId).map(({ content }) => content),
    ['先问', '再问']
  )
  assert.deepEqual(inheritedNodes(session, fork.threadId).map((node) => node.id), ['u1'])
})

test('上下文预算从最旧的消息整条裁剪，并始终保留最新一条', () => {
  let session = createSession()
  const mainThreadId = session.mainThreadId
  for (const [id, role, content] of [
    ['u1', 'user', 'AAAA'],
    ['a1', 'assistant', 'BBBB'],
    ['u2', 'user', 'CCCC'],
    ['a2', 'assistant', 'DDDD']
  ]) {
    session = append(session, mainThreadId, message(id, role, content))
  }

  assert.deepEqual(contextMessages(session, mainThreadId, 10).map(({ content }) => content), [
    'CCCC',
    'DDDD'
  ])
  assert.deepEqual(contextMessages(session, mainThreadId, 5).map(({ content }) => content), [
    'DDDD'
  ])
  assert.deepEqual(contextMessages(session, mainThreadId, 1).map(({ content }) => content), [
    'DDDD'
  ])
  assert.equal(contextMessages(session, mainThreadId, 0).length, 4)
  assert.equal(contextSize(session, mainThreadId, 0), 20)
  assert.equal(contextSize(session, mainThreadId, 10), 10)
  assert.equal(contextSize(session, mainThreadId, 1), 5)
})

test('重试既有回答时排除目标及同线程后代，并在剩余前缀上应用预算', () => {
  const { session, mainThreadId, firstBranchId } = buildBranchTree()

  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'b2').map(({ content }) => content),
    ['主问题', '主回答', '分支追问']
  )
  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'b1').map(({ content }) => content),
    ['主问题', '主回答']
  )
  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'missing').map(({ content }) => content),
    ['主问题', '主回答', '分支追问', '分支回答']
  )
  assert.deepEqual(contextMessages(session, mainThreadId, 0, 'a2').map(({ content }) => content), [
    '主问题',
    '主回答',
    '后续问题'
  ])

  const retried = contextMessages(session, firstBranchId, 0, 'b2')
  const retriedCost = retried.reduce(
    (total, message) => total + estimateTokens(message.content) + 4,
    0
  )
  assert.equal(contextSize(session, firstBranchId, 0, 'b2'), retriedCost)
  assert.deepEqual(
    contextMessages(session, firstBranchId, 8, 'b2').map(({ content }) => content),
    ['分支追问']
  )
  assert.equal(contextSize(session, firstBranchId, 8, 'b2'), 8)
  assert.deepEqual(
    contextMessages(session, firstBranchId, 7, 'b2').map(({ content }) => content),
    ['分支追问']
  )
  assert.equal(contextSize(session, firstBranchId, 7, 'b2'), 8)
})

test('token 估算与有效上下文上限遵循界面约定', () => {
  assert.equal(estimateTokens('abcd'), 1)
  assert.equal(estimateTokens('你好'), 2)
  assert.equal(estimateTokens('你好abcd'), 3)
  assert.equal(estimateTokens('，。'), 2)

  assert.equal(effectiveContextLimit(4097, 131072), 4097)
  assert.equal(effectiveContextLimit(0, 131072.9), 131072)
  assert.equal(effectiveContextLimit(-1, 0), 0)
  assert.equal(effectiveContextLimit(Number.NaN, 8192), 8192)
})

test('追加消息保持不可变写入、生成首条提问标题并忽略未知线程', () => {
  const session = createSession()
  const mainThreadId = session.mainThreadId
  const longQuestion = `  ${'问题'.repeat(25)}  `
  const next = append(session, mainThreadId, message('u1', 'user', longQuestion))

  assert.notEqual(next, session)
  assert.deepEqual(session.nodes, {})
  assert.deepEqual(session.threads[mainThreadId].nodeIds, [])
  assert.equal(next.title, longQuestion.trim().slice(0, 40))
  assert.deepEqual(next.threads[mainThreadId].nodeIds, ['u1'])

  const assistantSession = createSession()
  const assistantFirst = append(
    assistantSession,
    assistantSession.mainThreadId,
    message('a0', 'assistant', '不应成为标题')
  )
  assert.equal(assistantFirst.title, '')
  assert.equal(append(session, 'missing', message('x', 'user', '无效')), session)
})

test('补丁只更新目标节点，切换预设会清空模型专属思考档位', () => {
  const { session, firstBranchId } = buildBranchTree()
  const patched = patchNode(session, 'a1', { content: '修订回答' })

  assert.equal(patched.nodes.a1.content, '修订回答')
  assert.equal(session.nodes.a1.content, '主回答')
  assert.equal(patchNode(session, 'missing', { content: '无效' }), session)

  const withThinking = setThreadThinking(session, firstBranchId, 'high')
  assert.equal(withThinking.threads[firstBranchId].thinking, 'high')
  const changedPreset = setThreadPreset(withThinking, firstBranchId, 'another-model')
  assert.equal(changedPreset.threads[firstBranchId].presetId, 'another-model')
  // `undefined` (follow the preset), not '' (explicitly no thinking).
  assert.equal(changedPreset.threads[firstBranchId].thinking, undefined)
  assert.equal(setThreadPreset(session, 'missing', 'x'), session)
  assert.equal(setThreadThinking(session, 'missing', 'x'), session)
})

test('分支树按深度列出全部线程，含兄弟与空分支', () => {
  let { session, mainThreadId, firstBranchId, nestedBranchId } = buildBranchTree()

  // A sibling of the first branch, forked from the same node, and an empty one.
  const sibling = forkThread(session, mainThreadId, 'a1', 'quick', '另一个方向')
  session = append(sibling.session, sibling.threadId, message('s1', 'user', '兄弟分支追问'))
  const blank = forkThread(session, nestedBranchId, 'c1', 'main')
  session = blank.session

  const rows = threadOutline(session)
  assert.equal(rows[0].id, mainThreadId)
  assert.equal(rows[0].depth, 0)
  assert.equal(rows[0].label, '主对话')
  assert.equal(rows[0].nodeCount, 4)

  // Depth-first: the first branch and its child come before the younger sibling.
  assert.deepEqual(
    rows.map((row) => [row.id, row.depth]),
    [
      [mainThreadId, 0],
      [firstBranchId, 1],
      [nestedBranchId, 2],
      [blank.threadId, 3],
      [sibling.threadId, 1]
    ]
  )
  assert.equal(rows.at(-1).label, '兄弟分支追问')
  assert.equal(rows.at(-1).empty, false)
  assert.equal(rows.find((row) => row.id === blank.threadId)?.empty, true)
  assert.equal(rows.length, 5)
})

test('分支树不会因为父线程缺失而漏掉线程', () => {
  const { session } = buildBranchTree()
  const orphan = {
    ...session,
    threads: {
      ...session.threads,
      lost: {
        id: 'lost',
        parentThreadId: 'gone',
        forkFromNodeId: null,
        nodeIds: [],
        presetId: '',
        createdAt: 1
      }
    }
  }
  const rows = threadOutline(orphan)
  assert.equal(rows.at(-1).id, 'lost')
  assert.equal(rows.at(-1).depth, 0)
  assert.equal(rows.at(-1).empty, true)
})

test('预算里算上系统提示词，否则一请求就超窗', () => {
  const { session } = buildBranchTree()
  const reserve = promptReserve({ voice: 'main' })
  // The prompt alone is over a thousand tokens; a reserve of zero was the bug.
  assert.ok(reserve > 1000, `reserve=${reserve}`)
  assert.ok(promptReserve({ voice: 'main', root: '/tmp/p' }) > reserve)

  // A budget barely above the prompt leaves room for one short message at most.
  const limit = reserve + 12
  const kept = contextMessages(session, session.mainThreadId, limit, undefined, reserve)
  assert.ok(kept.length < contextMessages(session, session.mainThreadId, limit).length)
  assert.ok(contextSize(session, session.mainThreadId, limit, undefined, reserve) <= limit)
})

test('用量求和保留「供应商没说」的字段，总量由节点推导', () => {
  assert.deepEqual(addUsage({ input: 10 }, { output: 3 }), { input: 10, output: 3 })
  assert.deepEqual(addUsage({ input: 10, cached: 4 }, { input: 5 }), { input: 15, cached: 4 })
  assert.equal(addUsage(undefined, undefined), undefined)

  let session = createSession()
  session = append(session, session.mainThreadId, message('u1', 'user', '问', { usage: { input: 100, output: 20 } }))
  session = append(session, session.mainThreadId, message('a1', 'assistant', '答', { usage: { input: 130, output: 45 } }))
  assert.deepEqual(totalUsage(session), { input: 230, output: 65 })

  // A retry replaces a node's usage; the total must not double count it.
  session = patchNode(session, 'a1', { usage: { input: 140, output: 50 } })
  assert.deepEqual(totalUsage(session), { input: 240, output: 70 })
})
