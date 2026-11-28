import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeProvider } from '../src/shared/providerConfig.ts'
import {
  PROVIDER_TEMPLATES,
  failureIsMissingKey,
  hostOf,
  keyState,
  needsKey,
  providerFromTemplate
} from '../src/renderer/src/settings/providerView.ts'

test('每个供应商模板都能通过主进程的校验，且只是预填', () => {
  for (const template of PROVIDER_TEMPLATES) {
    const provider = providerFromTemplate(template, `id-${template.id}`)
    assert.doesNotThrow(() => normalizeProvider(provider), template.id)
  }
  assert.deepEqual(
    PROVIDER_TEMPLATES.map((t) => t.id),
    ['openai', 'anthropic', 'deepseek', 'openrouter', 'ollama', 'ollama-cloud', 'custom']
  )
})

test('DeepSeek / OpenRouter 模板带各自的思考格式，Ollama 本地指向 11434', () => {
  const by = (id) => PROVIDER_TEMPLATES.find((t) => t.id === id)
  assert.equal(providerFromTemplate(by('deepseek'), 'x').thinking.format, 'deepseek')
  assert.equal(providerFromTemplate(by('openrouter'), 'x').thinking.format, 'openrouter')
  assert.equal(by('ollama').baseURL, 'http://localhost:11434')
  assert.equal(by('ollama').kind, 'ollama')
  assert.equal(providerFromTemplate(by('openai'), 'x').thinking, undefined)
})

test('模板实例互不共享 thinking 对象', () => {
  const template = PROVIDER_TEMPLATES.find((t) => t.id === 'deepseek')
  const a = providerFromTemplate(template, 'a')
  a.thinking.format = 'none'
  assert.equal(providerFromTemplate(template, 'b').thinking.format, 'deepseek')
})

test('Key 状态：已保存可用 / 需重新保存 / 未保存', () => {
  assert.equal(keyState({ saved: true, usable: true }), 'ok')
  assert.equal(keyState({ saved: true, usable: false }), 'stale')
  assert.equal(keyState({ saved: false, usable: false }), 'missing')
  assert.equal(keyState(undefined), 'missing')
})

test('没保存 Key 时取不到列表是提示，不是报错；本机 Ollama 例外', () => {
  const cloud = { kind: 'ollama', baseURL: 'https://ollama.com' }
  const local = { kind: 'ollama', baseURL: 'http://localhost:11434' }
  assert.equal(failureIsMissingKey(cloud, { saved: false, usable: false }), true)
  assert.equal(failureIsMissingKey(cloud, { saved: true, usable: false }), true)
  assert.equal(failureIsMissingKey(cloud, { saved: true, usable: true }), false)
  assert.equal(failureIsMissingKey(local, undefined), false)
  assert.equal(needsKey(local), false)
  assert.equal(needsKey({ kind: 'openai', baseURL: 'http://localhost:1234/v1' }), true)
  assert.equal(failureIsMissingKey(undefined, undefined), false)
})

test('hostOf：只留主机名，不是 URL 时原样返回', () => {
  assert.equal(hostOf('https://api.openai.com/v1'), 'api.openai.com')
  assert.equal(hostOf('http://localhost:11434'), 'localhost:11434')
  assert.equal(hostOf('nonsense'), 'nonsense')
  assert.equal(hostOf('  '), '未填地址')
})
