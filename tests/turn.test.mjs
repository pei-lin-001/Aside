import assert from 'node:assert/strict'
import test from 'node:test'

import { TOOL_RESULT_CHARS, clipToolResult, roundCalls, toolRowId } from '../src/main/turn.ts'

test('工具结果在上限内原样返回，超出则截断并注明总长', () => {
  assert.equal(clipToolResult('短'), '短')
  const exact = 'a'.repeat(TOOL_RESULT_CHARS)
  assert.equal(clipToolResult(exact), exact)

  const long = 'b'.repeat(TOOL_RESULT_CHARS + 123)
  const clipped = clipToolResult(long)
  assert.ok(clipped.startsWith('b'.repeat(TOOL_RESULT_CHARS)))
  assert.ok(clipped.endsWith(`…（已截断，共 ${long.length} 字符）`))
  assert.ok(clipped.length < long.length)
  // Deterministic: history and wire are both built from this one string.
  assert.equal(clipToolResult(long), clipped)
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
