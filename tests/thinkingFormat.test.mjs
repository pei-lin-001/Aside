import assert from 'node:assert/strict'
import test from 'node:test'

import { defaultThinkingFormat, normalizeProvider, thinkingFormatOf } from '../src/shared/providerConfig.ts'
import { buildProtocolBody, thinkingField } from '../src/main/protocol.ts'

const messages = [{ role: 'user', content: 'hi' }]
const body = (thinkingFormat, think, kind = 'openai') =>
  buildProtocolBody({ kind, thinkingFormat, model: 'm', temperature: 0.7, messages, think })

test('每种思考写法产出的字段', () => {
  assert.deepEqual(thinkingField('reasoning_effort', 'high'), { reasoning_effort: 'high' })
  assert.deepEqual(thinkingField('deepseek', 'high'), {
    thinking: { type: 'enabled' },
    reasoning_effort: 'high'
  })
  assert.deepEqual(thinkingField('qwen', 'medium'), {
    enable_thinking: true,
    reasoning_effort: 'medium'
  })
  assert.deepEqual(thinkingField('openrouter', 'xhigh'), { reasoning: { effort: 'xhigh' } })
  assert.deepEqual(thinkingField('think', 'max'), { think: 'max' })
  assert.deepEqual(thinkingField('think', 'false'), { think: false })
  assert.deepEqual(thinkingField('none', 'high'), {})
})

test('显式关闭不会变成开启', () => {
  for (const format of ['deepseek', 'qwen', 'openrouter']) {
    const body = thinkingField(format, 'false')
    assert.equal(body.enable_thinking, undefined, format)
    assert.notEqual(body.thinking?.type, 'enabled', format)
    assert.equal(body.reasoning, undefined, format)
  }
  assert.deepEqual(thinkingField('deepseek', 'false'), { thinking: { type: 'disabled' } })
})

test('空档位与布尔串不写进请求', () => {
  assert.deepEqual(thinkingField('reasoning_effort', ''), {})
  assert.deepEqual(thinkingField('reasoning_effort', 'true'), {})
  assert.deepEqual(body('reasoning_effort', '').reasoning_effort, undefined)
  assert.deepEqual(body('deepseek', '').thinking, undefined)
})

test('协议体按 format 而不是 kind 决定字段', () => {
  assert.equal(body('deepseek', 'high').thinking.type, 'enabled')
  assert.equal(body('qwen', 'high').enable_thinking, true)
  assert.equal(body('openrouter', 'high').reasoning.effort, 'high')
  assert.equal(body('none', 'high').reasoning_effort, undefined)
  // Google's dialect is not a chat/completions field at all; it sends nothing
  // through `thinkingField` and is handled by its own body builder.
  assert.deepEqual(thinkingField('google', 'high'), {})
  // Anthropic never carries a level, whatever the declared format says.
  assert.equal(body('reasoning_effort', 'high', 'anthropic').reasoning_effort, undefined)
  // Ollama keeps its own dialect and options.temperature.
  const ollama = body('think', 'max', 'ollama')
  assert.equal(ollama.think, 'max')
  assert.deepEqual(ollama.options, { temperature: 0.7 })
})

test('缺省格式按 kind 推断', () => {
  assert.equal(defaultThinkingFormat('ollama'), 'think')
  assert.equal(defaultThinkingFormat('anthropic'), 'none')
  assert.equal(defaultThinkingFormat('openai'), 'reasoning_effort')
  assert.equal(defaultThinkingFormat('openai-responses'), 'reasoning_effort')
  assert.equal(defaultThinkingFormat('google'), 'google')
  assert.equal(thinkingFormatOf({ kind: 'openai' }), 'reasoning_effort')
  assert.equal(thinkingFormatOf({ kind: 'google' }), 'google')
  assert.equal(
    thinkingFormatOf({ kind: 'openai', thinking: { format: 'qwen', levels: ['low'] } }),
    'qwen'
  )
  // Anthropic cannot express a level, so a leftover declaration never reaches
  // the wire or the level control.
  assert.equal(
    thinkingFormatOf({ kind: 'anthropic', thinking: { format: 'qwen', levels: ['low'] } }),
    'none'
  )
})

test('normalizeProvider 保留并校验思考配置', () => {
  const kept = normalizeProvider({
    id: 'p1',
    name: 'P',
    kind: 'openai',
    baseURL: 'https://api.example.com/v1',
    thinking: { format: 'deepseek', levels: [' low ', '', 'high', 'low'] }
  })
  assert.deepEqual(kept.thinking, { format: 'deepseek', levels: ['low', 'high'] })

  const empty = normalizeProvider({
    id: 'p2',
    name: 'P',
    kind: 'openai',
    baseURL: 'https://api.example.com/v1',
    thinking: { format: 'none', levels: [] }
  })
  assert.deepEqual(empty.thinking, { format: 'none' })

  assert.throws(
    () =>
      normalizeProvider({
        id: 'p3',
        name: 'P',
        kind: 'openai',
        baseURL: 'https://api.example.com/v1',
        thinking: { format: 'nonsense' }
      }),
    /思考格式无效/
  )
})
