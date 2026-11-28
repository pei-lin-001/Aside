import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addUsage,
  appendNode,
  blankDocumentSession,
  contextMessages,
  contextSize,
  createDocumentSession,
  createSession,
  depthOf,
  docAnchorOf,
  docComposerThreadId,
  effectiveContextLimit,
  estimateTokens,
  forkDocThread,
  forkThread,
  inheritedNodes,
  NO_ANSWER_NOTE,
  onlyLiveChanged,
  patchNode,
  promptReserve,
  requestContextLimit,
  setThreadPreset,
  setThreadThinking,
  threadChain,
  threadLabel,
  threadOutline,
  threadsForkedAt,
  totalUsage,
  wholeAside,
  withQuote
} from '../src/renderer/src/session.ts'
import { referencedAttachmentIds } from '../src/shared/attachments.ts'
import { branchNote, docAsideNote, systemPromptFor } from '../src/shared/prompts.ts'
import { planDocumentContext } from '../src/renderer/src/documentContext.ts'

/** The built-in note every branch's first question opens with. */
const NOTE = branchNote()

/** The note a document aside opens with. */
const DOC_NOTE = docAsideNote()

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

/** The same tree in the shape a file from before anchors has. */
function legacyShape(session) {
  const threads = {}
  for (const [id, thread] of Object.entries(session.threads)) {
    const { anchor, ...rest } = thread
    threads[id] = { ...rest, forkFromNodeId: anchor?.kind === 'node' ? anchor.nodeId : null }
  }
  return { ...session, threads }
}

/**
 * The pre-anchor walk, kept as the reference the new one must match byte for
 * byte. It covers a plain tree (no tools, no failed answers): the fork point is
 * the only thing this task changed, so a plain tree is where a drift would show.
 */
function legacyContextMessages(session, threadId, excludeNodeId) {
  const chain = threadChain(session, threadId)
  const entries = []
  chain.forEach((thread, index) => {
    const forkPoint = chain[index + 1]?.forkFromNodeId
    const stopAt = forkPoint ? thread.nodeIds.indexOf(forkPoint) : -1
    let ids = stopAt >= 0 ? thread.nodeIds.slice(0, stopAt + 1) : thread.nodeIds
    const excludedAt = excludeNodeId ? ids.indexOf(excludeNodeId) : -1
    if (excludedAt >= 0) ids = ids.slice(0, excludedAt)
    const firstUser =
      index > 0 ? thread.nodeIds.find((id) => session.nodes[id]?.role === 'user') : undefined
    for (const id of ids) {
      const node = session.nodes[id]
      if (!node || !(node.content.trim() || node.wire?.length || node.attachments?.length)) continue
      entries.push(id === firstUser ? { node, quote: thread.quote, note: NOTE } : { node })
    }
  })
  const spaced = []
  for (const entry of entries) {
    const previous = spaced[spaced.length - 1]
    if (previous?.node.role === 'user' && entry.node.role === 'user')
      spaced.push({
        node: {
          id: `no-answer:${previous.node.id}`,
          role: 'assistant',
          content: NO_ANSWER_NOTE,
          createdAt: previous.node.createdAt
        }
      })
    spaced.push(entry)
  }
  return spaced.map(({ node, quote, note }) =>
    node.role === 'user'
      ? {
          role: 'user',
          content: withQuote(node.content, quote, note),
          ...(node.attachments?.length ? { attachments: node.attachments } : {})
        }
      : { role: 'assistant', content: node.content }
  )
}

test('新会话只有一条空主线程，并可绑定项目', () => {
  const session = createSession('project-1')
  const threads = Object.values(session.threads)

  assert.equal(threads.length, 1)
  assert.equal(session.mainThreadId, threads[0].id)
  assert.equal(threads[0].parentThreadId, null)
  assert.equal(threads[0].anchor, undefined)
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
      ['user', withQuote('分支追问', '主回答', NOTE)],
      ['assistant', '分支回答']
    ]
  )
  assert.deepEqual(
    inheritedNodes(session, firstBranchId).map((node) => node.id),
    ['u1', 'a1']
  )
  // The nested branch forks from b1; b1's answer sits after the fork point and
  // is not inherited, so the note keeps b1 off the branch's own question.
  assert.deepEqual(
    contextMessages(session, nestedBranchId).map(({ content }) => content),
    [
      '主问题',
      '主回答',
      withQuote('分支追问', '主回答', NOTE),
      NO_ANSWER_NOTE,
      withQuote('更深追问', undefined, NOTE),
      '更深回答'
    ]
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

  // Neither the failed answer nor its question is replayed; the note only keeps
  // the two questions apart.
  assert.deepEqual(
    contextMessages(session, fork.threadId).map(({ content }) => content),
    ['先问', NO_ANSWER_NOTE, withQuote('再问', undefined, NOTE)]
  )
  assert.deepEqual(inheritedNodes(session, fork.threadId).map((node) => node.id), ['u1'])
})

test('继承列表只列真实消息，占位回答只出现在发出的请求里', () => {
  let session = createSession()
  const mainThreadId = session.mainThreadId
  session = append(session, mainThreadId, message('u1', 'user', '先问'))
  session = append(
    session,
    mainThreadId,
    message('failed', 'assistant', '', { error: '请求失败' })
  )
  session = append(session, mainThreadId, message('u2', 'user', '再问'))
  session = append(session, mainThreadId, message('a2', 'assistant', '再答'))
  const fork = forkThread(session, mainThreadId, 'a2', 'quick')
  session = fork.session
  const branchId = fork.threadId

  assert.deepEqual(inheritedNodes(session, branchId).map((node) => node.id), ['u1', 'u2', 'a2'])
  assert.deepEqual(
    contextMessages(session, branchId).map(({ role, content }) => [role, content]),
    [
      ['user', '先问'],
      ['assistant', NO_ANSWER_NOTE],
      ['user', '再问'],
      ['assistant', '再答']
    ]
  )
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

  // Four nodes of 5 tokens each. Crossing the budget moves the cut to a user
  // message, so the request never begins with an assistant turn.
  assert.deepEqual(contextMessages(session, mainThreadId, 10).map(({ content }) => content), [
    'CCCC',
    'DDDD'
  ])
  // Nothing before the last user message can go without breaking that rule.
  assert.deepEqual(contextMessages(session, mainThreadId, 5).map(({ content }) => content), [
    'CCCC',
    'DDDD'
  ])
  assert.deepEqual(contextMessages(session, mainThreadId, 1).map(({ content }) => content), [
    'CCCC',
    'DDDD'
  ])
  assert.equal(contextMessages(session, mainThreadId, 0).length, 4)
  assert.equal(contextSize(session, mainThreadId, 0), 20)
  assert.equal(contextSize(session, mainThreadId, 10), 10)
  assert.equal(contextSize(session, mainThreadId, 1), 10)
})

test('重试既有回答时排除目标及同线程后代，并在剩余前缀上应用预算', () => {
  const { session, mainThreadId, firstBranchId } = buildBranchTree()

  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'b2').map(({ content }) => content),
    ['主问题', '主回答', withQuote('分支追问', '主回答', NOTE)]
  )
  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'b1').map(({ content }) => content),
    ['主问题', '主回答']
  )
  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'missing').map(({ content }) => content),
    ['主问题', '主回答', withQuote('分支追问', '主回答', NOTE), '分支回答']
  )
  assert.deepEqual(contextMessages(session, mainThreadId, 0, 'a2').map(({ content }) => content), [
    '主问题',
    '主回答',
    '后续问题'
  ])

  const quoted = withQuote('分支追问', '主回答', NOTE)
  const retried = contextMessages(session, firstBranchId, 0, 'b2')
  const retriedCost = retried.reduce(
    (total, message) => total + estimateTokens(message.content) + 4,
    0
  )
  // The quote is charged to the budget even though it is never stored.
  assert.ok(Math.abs(contextSize(session, firstBranchId, 0, 'b2') - retriedCost) <= 1)
  const lone = contextSize(session, firstBranchId, 8, 'b2')
  assert.deepEqual(
    contextMessages(session, firstBranchId, 8, 'b2').map(({ content }) => content),
    [quoted]
  )
  assert.ok(lone >= estimateTokens(quoted))
  assert.deepEqual(
    contextMessages(session, firstBranchId, 7, 'b2').map(({ content }) => content),
    [quoted]
  )
  assert.equal(contextSize(session, firstBranchId, 7, 'b2'), lone)
})

test('相邻的两条提问之间补一条「没有回答」的助手消息', () => {
  let session = createSession()
  const mainThreadId = session.mainThreadId
  session = append(session, mainThreadId, message('u1', 'user', '先问'))
  session = append(
    session,
    mainThreadId,
    message('failed', 'assistant', '', { error: '请求失败' })
  )
  session = append(session, mainThreadId, message('u2', 'user', '再问'))

  assert.deepEqual(
    contextMessages(session, mainThreadId).map(({ role, content }) => [role, content]),
    [
      ['user', '先问'],
      ['assistant', NO_ANSWER_NOTE],
      ['user', '再问']
    ]
  )
  // Two renders of the same history must send the same bytes, or the provider's
  // cache never hits.
  assert.deepEqual(contextMessages(session, mainThreadId), contextMessages(session, mainThreadId))
  // The note counts as an assistant message, so the cut still lands on a question.
  assert.deepEqual(
    contextMessages(session, mainThreadId, 4).map(({ role, content }) => [role, content]),
    [['user', '再问']]
  )
})

test('提问后根本没有回答节点时也补占位消息', () => {
  let session = createSession()
  const mainThreadId = session.mainThreadId
  session = append(session, mainThreadId, message('u1', 'user', '先问'))
  session = append(session, mainThreadId, message('u2', 'user', '再问'))

  assert.deepEqual(
    contextMessages(session, mainThreadId).map(({ role, content }) => [role, content]),
    [
      ['user', '先问'],
      ['assistant', NO_ANSWER_NOTE],
      ['user', '再问']
    ]
  )
})

test('本来就交替的历史不补占位，分支引用仍挂在第一个提问上', () => {
  const { session, mainThreadId, firstBranchId } = buildBranchTree()

  assert.deepEqual(
    contextMessages(session, mainThreadId).map(({ role }) => role),
    ['user', 'assistant', 'user', 'assistant']
  )
  const branch = contextMessages(session, firstBranchId)
  assert.deepEqual(branch.map(({ content }) => content), [
    '主问题',
    '主回答',
    withQuote('分支追问', '主回答', NOTE),
    '分支回答'
  ])
  assert.ok(!branch.some(({ content }) => content === NO_ANSWER_NOTE))
})

test('分支请求以主对话到分叉点为止的消息为精确前缀', () => {
  // Everything the main column has in common with a branch is exactly the bytes
  // a provider compares, so the inherited part must match message by message.
  for (const quote of [undefined, '主回答']) {
    let session = createSession()
    const main = session.mainThreadId
    session = append(session, main, message('u1', 'user', '主问题'))
    session = append(session, main, message('a1', 'assistant', '主回答'))
    const fork = forkThread(session, main, 'a1', 'quick', quote)
    // What the main column sent up to the fork point is the main thread's own
    // request at that moment.
    const forkPrefix = contextMessages(fork.session, main)
    session = fork.session
    const branch = fork.threadId
    // The main column keeps going after the fork; none of it reaches the branch.
    session = append(session, main, message('u2', 'user', '后续问题'))
    session = append(session, main, message('a2', 'assistant', '后续回答'))
    session = append(session, branch, message('b1', 'user', '分支追问'))

    assert.deepEqual(forkPrefix.map(({ content }) => content), ['主问题', '主回答'])
    const messages = contextMessages(session, branch)
    assert.ok(messages.length > forkPrefix.length)
    for (let at = 0; at < forkPrefix.length; at++)
      assert.deepEqual(messages[at], forkPrefix[at])
    // What makes it a branch comes last: the note (and the quote, if any).
    assert.equal(messages[2].content, withQuote('分支追问', quote, NOTE))
  }
})

test('分支的说明只挂在首问上，后面的提问只发原文', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))
  const fork = forkThread(session, main, 'a1', 'quick', '主回答')
  session = fork.session
  const branch = fork.threadId
  session = append(session, branch, message('b1', 'user', '分支追问'))
  session = append(session, branch, message('b2', 'assistant', '分支回答'))
  session = append(session, branch, message('b3', 'user', '再追问'))

  const messages = contextMessages(session, branch)
  assert.equal(messages[2].content, `${NOTE}\n\n针对这段：\n> 主回答\n\n分支追问`)
  assert.equal(messages[4].content, '再追问')
  // The note is not stored, so the reader still sees what they typed.
  assert.equal(session.nodes.b1.content, '分支追问')
  // The main column's own request never carries anything branch-specific.
  assert.ok(!contextMessages(session, main).some(({ content }) => content.includes(NOTE)))
})

test('分支第二轮请求里，带说明的首问逐字节不变', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))
  const fork = forkThread(session, main, 'a1', 'quick')
  session = fork.session
  const branch = fork.threadId
  session = append(session, branch, message('b1', 'user', '分支追问'))
  session = append(session, branch, message('b2', 'assistant', '分支回答'))
  const firstTurn = contextMessages(session, branch)

  session = append(session, branch, message('b3', 'user', '再追问'))
  const secondTurn = contextMessages(session, branch)
  // The whole old request is a prefix of the new one, first question included:
  // a note that drifted would break the cache for the rest of the branch.
  assert.deepEqual(secondTurn.slice(0, firstTurn.length), firstTurn)
  assert.deepEqual(secondTurn[2], firstTurn[2])
})

test('分支说明按实际发送的字节计入上下文大小', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))
  const fork = forkThread(session, main, 'a1', 'quick')
  session = append(fork.session, fork.threadId, message('b1', 'user', '分支追问'))

  const withNote = contextSize(session, fork.threadId)
  const without = contextSize(session, fork.threadId, 0, undefined, 0, { note: '' })
  assert.ok(withNote - without >= estimateTokens(NOTE), `${withNote} vs ${without}`)
  // A rewritten slot is costed as rewritten, not as the built-in note.
  const custom = '换个说法。'.repeat(40)
  assert.ok(
    contextSize(session, fork.threadId, 0, undefined, 0, { note: custom }) - without >=
      estimateTokens(custom)
  )
})

test('占位消息按它实际发送的文本计入上下文大小', () => {
  let session = createSession()
  const mainThreadId = session.mainThreadId
  session = append(session, mainThreadId, message('u1', 'user', '先问'))
  session = append(
    session,
    mainThreadId,
    message('failed', 'assistant', '  \n', { error: '请求失败' })
  )
  session = append(session, mainThreadId, message('u2', 'user', '再问'))

  const note = estimateTokens(NO_ANSWER_NOTE) + 4
  const sent = estimateTokens('先问') + 4 + note + estimateTokens('再问') + 4
  assert.equal(contextSize(session, mainThreadId), sent)
  // The size matches what the messages actually add up to, note included.
  assert.equal(
    contextSize(session, mainThreadId),
    contextMessages(session, mainThreadId).reduce(
      (total, { content }) => total + estimateTokens(content) + 4,
      0
    )
  )
})

test('重试以提问收尾的请求不补占位消息', () => {
  const { session, mainThreadId } = buildBranchTree()
  const retried = contextMessages(session, mainThreadId, 0, 'a2')
  assert.deepEqual(
    retried.map(({ role, content }) => [role, content]),
    [
      ['user', '主问题'],
      ['assistant', '主回答'],
      ['user', '后续问题']
    ]
  )
  assert.equal(retried.at(-1).role, 'user')
  assert.ok(!retried.some(({ content }) => content === NO_ANSWER_NOTE))

  // With a failed answer in the middle the note stays in the middle; the retried
  // request still ends on its question.
  let gap = createSession()
  const threadId = gap.mainThreadId
  gap = append(gap, threadId, message('g1', 'user', '先问'))
  gap = append(gap, threadId, message('g2', 'assistant', '', { error: '请求失败' }))
  gap = append(gap, threadId, message('g3', 'user', '再问'))
  gap = append(gap, threadId, message('g4', 'assistant', '再答'))
  const gapRetried = contextMessages(gap, threadId, 0, 'g4')
  assert.deepEqual(gapRetried.map(({ content }) => content), ['先问', NO_ANSWER_NOTE, '再问'])
  assert.equal(gapRetried.at(-1).role, 'user')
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

test('本机 Ollama 不知道模型长度时也要一个窗口，云端的仍然不给', () => {
  const local = 'http://localhost:11434'
  // Left without num_ctx, Ollama picks a tiny window and drops old turns.
  assert.equal(effectiveContextLimit(0, undefined, local), 32768)
  assert.equal(requestContextLimit(0, undefined, local), 32768)
  assert.equal(requestContextLimit(0, 0, local), 32768)
  // A shorter published length is still honoured, and a preset still wins.
  assert.equal(requestContextLimit(0, 8192, local), 8192)
  assert.equal(requestContextLimit(4096, undefined, local), 4096)
  // No local memory to protect on a cloud endpoint or an unknown address.
  assert.equal(effectiveContextLimit(0, undefined, 'https://ollama.com'), 0)
  assert.equal(requestContextLimit(0, undefined, 'https://ollama.com'), undefined)
  assert.equal(effectiveContextLimit(0, undefined, 'not a url'), 0)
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
  const reserve = promptReserve({})
  // The prompt alone is over a thousand tokens; a reserve of zero was the bug.
  assert.ok(reserve > 1000, `reserve=${reserve}`)
  assert.ok(promptReserve({ root: '/tmp/p' }) > reserve)

  // Four messages of 7 tokens: a budget of 20 holds three, so trimming must
  // happen, and it has to be charged after the prompt rather than before it.
  const limit = reserve + 20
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

test('附件随用户消息进入上下文，图片成本按面积计入裁剪预算', () => {
  const ref = {
    id: 'a'.repeat(64),
    kind: 'image',
    name: 'shot.png',
    mime: 'image/png',
    size: 1200,
    width: 800,
    height: 600
  }
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '看图', { attachments: [ref] }))
  const sent = contextMessages(session, main)
  assert.deepEqual(sent[0].attachments, [ref])
  // 800 × 600 / 750 = 640 tokens, on top of the four-token role overhead and
  // the typed text; the ring and the trimming both read this number.
  assert.equal(contextSize(session, main), 4 + estimateTokens('看图') + 640)

  // An image with no words is still a question worth sending.
  session = append(session, main, message('u2', 'user', '', { attachments: [ref] }))
  assert.deepEqual(contextMessages(session, main).at(-1), {
    role: 'user',
    content: '',
    attachments: [ref]
  })
})

test('没有附件的旧节点读出来和以前一样', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '旧提问'))
  session = append(session, main, message('a1', 'assistant', '旧回答'))
  const sent = contextMessages(session, main)
  assert.deepEqual(sent, [
    { role: 'user', content: '旧提问' },
    { role: 'assistant', content: '旧回答' }
  ])
  assert.equal(contextSize(session, main), estimateTokens('旧提问') + 4 + estimateTokens('旧回答') + 4)
  // A file written before attachments existed has no refs, so GC has nothing
  // to keep on its behalf.
  assert.deepEqual([...referencedAttachmentIds(session)], [])
})

test('只有流式节点的补丁才算「已定稿部分没变」', () => {
  const base = createSession()
  const asked = append(base, base.mainThreadId, message('u1', 'user', '问'))
  const answered = append(asked, base.mainThreadId, message('a1', 'assistant', '答'))
  const grown = patchNode(answered, 'a1', { content: '答，又一句' })

  assert.equal(onlyLiveChanged(answered, grown, 'a1'), true)
  assert.equal(onlyLiveChanged(answered, grown, 'u1'), false)
  assert.equal(onlyLiveChanged(answered, grown, undefined), false)
  assert.equal(onlyLiveChanged(answered, answered, 'a1'), true)
  assert.equal(onlyLiveChanged(null, grown, 'a1'), false)

  // Another node's patch is a change, even while one answer streams.
  assert.equal(onlyLiveChanged(answered, patchNode(answered, 'u1', { content: '改问' }), 'a1'), false)

  // Two patches between two renders: the record points at an intermediate map.
  const twice = patchNode(grown, 'a1', { content: '答，又一句，再一句' })
  assert.equal(onlyLiveChanged(grown, twice, 'a1'), true)
  assert.equal(onlyLiveChanged(answered, twice, 'a1'), false)

  // A session replaced without patchNode (usage recomputed, tools settled).
  assert.equal(onlyLiveChanged(grown, { ...grown, usage: { input: 1 } }, 'a1'), false)
  assert.equal(onlyLiveChanged(grown, { ...grown, nodes: { ...grown.nodes } }, 'a1'), false)

  // The record is kept beside the session, so a patch adds nothing to the file.
  assert.deepEqual(Object.keys(grown).sort(), Object.keys(answered).sort())
})

test('分支查找按线程表缓存，线程表变了才重建', () => {
  const base = createSession()
  const first = forkThread(base, base.mainThreadId, 'n1', undefined)
  const second = forkThread(first.session, base.mainThreadId, 'n1', undefined)

  const forks = threadsForkedAt(second.session, 'n1')
  assert.deepEqual(
    forks.map((thread) => thread.id),
    [first.threadId, second.threadId]
  )
  // Same thread table, same answer: every message asks on every store update.
  assert.equal(threadsForkedAt(second.session, 'n1'), forks)
  assert.deepEqual(threadsForkedAt(second.session, 'nothing'), [])

  const third = forkThread(second.session, base.mainThreadId, 'n1', undefined)
  assert.deepEqual(
    threadsForkedAt(third.session, 'n1').map((thread) => thread.id),
    [first.threadId, second.threadId, third.threadId]
  )

  // A copied table is a new table: rebuilt, same result.
  const copied = { ...third.session, threads: { ...third.session.threads } }
  assert.deepEqual(
    threadsForkedAt(copied, 'n1').map((thread) => thread.id),
    [first.threadId, second.threadId, third.threadId]
  )
})

test('锚点算法与旧算法拼出的消息逐字节相同', () => {
  const { session, mainThreadId, firstBranchId, nestedBranchId } = buildBranchTree()
  const before = legacyShape(session)

  for (const threadId of [mainThreadId, firstBranchId, nestedBranchId])
    assert.deepEqual(contextMessages(session, threadId), legacyContextMessages(before, threadId))

  // A retry cuts the same prefix on both sides.
  assert.deepEqual(
    contextMessages(session, firstBranchId, 0, 'b2'),
    legacyContextMessages(before, firstBranchId, 'b2')
  )
})

test('文档会话：根线程零消息，旁问只带自己的消息，首问用文档旁注', () => {
  let session = { ...createSession(), doc: { kind: 'file', projectId: 'p1', path: 'notes/a.md' } }
  const main = session.mainThreadId
  // The main thread is the document itself: it has no messages and is not sent.
  assert.deepEqual(contextMessages(session, main), [])

  const aside = forkDocThread(session, main, { kind: 'whole' }, 'quick')
  session = aside.session
  session = append(session, aside.threadId, message('d1', 'user', '整篇讲什么'))
  session = append(session, aside.threadId, message('d2', 'assistant', '讲的是……'))

  assert.deepEqual(session.threads[aside.threadId].anchor, {
    kind: 'doc',
    locator: { kind: 'whole' }
  })
  assert.deepEqual(inheritedNodes(session, aside.threadId), [])
  // Without a caller-supplied document note the first question is just the
  // question; the branch's note is never used for a document anchor.
  assert.deepEqual(contextMessages(session, aside.threadId).map(({ content }) => content), [
    '整篇讲什么',
    '讲的是……'
  ])
  const noted = contextMessages(session, aside.threadId, 0, undefined, 0, {
    documentNote: DOC_NOTE
  })
  assert.equal(noted[0].content, withQuote('整篇讲什么', undefined, DOC_NOTE))
  assert.ok(!noted[0].content.includes(NOTE))
})

test('正文锚点的线程继承父线程全部，旁问里再开的分支仍按分叉点', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))
  session = append(session, main, message('u2', 'user', '后续问题'))
  session = append(session, main, message('a2', 'assistant', '后续回答'))

  const aside = forkDocThread(session, main, { kind: 'whole' }, 'quick', '整篇')
  session = aside.session
  session = append(session, aside.threadId, message('d1', 'user', '整篇讲什么'))
  session = append(session, aside.threadId, message('d2', 'assistant', '讲的是……'))

  // A document anchor is not a message: the parent thread comes whole.
  assert.deepEqual(inheritedNodes(session, aside.threadId).map((node) => node.id), [
    'u1',
    'a1',
    'u2',
    'a2'
  ])

  const nested = forkThread(session, aside.threadId, 'd2', 'quick')
  session = nested.session
  session = append(session, nested.threadId, message('e1', 'user', '再追问'))

  // The branch inside the aside follows the old rule: the aside up to its last
  // answer, then the branch's own question with the branch note; the aside's own
  // first question keeps the document note.
  assert.deepEqual(
    contextMessages(session, nested.threadId, 0, undefined, 0, { documentNote: DOC_NOTE }).map(
      ({ content }) => content
    ),
    [
      '主问题',
      '主回答',
      '后续问题',
      '后续回答',
      withQuote('整篇讲什么', '整篇', DOC_NOTE),
      '讲的是……',
      withQuote('再追问', undefined, NOTE)
    ]
  )
  assert.deepEqual(
    threadsForkedAt(session, 'd2').map((thread) => thread.id),
    [nested.threadId]
  )
  // A document anchor forks from the text, not from a message.
  assert.deepEqual(threadsForkedAt(session, 'd1'), [])
})

/** A long markdown document: the outline fits where the whole text does not. */
function docText() {
  const lines = ['# 第一章 起点']
  for (let i = 1; i <= 120; i += 1)
    lines.push(`第一章第 ${i} 行：这一段写得很长，目的是让整篇正文放不进系统提示词。`)
  lines.push('## 1.1 梯度下降')
  for (let i = 1; i <= 120; i += 1)
    lines.push(`梯度下降第 ${i} 行：沿着负梯度方向走一步，步长由学习率决定。`)
  lines.push('## 1.2 学习率')
  for (let i = 1; i <= 120; i += 1)
    lines.push(`学习率第 ${i} 行：太大就震荡，太小就走得慢。`)
  return lines.join('\n')
}

/** A text locator only plans the window here; resolving it is another module. */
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

test('同一篇文档上的两条旁问拿到逐字节相同的系统提示词', () => {
  const text = docText()
  const first = planDocumentContext({
    title: '优化笔记',
    text,
    anchor: docLocator(160, 161, '沿着负梯度方向走一步'),
    base: 1000,
    limit: 4000
  })
  const second = planDocumentContext({
    title: '优化笔记',
    text,
    anchor: docLocator(260, 261, '太大就震荡'),
    base: 1000,
    limit: 4000
  })

  // The document is the shared prefix of every aside on it: the anchor moves,
  // the prompt does not.
  assert.equal(
    systemPromptFor({ document: first.section }),
    systemPromptFor({ document: second.section })
  )
  assert.match(systemPromptFor({ document: first.section }), /优化笔记/)
  assert.notDeepEqual(first.window, second.window)
})

test('文档旁问的首问带旁注、窗口和引文，后续轮次逐字节重放', () => {
  const text = docText()
  const quote = '沿着负梯度方向走一步'
  const anchor = docLocator(160, 161, quote)
  const plan = planDocumentContext({ title: '优化笔记', text, anchor, base: 1000, limit: 4000 })
  assert.equal(plan.section.mode, 'outline')
  assert.ok(plan.window)

  let session = { ...createSession(), doc: { kind: 'file', projectId: 'p1', path: 'notes/优化.md' } }
  const main = session.mainThreadId
  const aside = forkDocThread(session, main, anchor, 'quick', quote)
  session = aside.session
  session = append(session, aside.threadId, message('d1', 'user', '这句话什么意思'))
  const options = { note: NOTE, documentNote: DOC_NOTE, documentWindow: plan.window }
  const firstTurn = contextMessages(session, aside.threadId, 0, undefined, 0, options)

  // Three things ride on the first question and nowhere else: the note, the
  // nearby text, then the quote.
  assert.equal(firstTurn.length, 1)
  assert.equal(
    firstTurn[0].content,
    [
      DOC_NOTE,
      `正文第 ${plan.window.fromLine}–${plan.window.toLine} 行：\n${plan.window.text}`,
      `针对这段：\n> ${quote}`,
      '这句话什么意思'
    ].join('\n\n')
  )
  // A document aside speaks with its own note, never the branch's.
  assert.ok(!firstTurn[0].content.includes(NOTE))

  session = append(session, aside.threadId, message('d2', 'assistant', '意思是……'))
  session = append(session, aside.threadId, message('d3', 'user', '为什么'))
  const secondTurn = contextMessages(session, aside.threadId, 0, undefined, 0, options)
  // The window is planned from the same text and anchor every turn, so the old
  // request is a byte-identical prefix of the new one.
  assert.deepEqual(secondTurn.slice(0, firstTurn.length), firstTurn)
  assert.equal(secondTurn[1].content, '意思是……')
})

const docFile = (path) => ({ kind: 'file', projectId: 'p1', path })

/** Sets a thread's createdAt so "newest" is the test's choice, not the clock's. */
function at(session, threadId, createdAt) {
  return {
    ...session,
    threads: {
      ...session.threads,
      [threadId]: { ...session.threads[threadId], createdAt }
    }
  }
}

test('createDocumentSession：标题是文件名，根线程空，doc 就位', () => {
  const doc = docFile('notes/优化.md')
  const session = createDocumentSession(doc)
  assert.deepEqual(session.doc, doc)
  assert.equal(session.title, '优化')
  assert.equal(session.named, true)
  assert.deepEqual(session.nodes, {})
  const threads = Object.values(session.threads)
  assert.equal(threads.length, 1)
  assert.equal(threads[0].id, session.mainThreadId)
  assert.equal(threads[0].parentThreadId, null)
  assert.deepEqual(threads[0].nodeIds, [])

  // A plain conversation is neither a document nor pre-named.
  const plain = createSession('p1')
  assert.equal(plain.doc, undefined)
  assert.equal(plain.named, undefined)
})

test('blankDocumentSession：只有「文档 + 无消息 + 没有旁问」才算空', () => {
  const blank = createDocumentSession(docFile('notes/a.md'))
  assert.equal(blankDocumentSession(blank), true)

  // A plain conversation is always worth keeping, even before its first question.
  assert.equal(blankDocumentSession(createSession()), false)
  assert.equal(blankDocumentSession(createSession('p1')), false)

  const answered = append(blank, blank.mainThreadId, message('u1', 'user', '问'))
  assert.equal(blankDocumentSession(answered), false)

  // An aside with nothing in it is still something the reader made.
  const aside = forkDocThread(blank, blank.mainThreadId, { kind: 'whole' }, 'quick')
  assert.equal(blankDocumentSession(aside.session), false)
})

test('docAnchorOf：沿线程链取最后一个正文锚点，根线程没有', () => {
  let session = createDocumentSession(docFile('notes/a.md'))
  const main = session.mainThreadId
  assert.equal(docAnchorOf(session, main), undefined)

  const whole = forkDocThread(session, main, { kind: 'whole' }, 'quick')
  session = whole.session
  assert.deepEqual(docAnchorOf(session, whole.threadId), { kind: 'whole' })

  const passage = docLocator(1, 1, '一段')
  const aside = forkDocThread(session, main, passage, 'quick', '一段')
  session = aside.session
  assert.deepEqual(docAnchorOf(session, aside.threadId), passage)

  // A branch inside the aside keeps pointing at the passage it grew beside.
  const nested = forkThread(session, aside.threadId, 'answer-1', 'quick')
  session = nested.session
  assert.deepEqual(docAnchorOf(session, nested.threadId), passage)

  // A branch of the conversation itself has no document anchor.
  const plainBranch = forkThread(session, main, 'answer-2', 'quick')
  assert.equal(docAnchorOf(plainBranch.session, plainBranch.threadId), undefined)

  // The nearest (last) anchor wins when a chain has two.
  const inner = forkDocThread(session, aside.threadId, { kind: 'whole' }, 'quick')
  assert.deepEqual(docAnchorOf(inner.session, inner.threadId), { kind: 'whole' })
})

test('wholeAside / docComposerThreadId：只认根下的整篇旁问，多条取最新', () => {
  let session = createDocumentSession(docFile('notes/a.md'))
  const main = session.mainThreadId
  assert.equal(wholeAside(session), undefined)
  assert.equal(docComposerThreadId(session), main)

  // A passage aside is not the whole-document thread.
  const passage = forkDocThread(session, main, docLocator(1, 1, '一段'), 'quick')
  session = passage.session
  assert.equal(wholeAside(session), undefined)
  assert.equal(docComposerThreadId(session), main)

  const first = forkDocThread(session, main, { kind: 'whole' }, 'quick')
  session = at(first.session, first.threadId, 10)
  const second = forkDocThread(session, main, { kind: 'whole' }, 'quick')
  session = at(second.session, second.threadId, 20)
  // Old data may hold more than one; the newest is still the one being asked.
  assert.equal(wholeAside(session).id, second.threadId)
  assert.equal(docComposerThreadId(session), second.threadId)
  assert.equal(wholeAside(at(session, first.threadId, 30)).id, first.threadId)

  // A branch inside the whole aside is not a second whole aside.
  const nested = forkThread(session, second.threadId, 'a1', 'quick')
  session = nested.session
  assert.equal(wholeAside(session).id, second.threadId)

  // A whole anchor inside a passage aside is a branch of that aside, not the
  // composer's thread.
  const nestedWhole = forkDocThread(session, passage.threadId, { kind: 'whole' }, 'quick')
  assert.equal(wholeAside(nestedWhole.session).id, second.threadId)
})

test('文档会话的分支树：根行是文件名，且不标空分支', () => {
  const docSession = createDocumentSession(docFile('notes/优化.md'))
  const rows = threadOutline(docSession)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, '优化')
  assert.equal(rows[0].empty, false)

  const plain = threadOutline(createSession())
  assert.equal(plain[0].label, '主对话')
  assert.equal(plain[0].empty, true)
})
