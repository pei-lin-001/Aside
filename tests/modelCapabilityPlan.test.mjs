import assert from 'node:assert/strict'
import test from 'node:test'

import { modelCapabilityPlan } from '../src/main/modelCapabilityPlan.ts'
import { normalizeProvider } from '../src/shared/providerConfig.ts'

/** The case from the report: a hand-filled relay, no catalog, no declaration. */
const relay = (patch = {}) => ({
  id: 'p-relay',
  name: '中转',
  kind: 'openai',
  baseURL: 'https://relay.example.com/v1',
  ...patch
})

const answer = (meta) => ({ source: 'answer', meta })

test('自定义 openai：模型 id 命中目录时直接用目录的档位与窗口，不发请求', () => {
  assert.deepEqual(modelCapabilityPlan(relay(), 'gpt-6.1-terra'), {
    source: 'answer',
    meta: {
      contextLength: 272000,
      values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      vision: true
    }
  })
  // One vendor prefix is stripped, and OpenAI's row beats the gateway's copy.
  assert.deepEqual(
    modelCapabilityPlan(relay(), 'openai/gpt-6.1-terra'),
    modelCapabilityPlan(relay(), 'gpt-6.1-terra')
  )
})

test('目录里没有的 id 照旧探测：不做日期后缀、大小写或家族猜测', () => {
  for (const model of [
    'gpt-6.1-terra-2026-05-01',
    'GPT-6.1-Terra',
    'gpt-6.1-terra-latest',
    'terra'
  ])
    assert.deepEqual(modelCapabilityPlan(relay(), model), { source: 'openai-probe' }, model)
})

test('声明优先于目录：读者填的档位不被目录覆盖', () => {
  assert.deepEqual(
    modelCapabilityPlan(
      relay({ thinking: { format: 'reasoning_effort', levels: ['low', 'high'] } }),
      'gpt-6.1-terra'
    ),
    answer({ values: ['low', 'high'] })
  )
})

test('目录里的供应商行为不变：自己的清单优先，未知模型仍探测', () => {
  const deepseek = { kind: 'openai', catalogId: 'deepseek' }
  assert.deepEqual(modelCapabilityPlan(deepseek, 'deepseek-v4-pro'), {
    source: 'answer',
    meta: { contextLength: 1000000, values: ['high', 'max'], vision: false }
  })
  // A model the entry does not list is not borrowed from another vendor.
  assert.deepEqual(modelCapabilityPlan(deepseek, 'gpt-6.1-terra'), { source: 'openai-probe' })
})

test('自定义 Responses 与 Gemini：同协议的目录模型借出档位与窗口', () => {
  assert.deepEqual(modelCapabilityPlan({ kind: 'openai-responses' }, 'gpt-6.1-terra'), {
    source: 'answer',
    meta: {
      contextLength: 272000,
      values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      vision: true
    }
  })
  assert.deepEqual(modelCapabilityPlan({ kind: 'google' }, 'gemini-2.5-flash'), {
    source: 'answer',
    meta: {
      contextLength: 1048576,
      values: ['minimal', 'low', 'medium', 'high', 'false'],
      vision: true
    }
  })
  // An id the catalog does not carry keeps the old path: no probe, no control.
  assert.deepEqual(modelCapabilityPlan({ kind: 'openai-responses' }, 'relay-model'), answer(null))
  assert.deepEqual(modelCapabilityPlan({ kind: 'google' }, 'relay-model'), answer(null))
  // A declaration still wins, and the other protocol's levels are not borrowed.
  assert.deepEqual(
    modelCapabilityPlan(
      { kind: 'google', thinking: { format: 'google', levels: ['low', 'high'] } },
      'gemini-2.5-flash'
    ),
    answer({ values: ['low', 'high'] })
  )
  assert.deepEqual(modelCapabilityPlan({ kind: 'google' }, 'gpt-6.1-terra'), answer(null))
})

test('Anthropic、Responses、Gemini、Ollama 的解析顺序与以前一致', () => {
  assert.deepEqual(
    modelCapabilityPlan({ kind: 'anthropic', catalogId: 'anthropic' }, 'claude-opus-5'),
    // The entry still supplies the window and modalities; it has no levels.
    answer({ contextLength: 1000000, vision: true })
  )
  // Anthropic publishes no levels here even for a model the catalog knows.
  assert.deepEqual(modelCapabilityPlan({ kind: 'anthropic' }, 'gpt-6.1-terra'), answer(null))

  // Responses and Gemini keep the declared levels, or nothing at all.
  assert.deepEqual(
    modelCapabilityPlan(
      { kind: 'openai-responses', thinking: { format: 'reasoning_effort', levels: ['high'] } },
      'some-model'
    ),
    answer({ values: ['high'] })
  )
  assert.deepEqual(modelCapabilityPlan({ kind: 'openai-responses' }, 'some-model'), answer(null))
  assert.deepEqual(modelCapabilityPlan({ kind: 'google' }, 'some-model'), answer(null))

  // Ollama always reads /api/show: the same answer carries the window and vision.
  assert.deepEqual(modelCapabilityPlan({ kind: 'ollama' }, 'llama3'), { source: 'ollama-show' })
  assert.deepEqual(
    modelCapabilityPlan({ kind: 'ollama', catalogId: 'ollama' }, 'llama3'),
    { source: 'ollama-show' }
  )
})

test('其他思考写法：目录仍可回答，但没有可探测的字段就不探测', () => {
  const qwen = relay({ thinking: { format: 'qwen' } })
  assert.deepEqual(
    modelCapabilityPlan(qwen, 'gpt-6.1-terra'),
    answer({
      contextLength: 272000,
      values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      vision: true
    })
  )
  assert.deepEqual(modelCapabilityPlan(qwen, 'unknown-relay-model'), answer(null))
  // `none` never puts a level on the wire, so even a known model gets no control.
  assert.deepEqual(
    modelCapabilityPlan(relay({ thinking: { format: 'none' } }), 'gpt-6.1-terra'),
    answer(null)
  )
})

test('目录命中不看能力缓存：以前探到的空结果不会再被读到', () => {
  // The plan answers before any cache lookup exists in the flow, so a stored
  // failure/empty entry for this provider and model cannot hide the catalog.
  const plan = modelCapabilityPlan(relay(), 'gpt-6.1-terra')
  assert.equal(plan.source, 'answer')
  assert.ok(plan.meta?.values?.length)
})

test('读者改过协议的旧目录供应商，按自定义供应商读取模型数据', () => {
  // The entry no longer matches `kind`, so it is a custom provider like any
  // other; its model id still resolves as a model, not as an entry dialect.
  assert.equal(normalizeProvider(relay({ catalogId: 'openai' })).catalogId, 'openai')
  assert.deepEqual(
    modelCapabilityPlan(relay({ catalogId: 'openai' }), 'gpt-6.1-terra'),
    answer({
      contextLength: 272000,
      values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      vision: true
    })
  )
})

test('旧设置文件没有新字段：供应商原样读回，解析照常', () => {
  const old = { id: 'p-old', name: '旧供应商', kind: 'openai', baseURL: 'https://relay.example/v1' }
  assert.deepEqual(normalizeProvider(old), old)
  assert.deepEqual(modelCapabilityPlan(normalizeProvider(old), 'relay-model'), {
    source: 'openai-probe'
  })
})
