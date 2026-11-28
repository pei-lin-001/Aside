import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MessageTokens,
  TOOL_RESULT_FLOOR,
  TOOL_RESULT_TOKENS,
  TOOL_RESULTS_TOKENS,
  ToolResultBudget,
  prefixToTokens,
  roundCalls,
  stoppedRound,
  storedWire,
  toolRowId,
  toolResultRoom
} from '../src/main/turn.ts'
import { estimateTokens, messageTokens, toolSchemaTokens } from '../src/shared/tokens.ts'
import { TOOL_SPECS } from '../src/shared/toolSchemas.ts'

const latin = (tokens) => 'a'.repeat(tokens * 4)
const cjk = (tokens) => '字'.repeat(tokens)

test('截断按 token 而不是字符，超长结果保留前缀并说明怎么接着取', () => {
  const short = '短结果'
  assert.equal(new ToolResultBudget({ used: 0 }).take(short), short)

  const long = cjk(20_000)
  const clipped = new ToolResultBudget({ used: 0 }).take(long, 1)
  assert.ok(clipped.length < long.length)
  assert.ok(clipped.endsWith('）'))
  assert.match(clipped, /已截断，原结果约 20000 tokens/)
  assert.match(clipped, /offset\/limit 或更窄的条件/)
  // Deterministic: history and wire are built from this one string.
  assert.equal(clipped, new ToolResultBudget({ used: 0 }).take(long, 1))
})

test('前缀不会切开代理对', () => {
  const text = 'a😀b😀c'
  for (let tokens = 0; tokens <= 6; tokens += 1) {
    const prefix = prefixToTokens(text, tokens)
    assert.ok(prefix.length <= text.length)
    assert.equal(prefix, text.slice(0, prefix.length))
    // A prefix cut inside an emoji would end on the high surrogate.
    assert.equal(/[\uD800-\uDBFF]$/.test(prefix), false)
  }
})

test('没有窗口时，单条结果不超过单条上限，整轮不超过总池', () => {
  assert.equal(toolResultRoom(undefined, 0), TOOL_RESULTS_TOKENS)
  // The renderer asked for no trimming and the model published no window.
  const budget = new ToolResultBudget({ used: 0 })
  const first = budget.take(latin(30_000), 1)
  assert.ok(estimateTokens(first) <= TOOL_RESULT_TOKENS)
  // A second huge result only gets what is left of the pool.
  const second = budget.take(latin(30_000), 1)
  assert.ok(estimateTokens(second) <= TOOL_RESULTS_TOKENS - TOOL_RESULT_TOKENS)
})

test('有窗口时用掉剩下的空间，并给下一条回答留位置', () => {
  // 8000 window, 2000 already spent, 2000 reserved for the answer.
  assert.equal(toolResultRoom(8000, 2000), 4000)
  const budget = new ToolResultBudget({ limit: 8000, used: 2000 })
  const one = budget.take(cjk(5000), 2)
  const two = budget.take(cjk(5000), 1)
  assert.ok(estimateTokens(one) <= 2000)
  assert.ok(estimateTokens(two) <= 2000)
  // The tail of the pool is not silently dropped.
  assert.ok(estimateTokens(one) + estimateTokens(two) >= 3500)
})

test('窗口已经满了也保底给一点，而不是返回空结果', () => {
  assert.equal(toolResultRoom(1000, 5000), 0)
  const clipped = new ToolResultBudget({ limit: 1000, used: 5000 }).take(cjk(5000), 1)
  const body = clipped.slice(0, clipped.indexOf('\n…（已截断'))
  assert.ok(estimateTokens(body) >= TOOL_RESULT_FLOOR - 40)
  assert.ok(estimateTokens(clipped) <= TOOL_RESULT_FLOOR + 40)
})

test('预算把系统提示、工具参数、思考都算进去，工具 schema 从清单算出来', () => {
  const messages = [
    { role: 'system', content: '系'.repeat(100) },
    {
      role: 'assistant',
      content: 'a',
      reasoning: '想'.repeat(200),
      toolCalls: [{ id: 'x', name: 'read', args: '{"path":"a.md"}' }]
    },
    { role: 'tool', toolCallId: 'x', name: 'read', content: 'r' }
  ]
  assert.ok(messageTokens(messages) >= 305)
  // Reasoning is replayed by thinking providers; ignoring it would underprice
  // the round and overrun the window.
  assert.equal(messageTokens(messages), messageTokens(messages.map((m) => ({ ...m, reasoning: '' }))) + 202)
  const schemas = TOOL_SPECS.map(({ name, description, parameters }) => ({ name, description, parameters }))
  assert.equal(toolSchemaTokens(schemas), toolSchemaTokens(schemas))
  assert.ok(toolSchemaTokens(schemas) > 500)
})

test('行 id 带上轮次、位置和请求，重用的 Ollama id 不会互相覆盖', () => {
  const id = 'call_0_read'
  assert.equal(toolRowId('t1', 0, 0, id), 'r0_0_t1_call_0_read')
  assert.notEqual(toolRowId('t1', 0, 0, id), toolRowId('t1', 1, 0, id))
  assert.notEqual(toolRowId('t1', 1, 0, id), toolRowId('t1', 1, 1, id))
  // Two answers in one conversation must not repeat an id either.
  assert.notEqual(toolRowId('t1', 0, 0, id), toolRowId('t2', 0, 0, id))
  assert.equal(toolRowId('t1', 2, 1, 'x').includes('[object'), false)
})

test('一轮里的调用 id 在整场对话里唯一，参数逐字节保留', () => {
  const raw = [
    { id: 'call_0_read', name: 'read', args: '{"path": "a.md",  "limit":10}' },
    { id: 'call_0_read', name: 'read', args: '{"path":"b.md"}' }
  ]
  const first = roundCalls('t1', 0, raw)
  const second = roundCalls('t1', 1, raw)
  const other = roundCalls('t2', 0, raw)
  const ids = [...first, ...second, ...other].map((call) => call.id)
  assert.equal(new Set(ids).size, 6)
  assert.deepEqual(ids.slice(0, 2), ['r0_0_t1_call_0_read', 'r0_1_t1_call_0_read'])
  assert.equal(first[0].args, raw[0].args)
  assert.equal(first[0].name, 'read')
  // The provider's own objects are not mutated: the raw calls may be replayed.
  assert.deepEqual(
    raw.map((call) => call.id),
    ['call_0_read', 'call_0_read']
  )
})

test('被停止的一轮只保留真正执行过的调用和它们的结果', () => {
  const c1 = { id: 'r0_0_t1_c1', name: 'write', args: '{"path":"a.md"}' }
  const c2 = { id: 'r0_1_t1_c2', name: 'write', args: '{"path":"b.md"}' }
  const assistant = {
    role: 'assistant',
    content: '先改两个文件',
    reasoning: '想想',
    toolCalls: [c1, c2]
  }
  const result = { role: 'tool', toolCallId: c1.id, name: 'write', content: '写入 a.md（1 行）' }

  const wire = stoppedRound(assistant, [c1], [result])
  assert.equal(wire.length, 2)
  assert.equal(wire[0].role, 'assistant')
  assert.deepEqual(wire[0].toolCalls, [c1])
  assert.equal(wire[0].content, '先改两个文件')
  assert.equal(wire[0].reasoning, '想想')
  assert.deepEqual(wire[1], result)

  // Nothing ran: nothing is claimed.
  assert.deepEqual(stoppedRound(assistant, [], []), [])
  // A call without its result would be an invalid turn; leave it out entirely.
  assert.deepEqual(stoppedRound(assistant, [c1, c2], [result]), [])
  // The whole round ran before the stop: same shape as a normal round.
  const second = { role: 'tool', toolCallId: c2.id, name: 'write', content: '写入 b.md（1 行）' }
  const full = stoppedRound(assistant, [c1, c2], [result, second])
  assert.deepEqual(
    full[0].toolCalls.map((call) => call.id),
    [c1.id, c2.id]
  )
  assert.equal(full.length, 3)
  // A user message is not a round.
  assert.deepEqual(stoppedRound({ role: 'user', content: '问' }, [c1], [result]), [])
})

test('Responses 的推理 item 留在本轮历史里，不写进落盘的 wire', () => {
  const assistant = {
    role: 'assistant',
    content: '答',
    toolCalls: [roundCalls('t', 0, [{ id: 'c', name: 'read', args: '{}' }])[0]],
    reasoningItem: '{"type":"reasoning","id":"rs_1"}'
  }
  const result = { role: 'tool', toolCallId: assistant.toolCalls[0].id, name: 'read', content: 'A' }
  const stored = storedWire([assistant, result])
  assert.equal(stored[0].reasoningItem, undefined)
  assert.equal('reasoningItem' in stored[0], false)
  // The call and its result survive untouched.
  assert.equal(stored[0].toolCalls[0].id, assistant.toolCalls[0].id)
  assert.deepEqual(stored[1], result)
  // Messages without the item come back as the same objects.
  const plain = { role: 'user', content: '问' }
  assert.equal(storedWire([plain])[0], plain)
})

test('MessageTokens 与 messageTokens 同值，且同一条消息只数一次', () => {
  const messages = [
    { role: 'system', content: '你是助教' },
    { role: 'user', content: '解释一下梯度' },
    {
      role: 'assistant',
      content: '从斜率说起',
      reasoning: '先想定义',
      toolCalls: [{ id: 'c1', name: 'read', args: '{"path":"a.ts"}' }]
    },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'export const x = 1' }
  ]
  const memo = new MessageTokens()
  assert.equal(memo.total(messages), messageTokens(messages))
  assert.equal(memo.total(messages), messageTokens(messages))

  // A getter counts how often the text is actually read: the memo must not
  // walk a message it has already priced.
  let reads = 0
  const watched = { role: 'user', content: '' }
  Object.defineProperty(watched, 'content', {
    get() {
      reads += 1
      return '反复读的正文'
    }
  })
  assert.equal(memo.total([watched]), messageTokens([watched]))
  reads = 0
  memo.total([watched])
  memo.total([watched])
  assert.equal(reads, 0)
})

test('MessageTokens 只数这一轮新推入的消息', () => {
  const memo = new MessageTokens()
  const history = [{ role: 'user', content: '问' }]
  const first = memo.total(history)
  history.push({ role: 'assistant', content: '答' })
  const second = memo.total(history)
  assert.equal(second - first, messageTokens([{ role: 'assistant', content: '答' }]))
  // A fresh turn's memo prices the carried-over history again, once.
  assert.equal(new MessageTokens().total(history), second)
})
