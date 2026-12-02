import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeProvider } from '../src/shared/providerConfig.ts'
import {
  CUSTOM_PROVIDER,
  KEY_STATE_LABELS,
  KIND_LABELS,
  STOCK_URLS,
  failureIsMissingKey,
  hostOf,
  keyState,
  needsKey,
  providerFromCatalog,
  providerFromTemplate,
  thinkingFormatEditable,
  thinkingLevelsEditable
} from '../src/renderer/src/settings/providerView.ts'
import { catalogEntryById } from '../src/shared/providerCatalog.ts'

test('目录里的每一条都能变成一个合法的供应商，且只是预填', () => {
  for (const entry of [
    'deepseek',
    'anthropic',
    'openrouter',
    'ollama',
    'ollama-cloud',
    'minimax',
    'openai',
    'xai',
    'meta',
    'google',
    'mistral'
  ]) {
    const provider = providerFromCatalog(catalogEntryById(entry), `id-${entry}`)
    assert.doesNotThrow(() => normalizeProvider(provider), entry)
    assert.equal(provider.catalogId, entry)
    assert.equal(provider.baseURL, catalogEntryById(entry).baseURL)
    assert.equal(provider.name, catalogEntryById(entry).name)
  }
  // Azure starts on a template, so its provider is only valid once the address
  // is filled in: the add flow opens it for exactly that.
  const azure = providerFromCatalog(catalogEntryById('azure'), 'id-azure')
  assert.equal(azure.catalogId, 'azure')
  assert.throws(() => normalizeProvider(azure), /<…> 要换成你自己的值/)
  const custom = providerFromTemplate(CUSTOM_PROVIDER, 'id-custom')
  assert.doesNotThrow(() => normalizeProvider(custom))
  assert.equal(custom.catalogId, undefined)
})

test('协议标签和默认地址覆盖每一种协议', () => {
  for (const kind of Object.keys(KIND_LABELS)) {
    assert.ok(KIND_LABELS[kind], kind)
    assert.ok(STOCK_URLS[kind], kind)
    assert.doesNotThrow(() => normalizeProvider({ id: 'p', name: 'P', kind, baseURL: STOCK_URLS[kind] }), kind)
  }
  assert.equal(KIND_LABELS['openai-responses'], 'OpenAI Responses')
  assert.equal(KIND_LABELS.google, 'Gemini')
  // Only an OpenAI-compatible relay picks its dialect; the rest are fixed.
  assert.equal(thinkingFormatEditable('openai'), true)
  assert.equal(thinkingFormatEditable('openai-responses'), false)
  assert.equal(thinkingFormatEditable('google'), false)
})

test('预填带各自的思考格式：DeepSeek 的开关、OpenRouter 的 reasoning、Ollama 的 think', () => {
  const format = (id) => providerFromCatalog(catalogEntryById(id), 'x').thinking.format
  assert.equal(format('deepseek'), 'deepseek')
  assert.equal(format('zai'), 'deepseek')
  assert.equal(format('openrouter'), 'openrouter')
  assert.equal(format('ollama'), 'think')
  assert.equal(format('anthropic'), 'none')
  assert.equal(format('google'), 'google')
  assert.equal(format('openai'), 'reasoning_effort')
})

test('思考档位只能给自定义的 OpenAI 兼容供应商手填', () => {
  // The provider page shows 思考格式 / 可选档位 on exactly these rows, and the
  // composer's 设置档位 leads there.
  assert.equal(thinkingLevelsEditable({ kind: 'openai' }), true)
  assert.equal(thinkingLevelsEditable({ kind: 'openai-responses' }), true)
  assert.equal(thinkingLevelsEditable({ kind: 'openai', catalogId: 'deepseek' }), false)
  assert.equal(thinkingLevelsEditable({ kind: 'anthropic' }), false)
  assert.equal(thinkingLevelsEditable({ kind: 'ollama' }), false)
  assert.equal(thinkingLevelsEditable(undefined), false)
})

test('目录实例互不共享 thinking 对象', () => {
  const a = providerFromCatalog(catalogEntryById('deepseek'), 'a')
  a.thinking.format = 'none'
  assert.equal(providerFromCatalog(catalogEntryById('deepseek'), 'b').thinking.format, 'deepseek')
})

test('Key 状态：已保存可用 / 需重新保存 / 未填 Key', () => {
  assert.equal(keyState({ saved: true, usable: true }), 'ok')
  assert.equal(keyState({ saved: true, usable: false }), 'stale')
  assert.equal(keyState({ saved: false, usable: false }), 'missing')
  assert.equal(keyState(undefined), 'missing')
  // Missing a key is a state the row names, not a failed save.
  assert.equal(KEY_STATE_LABELS.missing, '未填 Key')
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

test('hostOf：只留主机名，模板地址也留得下主机，不是 URL 时原样返回', () => {
  assert.equal(hostOf('https://api.openai.com/v1'), 'api.openai.com')
  assert.equal(hostOf('http://localhost:11434'), 'localhost:11434')
  assert.equal(hostOf('https://<resource>.openai.azure.com/openai/v1'), '<resource>.openai.azure.com')
  assert.equal(hostOf('nonsense'), 'nonsense')
  assert.equal(hostOf('  '), '未填地址')
})
