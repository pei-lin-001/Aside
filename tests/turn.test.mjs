import assert from 'node:assert/strict'
import test from 'node:test'

import { TOOL_RESULT_CHARS, clipToolResult, toolRowId } from '../src/main/turn.ts'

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

test('行 id 带上轮次和位置，同名的 Ollama 调用 id 不会互相覆盖', () => {
  const id = 'call_0_read'
  assert.equal(toolRowId(0, 0, id), 'r0_0_call_0_read')
  assert.notEqual(toolRowId(0, 0, id), toolRowId(1, 0, id))
  assert.notEqual(toolRowId(1, 0, id), toolRowId(1, 1, id))
  assert.equal(toolRowId(2, 1, 'x').includes('[object'), false)
})
