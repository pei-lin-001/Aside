import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addUsage,
  appendNode,
  asidesForDoc,
  contextMessages,
  contextSize,
  createSession,
  depthOf,
  docAnchorOf,
  effectiveContextLimit,
  estimateTokens,
  forkDocThread,
  forkThread,
  inheritedNodes,
  isBlankBranch,
  parentFocus,
  questionBefore,
  removeThreads,
  threadSubtree,
  isEmptyConversation,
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
  trimCut,
  withQuote
} from '../src/renderer/src/session.ts'
import { referencedAttachmentIds } from '../src/shared/attachments.ts'
import { excerptText } from '../src/shared/docExcerpt.ts'
import { withQuotes } from '../src/shared/messageQuotes.ts'
import {
  branchNote,
  captureNote,
  docAsideNote,
  systemPromptFor
} from '../src/shared/prompts.ts'
import { planExcerpt, requestPlan } from '../src/renderer/src/documentContext.ts'
import { buildTextLocator } from '../src/renderer/src/anchor.ts'

/** The built-in note every branch's first question opens with. */
const NOTE = branchNote()

/** The note a document aside opens with. */
const DOC_NOTE = docAsideNote()

/** The note a framed-region aside opens with. */
const CAPTURE_NOTE = captureNote()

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

test('上下文裁剪的位置与请求实际保留下来的第一条一致', () => {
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

  // No budget, or one the whole history fits: nothing is dropped and the view
  // has no divider to show.
  assert.equal(trimCut(session, mainThreadId, 0), null)
  assert.equal(trimCut(session, mainThreadId, 100), null)

  const cut = trimCut(session, mainThreadId, 10)
  assert.deepEqual(cut, { droppedCount: 2, firstKeptNodeId: 'u2' })
  // The request starts at exactly the node the divider names.
  const sent = contextMessages(session, mainThreadId, 10)
  assert.equal(sent[0].content, 'CCCC')
  assert.equal(session.nodes[cut.firstKeptNodeId].content, sent[0].content)

  // A reserve is charged the same way by both: a prompt that leaves no room
  // moves the cut, and the view still names the request's first message.
  const reserved = trimCut(session, mainThreadId, 30, undefined, 20)
  const reservedSent = contextMessages(session, mainThreadId, 30, undefined, 20)
  if (reserved) {
    assert.equal(session.nodes[reserved.firstKeptNodeId].content, reservedSent[0].content)
  } else {
    assert.equal(reservedSent.length, 4)
  }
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

  // Connectors: a row keeps a stem per ancestor that still has a later sibling,
  // and draws └ only when it is the last of its own siblings. Root rows have no
  // ancestor cells at all.
  assert.deepEqual(
    rows.map((row) => [row.id, row.guides, row.last]),
    [
      [mainThreadId, [], true],
      [firstBranchId, [], false],
      [nestedBranchId, [true], true],
      [blank.threadId, [true, false], true],
      [sibling.threadId, [], true]
    ]
  )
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
  // An orphan starts its own tree: no ancestors to continue, so it is a root.
  assert.deepEqual(rows.at(-1).guides, [])
  assert.equal(rows.at(-1).last, true)
})

test('分支树的连线：深层、兄弟与闭合子树之后开的分支', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '问'))
  session = append(session, main, message('a1', 'assistant', '答'))

  const a = forkThread(session, main, 'a1', 'quick')
  session = a.session
  const a1 = forkThread(session, a.threadId, 'a1', 'quick')
  session = a1.session
  const a1a = forkThread(session, a1.threadId, 'a1', 'quick')
  session = a1a.session

  // A second child of A1, forked once A1a's branch had already closed.
  const a1b = forkThread(session, a1.threadId, 'a1', 'quick')
  session = a1b.session
  // A second child of A, and a thread of the root, both forked after the deep
  // subtree was complete: none of its closed columns may run under them.
  const a2 = forkThread(session, a.threadId, 'a1', 'quick')
  session = a2.session
  const b = forkThread(session, main, 'a1', 'quick')
  session = b.session

  const rows = threadOutline(session)
  assert.deepEqual(
    rows.map((row) => [row.id, row.depth, row.guides, row.last]),
    [
      [main, 0, [], true],
      [a.threadId, 1, [], false],
      [a1.threadId, 2, [true], false],
      [a1a.threadId, 3, [true, true], false],
      [a1b.threadId, 3, [true, true], true],
      [a2.threadId, 2, [true], true],
      [b.threadId, 1, [], true]
    ]
  )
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

test('引用随用户提问进入上下文，成本按同一段文字计入', () => {
  let session = createSession()
  const main = session.mainThreadId
  const locator = {
    kind: 'text',
    start: 0,
    end: 2,
    lineStart: 1,
    lineEnd: 1,
    text: '原文',
    before: '',
    after: '',
    docHash: 'h'
  }
  const quote = {
    doc: { kind: 'file', projectId: 'p1', path: 'notes/a.md' },
    locator,
    text: '$x^2$ 的导数'
  }
  session = append(session, main, message('u1', 'user', '这里怎么推的？', { quotes: [quote] }))

  const question = withQuotes('这里怎么推的？', [quote])
  assert.deepEqual(contextMessages(session, main), [{ role: 'user', content: question }])
  // The stored message stays the reader's own words; the file reference is
  // added on the way out, exactly where it is priced.
  assert.equal(session.nodes.u1.content, '这里怎么推的？')
  assert.equal(contextSize(session, main), estimateTokens(question) + 4)

  // A question that is only a passage still travels; the model has to see it.
  session = append(session, main, message('u2', 'user', '', { quotes: [quote] }))
  assert.deepEqual(contextMessages(session, main).at(-1), {
    role: 'user',
    content: withQuotes('', [quote])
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

test('文件旁问的 after 把父线程截在创建那一刻', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))
  session = append(session, main, message('u2', 'user', '后来的问题'))
  session = append(session, main, message('a2', 'assistant', '后来的回答'))

  const aside = forkDocThread(
    session,
    main,
    { doc: docFile('notes/a.md'), locator: { kind: 'whole' }, after: 'a1' },
    'quick',
    { quote: '整篇' }
  )
  session = aside.session
  session = append(session, aside.threadId, message('d1', 'user', '这一段什么意思'))

  // Only what was in the main column when the aside was opened travels with it;
  // the main column growing afterwards cannot change its prefix.
  assert.deepEqual(inheritedNodes(session, aside.threadId).map((node) => node.id), ['u1', 'a1'])
  assert.deepEqual(
    contextMessages(session, aside.threadId, 0, undefined, 0, {
      documentNote: DOC_NOTE
    }).map(({ content }) => content),
    ['主问题', '主回答', withQuote('这一段什么意思', '整篇', DOC_NOTE)]
  )

  // A branch inside the file aside speaks with the branch note; the aside's own
  // first question keeps the file note.
  session = append(session, aside.threadId, message('d2', 'assistant', '意思是……'))
  const nested = forkThread(session, aside.threadId, 'd2', 'quick')
  session = nested.session
  session = append(session, nested.threadId, message('e1', 'user', '再追问'))
  assert.deepEqual(
    contextMessages(session, nested.threadId, 0, undefined, 0, {
      note: NOTE,
      documentNote: DOC_NOTE
    }).map(({ content }) => content),
    [
      '主问题',
      '主回答',
      withQuote('这一段什么意思', '整篇', DOC_NOTE),
      '意思是……',
      withQuote('再追问', undefined, NOTE)
    ]
  )
})

test('after: null 的旁问什么都不继承，旧锚点没有 after 则整个继承', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))

  // The parent was empty when this one was created.
  const fresh = forkDocThread(
    session,
    main,
    { doc: docFile('notes/a.md'), locator: { kind: 'whole' }, after: null },
    'quick'
  )
  session = append(fresh.session, fresh.threadId, message('d1', 'user', '这是什么'))
  assert.deepEqual(inheritedNodes(session, fresh.threadId), [])

  // A file written before `after` existed: the parent comes whole.
  const old = forkDocThread(
    session,
    main,
    { doc: docFile('notes/b.md'), locator: { kind: 'whole' } },
    'quick'
  )
  session = old.session
  assert.deepEqual(inheritedNodes(session, old.threadId).map((node) => node.id), ['u1', 'a1'])
})

test('文件旁问的首问带旁注、文件和引文，第二轮逐字节重放', () => {
  const text = '# 优化笔记\n\n第一步：沿着负梯度方向走一步。\n'
  const quote = '沿着负梯度方向走一步'
  const start = text.indexOf(quote)
  const locator = buildTextLocator({ text, start, end: start + quote.length, docHash: 'hash' })
  const excerpt = planExcerpt({ title: 'notes/优化.md', text, locator })
  assert.equal(excerpt.mode, 'whole')

  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))
  const aside = forkDocThread(
    session,
    main,
    { doc: docFile('notes/优化.md'), locator, after: 'a1' },
    'quick',
    { quote, excerpt }
  )
  session = aside.session
  session = append(session, aside.threadId, message('d1', 'user', '这句话什么意思'))

  const options = { note: NOTE, documentNote: DOC_NOTE }
  const firstTurn = contextMessages(session, aside.threadId, 0, undefined, 0, options)
  assert.equal(firstTurn.length, 3)
  // Three things ride on the first question and nowhere else: the aside's note,
  // the file text, then the quote. The branch's own note never replaces them.
  assert.equal(
    firstTurn[2].content,
    [
      DOC_NOTE,
      `文件：notes/优化.md\n${text}`,
      `针对这段：\n> ${quote}`,
      '这句话什么意思'
    ].join('\n\n')
  )
  assert.ok(!firstTurn[2].content.includes(NOTE))

  session = append(session, aside.threadId, message('d2', 'assistant', '意思是……'))
  session = append(session, aside.threadId, message('d3', 'user', '为什么'))
  const secondTurn = contextMessages(session, aside.threadId, 0, undefined, 0, options)
  // The excerpt is stored on the thread, never replanned, so the old request is
  // a byte-identical prefix of the new one.
  assert.deepEqual(secondTurn.slice(0, firstTurn.length), firstTurn)
})

test('摘录计入上下文大小，和真正发送的字节同一份量', () => {
  const text = '# 笔记\n\n' + '这一段写得比较长，目的是让摘录真的花掉一些 token。'.repeat(40)
  const quote = '这一段写得比较长'
  const start = text.indexOf(quote)
  const locator = buildTextLocator({ text, start, end: start + quote.length, docHash: 'hash' })
  const excerpt = planExcerpt({ title: 'notes/a.md', text, locator })
  assert.ok(excerpt, '这段文字应该能规划出摘录')

  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  const aside = forkDocThread(
    session,
    main,
    { doc: docFile('notes/a.md'), locator, after: 'u1' },
    'quick',
    { quote, excerpt }
  )
  session = append(aside.session, aside.threadId, message('d1', 'user', '什么意思'))

  const options = { note: NOTE, documentNote: DOC_NOTE }
  const withFile = contextSize(session, aside.threadId, 0, undefined, 0, options)
  const thread = session.threads[aside.threadId]
  const without = contextSize(
    { ...session, threads: { ...session.threads, [aside.threadId]: { ...thread, excerpt: undefined } } },
    aside.threadId,
    0,
    undefined,
    0,
    options
  )
  assert.ok(withFile > without, '摘录没有计入上下文大小')
  assert.ok(withFile - without >= estimateTokens(excerpt.text))
})

test('forkDocThread 存下 doc、locator、after 与 excerpt', () => {
  const doc = docFile('notes/a.md')
  const locator = docLocator(12, 13, '原文')
  const excerpt = { title: 'notes/a.md', text: '原文', mode: 'lines', fromLine: 12, toLine: 13 }
  const session = createSession()
  const { session: next, threadId } = forkDocThread(
    session,
    session.mainThreadId,
    { doc, locator, after: null },
    'quick',
    { quote: '原文', excerpt }
  )
  const thread = next.threads[threadId]
  assert.deepEqual(thread.anchor, { kind: 'doc', doc, locator, after: null })
  assert.equal(thread.quote, '原文')
  assert.equal(thread.excerpt, excerpt)
  assert.equal(next.mainThreadId, session.mainThreadId)
})

test('docAnchorOf：沿线程链取最后一个文件锚点，返回整份锚点', () => {
  let session = createSession()
  const main = session.mainThreadId
  assert.equal(docAnchorOf(session, main), undefined)

  const wholeDoc = docFile('notes/a.md')
  const whole = forkDocThread(
    session,
    main,
    { doc: wholeDoc, locator: { kind: 'whole' }, after: null },
    'quick'
  )
  session = whole.session
  assert.deepEqual(docAnchorOf(session, whole.threadId), {
    kind: 'doc',
    doc: wholeDoc,
    locator: { kind: 'whole' },
    after: null
  })

  const passage = docLocator(1, 1, '一段')
  const otherDoc = docFile('notes/b.md')
  const aside = forkDocThread(
    session,
    main,
    { doc: otherDoc, locator: passage, after: null },
    'quick',
    { quote: '一段' }
  )
  session = aside.session
  assert.deepEqual(docAnchorOf(session, aside.threadId), {
    kind: 'doc',
    doc: otherDoc,
    locator: passage,
    after: null
  })

  // A branch inside the aside keeps pointing at the passage it grew beside.
  const nested = forkThread(session, aside.threadId, 'answer-1', 'quick')
  session = nested.session
  assert.deepEqual(docAnchorOf(session, nested.threadId), {
    kind: 'doc',
    doc: otherDoc,
    locator: passage,
    after: null
  })

  // A branch of the conversation itself has no file anchor.
  const plainBranch = forkThread(session, main, 'answer-2', 'quick')
  assert.equal(docAnchorOf(plainBranch.session, plainBranch.threadId), undefined)
})

test('asidesForDoc 只给那份文件的旁问，含其内的分支', () => {
  const firstDoc = docFile('notes/a.md')
  const otherDoc = docFile('notes/b.md')
  let session = createSession()
  const main = session.mainThreadId

  const first = forkDocThread(
    session,
    main,
    { doc: firstDoc, locator: docLocator(10, 10, '开头'), after: null },
    'quick',
    { quote: '开头' }
  )
  session = first.session
  const other = forkDocThread(
    session,
    main,
    { doc: otherDoc, locator: docLocator(20, 20, '别的'), after: null },
    'quick',
    { quote: '别的' }
  )
  session = other.session
  const nested = forkThread(session, first.threadId, 'answer-a', 'quick')
  session = nested.session
  const whole = forkDocThread(
    session,
    main,
    { doc: firstDoc, locator: { kind: 'whole' }, after: null },
    'quick',
    { quote: '整篇' }
  )
  session = whole.session

  const onFirst = asidesForDoc(session, firstDoc).map((thread) => thread.id)
  assert.equal(onFirst.length, 3)
  assert.deepEqual(new Set(onFirst), new Set([first.threadId, nested.threadId, whole.threadId]))
  // A whole-file aside has no position and comes last.
  assert.equal(onFirst.at(-1), whole.threadId)
  // The other file's aside is not drawn on this one, and the root never counts.
  assert.deepEqual(asidesForDoc(session, otherDoc).map((thread) => thread.id), [other.threadId])
  assert.deepEqual(asidesForDoc(createSession(), firstDoc), [])
})

test('threadLabel：还没有提问时先取引文的第一行', () => {
  let session = createSession()
  const aside = forkDocThread(
    session,
    session.mainThreadId,
    { doc: docFile('notes/a.md'), locator: { kind: 'whole' }, after: null },
    'quick',
    { quote: '第一行引文\n第二行引文' }
  )
  session = aside.session
  assert.equal(threadLabel(session, session.threads[aside.threadId]), '第一行引文')

  const empty = forkThread(session, session.mainThreadId, 'no-such-node', 'quick')
  assert.equal(threadLabel(empty.session, empty.session.threads[empty.threadId]), '新分支')
})

test('文件进首问，不进系统提示词', () => {
  const prompt = systemPromptFor({ root: '/tmp/project' })
  // The prompt is one conversation's shared prefix; only the first question of
  // an aside carries the file, after the inherited history.
  assert.ok(!prompt.includes('一段独一无二的原文'))
  assert.equal(
    withQuote(
      '什么问题',
      '引文',
      DOC_NOTE,
      { title: 'notes/a.md', text: '一段独一无二的原文', mode: 'whole' }
    ),
    [
      DOC_NOTE,
      excerptText({ title: 'notes/a.md', text: '一段独一无二的原文', mode: 'whole' }),
      '针对这段：\n> 引文',
      '什么问题'
    ].join('\n\n')
  )
  // The two threads of one conversation price the same fixed cost.
  const main = requestPlan({ root: '/tmp/project' })
  const aside = requestPlan({ root: '/tmp/project' })
  assert.equal(main.base, aside.base)
  assert.equal(main.reserve, aside.reserve)
  assert.deepEqual(main.options, aside.options)
})

/** A PDF text locator: page text offsets are not read by the walk. */
function pdfTextLocator(page = 3) {
  return {
    kind: 'pdfText',
    page,
    start: 0,
    end: 2,
    lineStart: 1,
    lineEnd: 1,
    text: '原文',
    before: '',
    after: '',
    docHash: 'hash'
  }
}

const PDF_REGION = {
  kind: 'pdfRegion',
  page: 4,
  rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  docHash: 'hash'
}

const IMAGE_REGION = {
  kind: 'imageRegion',
  rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  docHash: 'hash'
}

const CAPTURE = {
  id: 'c'.repeat(64),
  kind: 'image',
  name: 'paper-p4.png',
  mime: 'image/png',
  size: 900,
  width: 120,
  height: 80
}

test('walk 按 locator kind 选文件旁注或截图旁注', () => {
  for (const [locator, note] of [
    [pdfTextLocator(), DOC_NOTE],
    [PDF_REGION, CAPTURE_NOTE],
    [IMAGE_REGION, CAPTURE_NOTE]
  ]) {
    let session = createSession()
    const main = session.mainThreadId
    session = append(session, main, message('u1', 'user', '主问题'))
    session = append(session, main, message('a1', 'assistant', '主回答'))
    const aside = forkDocThread(
      session,
      main,
      { doc: docFile('papers/a.pdf'), locator, after: 'a1' },
      'quick'
    )
    session = aside.session
    session = append(session, aside.threadId, message('d1', 'user', '这一块是什么'))

    assert.deepEqual(
      contextMessages(session, aside.threadId, 0, undefined, 0, {
        note: NOTE,
        documentNote: DOC_NOTE,
        captureNote: CAPTURE_NOTE
      }).map(({ content }) => content),
      ['主问题', '主回答', withQuote('这一块是什么', undefined, note)],
      locator.kind
    )
  }
})

test('forkDocThread 的 extras 收下 quote、excerpt 与 capture', () => {
  const session = createSession()
  const excerpt = { title: 'papers/a.pdf', text: '原文', mode: 'whole', page: 4 }
  const { session: next, threadId } = forkDocThread(
    session,
    session.mainThreadId,
    { doc: docFile('papers/a.pdf'), locator: PDF_REGION, after: null },
    'quick',
    { quote: '一段引文', excerpt, capture: CAPTURE }
  )
  const thread = next.threads[threadId]
  assert.equal(thread.quote, '一段引文')
  assert.deepEqual(thread.excerpt, excerpt)
  assert.deepEqual(thread.capture, CAPTURE)
})

test('threadLabel：没有引文时，PDF 截图给页号，图片截图给框选', () => {
  let session = createSession()
  const pdf = forkDocThread(
    session,
    session.mainThreadId,
    { doc: docFile('papers/a.pdf'), locator: PDF_REGION, after: null },
    'quick',
    { capture: CAPTURE }
  )
  session = pdf.session
  assert.equal(threadLabel(session, session.threads[pdf.threadId]), '第 4 页')

  const image = forkDocThread(
    session,
    session.mainThreadId,
    { doc: docFile('shots/a.png'), locator: IMAGE_REGION, after: null },
    'quick',
    { capture: CAPTURE }
  )
  session = image.session
  assert.equal(threadLabel(session, session.threads[image.threadId]), '框选')

  // A capture-less empty aside still reads as 新分支.
  const empty = forkDocThread(
    session,
    session.mainThreadId,
    { doc: docFile('papers/a.pdf'), locator: PDF_REGION, after: null },
    'quick'
  )
  session = empty.session
  assert.equal(threadLabel(session, session.threads[empty.threadId]), '新分支')
})

test('只有图没有字的首问不留末尾空行，附件照常跟着', () => {
  assert.equal(withQuote('', undefined, CAPTURE_NOTE), CAPTURE_NOTE)
  assert.equal(withQuote('', '引文'), '针对这段：\n> 引文')
  assert.equal(
    withQuote('', undefined, CAPTURE_NOTE, {
      title: 'papers/a.pdf',
      text: '原文',
      mode: 'whole',
      page: 4
    }),
    [CAPTURE_NOTE, '文件：papers/a.pdf\n第 4 页：\n原文'].join('\n\n')
  )

  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  const aside = forkDocThread(
    session,
    main,
    { doc: docFile('papers/a.pdf'), locator: PDF_REGION, after: 'u1' },
    'quick',
    { capture: CAPTURE }
  )
  session = aside.session
  session = append(
    session,
    aside.threadId,
    message('d1', 'user', '', { attachments: [CAPTURE] })
  )

  const messages = contextMessages(session, aside.threadId, 0, undefined, 0, {
    note: NOTE,
    documentNote: DOC_NOTE,
    captureNote: CAPTURE_NOTE
  })
  assert.deepEqual(messages.at(-1), {
    role: 'user',
    content: CAPTURE_NOTE,
    attachments: [CAPTURE]
  })
  // The same call twice is the same bytes: no clock, no planning.
  assert.deepEqual(
    contextMessages(session, aside.threadId, 0, undefined, 0, {
      note: NOTE,
      documentNote: DOC_NOTE,
      captureNote: CAPTURE_NOTE
    }),
    messages
  )
})

test('对话：没有消息、旁支、笔记、草稿和附件才算空', () => {
  const fresh = createSession()
  assert.equal(isEmptyConversation(fresh), true)
  assert.equal(isEmptyConversation(fresh, { notes: 0 }), true)

  // Notes and a draft live outside the session file but are the reader's work.
  assert.equal(isEmptyConversation(fresh, { notes: 1 }), false)
  assert.equal(isEmptyConversation(fresh, { draft: true }), false)

  // A question is content, whether it has words or only an attachment.
  const asked = append(fresh, fresh.mainThreadId, message('u1', 'user', '问题'))
  assert.equal(isEmptyConversation(asked), false)
  const attached = append(
    fresh,
    fresh.mainThreadId,
    message('u2', 'user', '', {
      attachments: [{ id: 'a1', kind: 'image', name: 'a.png', mime: 'image/png', size: 1 }]
    })
  )
  assert.equal(isEmptyConversation(attached), false)

  // An aside with nothing asked yet is still a thread to lose.
  const aside = forkThread(fresh, fresh.mainThreadId, 'u1', 'quick')
  assert.equal(isEmptyConversation(aside.session), false)

  // Any thread beside the main one is a branch, even a hand-edited one.
  const stray = {
    ...fresh,
    threads: {
      ...fresh.threads,
      other: { ...fresh.threads[fresh.mainThreadId], id: 'other' }
    }
  }
  assert.equal(isEmptyConversation(stray), false)
})

test('空分支：没提问、没引文、没材料，也不算任何分支的父级', () => {
  let session = createSession()
  const main = session.mainThreadId
  session = append(session, main, message('u1', 'user', '主问题'))
  session = append(session, main, message('a1', 'assistant', '主回答'))

  const opened = forkThread(session, main, 'a1', 'quick')
  session = opened.session
  // A branch opened and not typed in exists only as an input box.
  assert.equal(isBlankBranch(session, session.threads[opened.threadId]), true)
  assert.equal(isBlankBranch(session, session.threads[main]), false)

  // A quoted branch keeps its material, so it is not blank.
  const quoted = forkThread(session, main, 'a1', 'quick', '选中的一段')
  assert.equal(isBlankBranch(quoted.session, quoted.session.threads[quoted.threadId]), false)

  // A child keeps its parent on the tree even when the parent holds nothing.
  const child = forkThread(session, opened.threadId, 'a1', 'quick')
  assert.equal(isBlankBranch(child.session, child.session.threads[opened.threadId]), false)
})

test('删除分支带走它的子树，不碰对话自己的消息', () => {
  const { session, mainThreadId, firstBranchId, nestedBranchId } = buildBranchTree()
  const ids = threadSubtree(session, firstBranchId)
  assert.deepEqual(ids, [firstBranchId, nestedBranchId])
  // The main thread is never part of a subtree, even when asked for.
  assert.deepEqual(threadSubtree(session, mainThreadId), [])

  const next = removeThreads(session, ids)
  assert.equal(next.threads[firstBranchId], undefined)
  assert.equal(next.threads[nestedBranchId], undefined)
  assert.ok(next.threads[mainThreadId])
  // The branches' own messages go with them; the conversation's stay.
  assert.equal(next.nodes.b1, undefined)
  assert.equal(next.nodes.u1?.content, '主问题')
})

test('删掉正在看的分支，右栏回到它的上一层', () => {
  const { session, mainThreadId, firstBranchId, nestedBranchId } = buildBranchTree()
  // A branch of the main conversation goes back to the conversation itself.
  assert.equal(parentFocus(session, firstBranchId), null)
  // A branch of a branch goes back to that branch.
  assert.equal(parentFocus(session, nestedBranchId), firstBranchId)
  assert.equal(parentFocus(session, mainThreadId), null)
})

test('questionBefore：回答在它自己的线程里的上一问', () => {
  const { session, firstBranchId, nestedBranchId } = buildBranchTree()
  assert.equal(questionBefore(session, 'b2'), '分支追问')
  assert.equal(questionBefore(session, 'a2'), '后续问题')
  // A question has no question before it in its place.
  assert.equal(questionBefore(session, 'b1'), '')
  assert.equal(questionBefore(session, 'missing'), '')
  assert.ok(session.threads[nestedBranchId])
})
