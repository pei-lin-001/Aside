import assert from 'node:assert/strict'
import test from 'node:test'

import {
  INTERRUPTED_NOTE,
  addUsage,
  appendNode,
  capEndpoint,
  contextMessages,
  contextSize,
  createSession,
  effectiveContextLimit,
  estimateTokens,
  forkThread,
  patchNode,
  requestContextLimit,
  resetAnswer,
  roundJoiner,
  settleStoppedTools,
  startupCandidates,
  totalUsage,
  withQuote
} from '../src/renderer/src/session.ts'
import { branchNote } from '../src/shared/prompts.ts'
import { stoppedRound } from '../src/main/turn.ts'

/** The built-in note every branch's first question opens with. */
const NOTE = branchNote()

const node = (id, role, content, extra = {}) => ({ id, role, content, createdAt: 1, ...extra })

const read = (id, path, output) => [
  {
    role: 'assistant',
    content: '先看看',
    toolCalls: [{ id, name: 'read', args: `{"path": "${path}",  "limit":10}` }]
  },
  { role: 'tool', toolCallId: id, name: 'read', content: output }
]

function mainWith(...nodes) {
  let session = createSession()
  for (const item of nodes) session = appendNode(session, session.mainThreadId, item)
  return session
}

test('有 wire 的回答按原样展开，tool_call 的 args 逐字节不变', () => {
  const wire = [...read('c1', 'a.md', '内容'), { role: 'assistant', content: '读完了' }]
  const session = mainWith(
    node('u1', 'user', '看看 a.md'),
    node('a1', 'assistant', '先看看\n\n读完了', { wire }),
    node('u2', 'user', '再问')
  )
  const messages = contextMessages(session, session.mainThreadId)
  assert.deepEqual(messages, [{ role: 'user', content: '看看 a.md' }, ...wire, { role: 'user', content: '再问' }])
  // The odd spacing inside the arguments is the proof: no re-serialising.
  assert.equal(messages[1].toolCalls[0].args, '{"path": "a.md",  "limit":10}')
})

test('wire 以工具结果结尾时补一条收尾，协议交替保持合法', () => {
  const session = mainWith(
    node('u1', 'user', '看'),
    node('a1', 'assistant', '先看看', { wire: read('c1', 'a.md', '内容'), error: '已停止生成' }),
    node('u2', 'user', '继续')
  )
  const messages = contextMessages(session, session.mainThreadId)
  assert.deepEqual(
    messages.map((message) => message.role),
    ['user', 'assistant', 'tool', 'assistant', 'user']
  )
  assert.equal(messages[3].content, INTERRUPTED_NOTE)
  assert.equal(messages[3].toolCalls, undefined)
})

test('没有 wire 的旧节点退回 content；内容为空但有 wire 的节点仍保留', () => {
  const session = mainWith(
    node('u1', 'user', '问'),
    node('a1', 'assistant', '旧回答'),
    node('u2', 'user', '再问'),
    node('a2', 'assistant', '', { wire: read('c1', 'a.md', 'x'), error: 'boom' }),
    node('u3', 'user', '第三问'),
    node('a3', 'assistant', '  ', { error: 'boom' })
  )
  const messages = contextMessages(session, session.mainThreadId)
  assert.deepEqual(messages.slice(0, 3), [
    { role: 'user', content: '问' },
    { role: 'assistant', content: '旧回答' },
    { role: 'user', content: '再问' }
  ])
  assert.equal(messages[3].toolCalls[0].id, 'c1')
  assert.equal(messages.at(-1).content, '第三问')
})

test('wire 的内容和工具参数计入成本，换算的是 wire 而不是界面文字', () => {
  const big = 'x'.repeat(4000)
  const plain = mainWith(node('u1', 'user', '问'), node('a1', 'assistant', '答'))
  const withWire = mainWith(
    node('u1', 'user', '问'),
    node('a1', 'assistant', '答', {
      wire: [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c', name: 'read', args: JSON.stringify({ path: big }) }]
        },
        { role: 'tool', toolCallId: 'c', name: 'read', content: big },
        { role: 'assistant', content: '答' }
      ]
    })
  )
  const base = contextSize(plain, plain.mainThreadId)
  const heavy = contextSize(withWire, withWire.mainThreadId)
  assert.ok(heavy - base >= estimateTokens(big) * 2, `${heavy} vs ${base}`)
})

test('分支引文只加在该分支第一条提问前，不改存储内容', () => {
  let session = mainWith(node('u1', 'user', '主问题'), node('a1', 'assistant', '主回答：x 成立'))
  const fork = forkThread(session, session.mainThreadId, 'a1', 'quick', '第一行\n第二行')
  session = appendNode(fork.session, fork.threadId, node('b1', 'user', '这里为什么成立？'))
  session = appendNode(session, fork.threadId, node('b2', 'assistant', '因为…'))
  session = appendNode(session, fork.threadId, node('b3', 'user', '再追问'))

  const messages = contextMessages(session, fork.threadId)
  assert.equal(messages[0].content, '主问题')
  assert.equal(
    messages[2].content,
    `${NOTE}\n\n针对这段：\n> 第一行\n> 第二行\n\n这里为什么成立？`
  )
  assert.equal(messages[4].content, '再追问')
  assert.equal(session.nodes.b1.content, '这里为什么成立？')
  // Same input, same bytes: the cache prefix cannot drift.
  assert.deepEqual(contextMessages(session, fork.threadId), messages)

  // Without a quote the note still rides on the first question; the main
  // thread gets neither, and neither gets anything when there is no note.
  assert.equal(withQuote('问', undefined, NOTE), `${NOTE}\n\n问`)
  assert.equal(withQuote('问', undefined), '问')
  assert.equal(contextMessages(session, session.mainThreadId)[0].content, '主问题')
})

test('带引文的首问成本计入预算', () => {
  let session = mainWith(node('u1', 'user', '问'), node('a1', 'assistant', '答'))
  const fork = forkThread(session, session.mainThreadId, 'a1', 'quick', '很长的引文'.repeat(20))
  session = appendNode(fork.session, fork.threadId, node('b1', 'user', '追问'))
  const plain = mainWith(node('u1', 'user', '问'), node('a1', 'assistant', '答'), node('b1', 'user', '追问'))
  assert.ok(
    contextSize(session, fork.threadId) - contextSize(plain, plain.mainThreadId) >=
      estimateTokens('很长的引文'.repeat(20))
  )
})

test('滞回裁剪：裁剪点只在越界时移动，前缀在两次移动之间保持不变', () => {
  const budget = 140
  // 40 characters = 10 tokens, +4 per message: 14 tokens each.
  const text = (n) => `${String(n).padStart(3, '0')}`.padEnd(40, 'x')
  let session = createSession()
  const main = session.mainThreadId
  let previous = []
  let previousSize = 0
  let moved = 0
  for (let turn = 0; turn < 40; turn++) {
    session = appendNode(session, main, node(`u${turn}`, 'user', text(turn * 2)))
    session = appendNode(session, main, node(`a${turn}`, 'assistant', text(turn * 2 + 1)))
    const kept = contextMessages(session, main, budget)
    const size = contextSize(session, main, budget)
    assert.equal(kept[0].role, 'user', `turn ${turn}`)
    assert.ok(size <= budget, `turn ${turn}`)
    if (previous.length) {
      // What the old cut would have cost with this turn's pair added.
      const stale = previousSize + 28
      if (kept[0].content !== previous[0].content) {
        moved += 1
        assert.ok(stale > budget, `turn ${turn} moved without overflowing`)
        assert.ok(size <= budget * 0.6 + 28, `turn ${turn} did not fall back far enough`)
      } else {
        // No move: the old request is an exact prefix of the new one.
        assert.ok(stale <= budget, `turn ${turn} overflowed without moving`)
        assert.deepEqual(kept.slice(0, previous.length), previous)
      }
    }
    previous = kept
    previousSize = size
  }
  // 80 messages through a 10-message window that resets to ~6: far fewer moves
  // than turns (the naive scheme moves on every turn once full).
  assert.ok(moved >= 5, `moved=${moved}`)
  assert.ok(moved <= 14, `moved=${moved}`)
  // A different turn count over the same history lands on the same cut.
  const again = contextMessages(session, main, budget)
  assert.deepEqual(again, previous)
})

test('滞回裁剪落点离开预算时回到 60% 以内，最新一条始终保留', () => {
  let session = createSession()
  const main = session.mainThreadId
  for (let turn = 0; turn < 6; turn++) {
    session = appendNode(session, main, node(`u${turn}`, 'user', 'x'.repeat(40)))
    session = appendNode(session, main, node(`a${turn}`, 'assistant', 'y'.repeat(40)))
  }
  // 12 messages of 14 tokens. The 100-token budget is crossed at message 8;
  // the cut then falls to <= 60 tokens: the last 4 messages.
  const kept = contextMessages(session, main, 100)
  assert.equal(kept[0].role, 'user')
  assert.ok(contextSize(session, main, 100) <= 100)
  assert.equal(kept.at(-1).content, 'y'.repeat(40))
  // Even a budget smaller than one message keeps the newest question.
  const tiny = contextMessages(session, main, 1)
  assert.equal(tiny[0].role, 'user')
  assert.equal(tiny.at(-1).content, 'y'.repeat(40))
})

test('裁剪按节点整段丢弃：工具调用和它的结果不会只剩一半', () => {
  const turn = (n) => [
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        { id: `c${n}a`, name: 'read', args: '{"path":"a.md"}' },
        { id: `c${n}b`, name: 'grep', args: '{"pattern":"x"}' }
      ]
    },
    { role: 'tool', toolCallId: `c${n}a`, name: 'read', content: 'x'.repeat(400) },
    { role: 'tool', toolCallId: `c${n}b`, name: 'grep', content: 'y'.repeat(400) },
    { role: 'assistant', content: `答${n}` }
  ]
  let session = createSession()
  const main = session.mainThreadId
  for (let n = 0; n < 4; n++) {
    session = appendNode(session, main, node(`u${n}`, 'user', 'x'.repeat(200)))
    session = appendNode(session, main, node(`a${n}`, 'assistant', `答${n}`, { wire: turn(n) }))
  }

  const messages = contextMessages(session, main, 300)
  assert.equal(messages[0].role, 'user')
  assert.ok(messages.length < 22, `${messages.length} messages kept`)
  const calls = new Set()
  const results = new Map()
  for (const message of messages) {
    if (message.role === 'assistant')
      for (const call of message.toolCalls ?? []) calls.add(call.id)
    if (message.role === 'tool')
      results.set(message.toolCallId, (results.get(message.toolCallId) ?? 0) + 1)
  }
  assert.ok(calls.size > 0)
  assert.deepEqual([...calls].sort(), [...results.keys()].sort())
  assert.ok([...results.values()].every((count) => count === 1))
  // A tool result never becomes the first thing after a question either: the
  // call and its result were dropped or kept together.
  for (let at = 1; at < messages.length; at += 1)
    if (messages[at - 1].role === 'user') assert.equal(messages[at].role, 'assistant')
})

test('停止或重新打开后，等待审批和正在跑的工具行都有终态', () => {
  const pending = {
    id: 'r0_0_c1',
    name: 'write',
    args: 'a.md',
    status: 'pending',
    preview: '+x'
  }
  const running = { id: 'r0_1_c2', name: 'grep', args: 'needle', status: 'running' }
  const done = { id: 'r0_2_c3', name: 'read', args: 'a.md', status: 'ok', output: 'ok' }
  const session = mainWith(
    node('u1', 'user', '改一下'),
    node('a1', 'assistant', '先看看', {
      parts: [
        { kind: 'tool', call: pending },
        { kind: 'tool', call: running },
        { kind: 'tool', call: done },
        { kind: 'text', text: '先看看' }
      ],
      // Older sessions kept the same rows in one list; they are settled too.
      tools: [pending]
    })
  )

  const settled = settleStoppedTools(session)
  assert.notEqual(settled, session)
  assert.equal(settled.nodes.a1.parts[0].call.status, 'denied')
  assert.equal(settled.nodes.a1.parts[0].call.output, '已停止，没有执行。')
  assert.equal(settled.nodes.a1.parts[0].call.preview, '+x')
  // It started but its result is gone: no spinner after a reload.
  assert.equal(settled.nodes.a1.parts[1].call.status, 'error')
  assert.equal(settled.nodes.a1.parts[1].call.output, '已停止，结果没有返回。')
  // A row that already finished keeps its identity; its output is not rewritten.
  assert.equal(settled.nodes.a1.parts[2], session.nodes.a1.parts[2])
  assert.equal(settled.nodes.a1.tools[0].status, 'denied')
  assert.equal(session.nodes.a1.parts[0].call.status, 'pending')
  assert.equal(session.nodes.a1.parts[1].call.status, 'running')

  // Nothing is open: the same object comes back, so opening a session costs nothing.
  assert.equal(settleStoppedTools(settled), settled)
  const plain = mainWith(node('u1', 'user', '问'), node('a1', 'assistant', '答'))
  assert.equal(settleStoppedTools(plain), plain)
})

test('停止时已经跑完的写入留在 wire 里，回放时调用和结果仍然配对', () => {
  const ran = { id: 'r0_0_t1_w1', name: 'write', args: '{"path":"a.md"}' }
  const never = { id: 'r0_1_t1_w2', name: 'write', args: '{"path":"b.md"}' }
  const assistant = { role: 'assistant', content: '改两个文件', toolCalls: [ran, never] }
  const result = { role: 'tool', toolCallId: ran.id, name: 'write', content: '写入 a.md（1 行）' }
  const wire = stoppedRound(assistant, [ran], [result])

  const session = mainWith(
    node('u1', 'user', '改两个文件'),
    node('a1', 'assistant', '改两个文件', { wire }),
    node('u2', 'user', '继续')
  )
  const messages = contextMessages(session, session.mainThreadId)
  assert.deepEqual(
    messages.map((message) => message.role),
    ['user', 'assistant', 'tool', 'assistant', 'user']
  )
  assert.deepEqual(
    messages[1].toolCalls.map((call) => call.id),
    [ran.id]
  )
  assert.equal(messages[2].toolCallId, ran.id)
  // The provider sees a complete call/result pair, plus the interrupted note,
  // and never a second call that has no answer.
  assert.equal(messages[3].content, INTERRUPTED_NOTE)
  assert.equal(
    messages.some((message) => message.role === 'assistant' && (message.toolCalls ?? []).some((call) => call.id === never.id)),
    false
  )
})

test('重试清掉旧的用量和 wire，会话总量被替换而不是叠加', () => {
  let session = mainWith(
    node('u1', 'user', '问', { usage: { input: 10, output: 1 } }),
    node('a1', 'assistant', '答', {
      usage: { input: 100, output: 20, cached: 50, cacheWrite: 5 },
      timing: { firstTokenAt: 1000, doneAt: 3000 },
      wire: [{ role: 'assistant', content: '答' }]
    })
  )
  session = { ...session, usage: totalUsage(session) }
  assert.deepEqual(session.usage, { input: 110, output: 21, cached: 50, cacheWrite: 5 })

  const reset = resetAnswer(session, 'a1')
  assert.equal(reset.nodes.a1.usage, undefined)
  assert.equal(reset.nodes.a1.wire, undefined)
  assert.equal(reset.nodes.a1.timing, undefined)
  assert.equal(reset.nodes.a1.content, '')
  assert.deepEqual(reset.usage, { input: 10, output: 1 })

  // The new attempt's own usage is then the only one counted.
  const redone = patchNode(reset, 'a1', { usage: addUsage(reset.nodes.a1.usage, { input: 12, output: 3 }) })
  assert.deepEqual(totalUsage(redone), { input: 22, output: 4 })
})

test('用量求和认 cacheWrite', () => {
  assert.deepEqual(addUsage({ input: 5, cacheWrite: 2 }, { cacheWrite: 3 }), { input: 5, cacheWrite: 5 })
})

test('多轮工具回答的 content 在轮次之间补段落间隔', () => {
  assert.equal(roundJoiner('第一轮说完了', '第二轮', true), '\n\n')
  assert.equal(roundJoiner('第一轮说完了\n', '第二轮', true), '')
  assert.equal(roundJoiner('第一轮', '\n\n> 上限', true), '')
  assert.equal(roundJoiner('', '第一句', true), '')
  assert.equal(roundJoiner('同一轮的', '后半句', false), '')
})

test('本地 Ollama 的 num_ctx 封顶 32k，且只取决于预设、模型和地址，不随消息变化', () => {
  const local = 'http://localhost:11434'
  assert.equal(requestContextLimit(8192, 131072, local), 8192)
  assert.equal(requestContextLimit(0, 131072, local), 32768)
  assert.equal(requestContextLimit(0, 8192, local), 8192)
  // The model never published its length: the cap is still better than none.
  assert.equal(requestContextLimit(0, undefined, local), 32768)
  // The header and the request use the same ceiling.
  assert.equal(effectiveContextLimit(0, 131072, local), 32768)
  assert.equal(effectiveContextLimit(0, 131072, 'http://192.168.1.20:11434'), 32768)
})

test('Ollama Cloud 与未知地址不封顶：保护的是本地显存', () => {
  const cloud = 'https://ollama.com'
  assert.equal(effectiveContextLimit(0, 131072, cloud), 131072)
  assert.equal(requestContextLimit(0, 262144, cloud), 262144)
  assert.equal(effectiveContextLimit(0, 131072), 131072)
  assert.equal(effectiveContextLimit(0, 131072, 'not a url'), 131072)
  // A preset's own ceiling still wins, local or not.
  assert.equal(effectiveContextLimit(65536, 131072, 'http://localhost:11434'), 65536)
})

test('只有 Ollama 协议才带封顶地址；其他协议即使在本机也不封顶', () => {
  assert.equal(capEndpoint({ kind: 'ollama', baseURL: 'http://localhost:11434' }), 'http://localhost:11434')
  assert.equal(capEndpoint({ kind: 'openai', baseURL: 'http://localhost:1234/v1' }), undefined)
})

test('启动时先试记住的对话，其文件不在了就依次退回列表里的下一场', () => {
  assert.deepEqual(startupCandidates('b', ['a', 'b', 'c']), ['b', 'a', 'c'])
  // The remembered id is tried even when the list does not mention it; the
  // caller falls through to the next one when its file will not load.
  assert.deepEqual(startupCandidates('ghost', ['a', 'b']), ['ghost', 'a', 'b'])
  assert.deepEqual(startupCandidates(null, ['a', 'b']), ['a', 'b'])
  // Nothing to try: the caller starts a fresh conversation.
  assert.deepEqual(startupCandidates('ghost', []), ['ghost'])
  assert.deepEqual(startupCandidates(null, []), [])
})
