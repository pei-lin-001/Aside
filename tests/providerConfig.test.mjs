import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ProviderConfigError,
  hasAddressPlaceholder,
  isLocalEndpoint,
  isLoopbackBaseURL,
  joinProviderURL,
  normalizeProvider,
  normalizeProviderBaseURL,
  providerAuthHeaders,
  providerBinding,
  validateProviderKind
} from '../src/shared/providerConfig.ts'

const provider = {
  id: 'relay_1',
  name: 'Relay',
  kind: 'openai',
  baseURL: 'https://API.Example.com/v1/'
}

test('供应商地址规范化为 origin 加去尾斜杠路径', () => {
  assert.equal(
    normalizeProviderBaseURL('  https://API.Example.com:443/v1///  '),
    'https://api.example.com/v1'
  )
  assert.equal(normalizeProviderBaseURL('https://example.com/'), 'https://example.com')
  assert.equal(
    normalizeProviderBaseURL('http://localhost:11434/'),
    'http://localhost:11434'
  )
  assert.equal(joinProviderURL('https://example.com/v1///', '/chat/completions'), 'https://example.com/v1/chat/completions')
})

test('HTTP 地址保持合法，loopback 判定仍只认三个规范主机', () => {
  for (const url of [
    'http://localhost:11434',
    'http://127.0.0.1:8080/v1',
    'http://[::1]:11434'
  ]) {
    assert.doesNotThrow(() => normalizeProviderBaseURL(url))
    assert.equal(isLoopbackBaseURL(url), true)
  }

  for (const url of [
    'http://example.com/v1',
    'http://192.168.1.20:8080/v1',
    'http://10.0.0.8:11434',
    'http://[fd00::20]:8080',
    'http://relay.internal:9000/v1',
    'http://localhost.:11434'
  ]) {
    assert.doesNotThrow(() => normalizeProviderBaseURL(url))
    assert.equal(isLoopbackBaseURL(url), false)
  }

  assert.equal(isLoopbackBaseURL('http://localhost.'), false)
  assert.equal(isLoopbackBaseURL('not a URL'), false)
})

test('供应商地址拒绝协议、凭据、查询参数和片段', () => {
  assert.throws(() => normalizeProviderBaseURL(''), /不能为空/)
  assert.throws(() => normalizeProviderBaseURL('not a URL'), /不是有效 URL/)
  assert.throws(() => normalizeProviderBaseURL('ftp://example.com/v1'), /只能使用 http/)
  assert.throws(
    () => normalizeProviderBaseURL('https://user:secret@example.com/v1'),
    /不能包含用户名或密码/
  )
  assert.throws(
    () => normalizeProviderBaseURL('https://example.com/v1?token=secret'),
    /不能包含查询参数或片段/
  )
  assert.throws(
    () => normalizeProviderBaseURL('https://example.com/v1#fragment'),
    /不能包含查询参数或片段/
  )
})

test('目录里的地址模板还没填好时拒绝保存，填好后正常', () => {
  const template = 'https://<resource>.openai.azure.com/openai/v1'
  assert.equal(hasAddressPlaceholder(template), true)
  assert.equal(hasAddressPlaceholder('https://mine.openai.azure.com/openai/v1'), false)
  assert.throws(() => normalizeProviderBaseURL(template), /<…> 要换成你自己的值/)
  assert.throws(
    () =>
      normalizeProvider({
        id: 'azure',
        name: 'Azure',
        kind: 'openai-responses',
        baseURL: template
      }),
    /<…> 要换成你自己的值/
  )
  assert.equal(
    normalizeProviderBaseURL('https://mine.openai.azure.com/openai/v1/'),
    'https://mine.openai.azure.com/openai/v1'
  )
})

test('供应商配置校验 id、名称和协议，并返回规范化副本', () => {
  const normalized = normalizeProvider(provider)

  assert.deepEqual(normalized, {
    id: 'relay_1',
    name: 'Relay',
    kind: 'openai',
    baseURL: 'https://api.example.com/v1'
  })
  assert.notEqual(normalized, provider)

  for (const id of ['', 'has space', 'x'.repeat(81), '../escape'])
    assert.throws(() => normalizeProvider({ ...provider, id }), ProviderConfigError)

  assert.throws(() => normalizeProvider({ ...provider, name: '   ' }), /供应商名不能为空/)
  assert.throws(
    () => normalizeProvider({ ...provider, kind: 'unknown' }),
    /供应商协议无效/
  )
})

test('目录 id 可缺、可留；旧设置读回来不会多出字段，坏值直接丢弃', () => {
  // Settings saved before the catalog existed have no id, and must not gain one.
  assert.equal('catalogId' in normalizeProvider(provider), false)
  assert.equal(normalizeProvider({ ...provider, catalogId: 'deepseek' }).catalogId, 'deepseek')
  assert.equal(normalizeProvider({ ...provider, catalogId: ' zai ' }).catalogId, 'zai')
  // A hand-edited or newer-build value is dropped, not thrown: the provider
  // still works, it just reads as one configured by hand.
  for (const catalogId of ['', '   ', 'Not A Catalog', 'x'.repeat(41), 'café'])
    assert.equal(
      'catalogId' in normalizeProvider({ ...provider, catalogId }),
      false,
      JSON.stringify(catalogId)
    )
})

test('API key 的 binding 同时绑定协议和规范化地址', () => {
  assert.equal(
    providerBinding({ kind: 'openai', baseURL: 'https://API.example.com/v1/' }),
    'openai:https://api.example.com/v1'
  )
  assert.notEqual(
    providerBinding({ kind: 'openai', baseURL: 'https://example.com/v1' }),
    providerBinding({ kind: 'anthropic', baseURL: 'https://example.com/v1' })
  )
  assert.notEqual(
    providerBinding({ kind: 'openai', baseURL: 'https://example.com/v1' }),
    providerBinding({ kind: 'openai', baseURL: 'https://example.com/v2' })
  )
  assert.equal(
    providerBinding({ kind: 'openai', baseURL: 'http://192.168.1.20:8080/v1/' }),
    'openai:http://192.168.1.20:8080/v1'
  )
})

test('Anthropic 使用 x-api-key，其他协议使用 Bearer，目录里的 Bearer 端点例外', () => {
  assert.deepEqual(providerAuthHeaders({ kind: 'anthropic' }, 'sk-ant'), {
    'x-api-key': 'sk-ant'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'openai' }, 'sk-openai'), {
    authorization: 'Bearer sk-openai'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'ollama' }, 'sk-ollama'), {
    authorization: 'Bearer sk-ollama'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'openai-responses' }, 'sk-r'), {
    authorization: 'Bearer sk-r'
  })
  // Gemini's key has a header of its own, with no catalog entry needed.
  assert.deepEqual(providerAuthHeaders({ kind: 'google' }, 'sk-g'), {
    'x-goog-api-key': 'sk-g'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'anthropic' }, ''), {})
  // MiniMax and Vercel speak the Anthropic protocol with a bearer token.
  assert.deepEqual(
    providerAuthHeaders({ kind: 'anthropic', catalogId: 'minimax' }, 'sk-minimax'),
    { authorization: 'Bearer sk-minimax' }
  )
  assert.deepEqual(
    providerAuthHeaders({ kind: 'anthropic', catalogId: 'anthropic' }, 'sk-ant'),
    { 'x-api-key': 'sk-ant' }
  )
})

test('协议类型只接受五个明确值', () => {
  for (const kind of ['openai', 'openai-responses', 'anthropic', 'google', 'ollama'])
    assert.equal(validateProviderKind(kind), kind)
  assert.throws(() => validateProviderKind('OpenAI'), /供应商协议无效/)
  assert.throws(() => validateProviderKind('gemini'), /供应商协议无效/)
})

test('旧设置里的三个协议照旧读得回来，新协议也合法', () => {
  // No catalogId and no thinking: exactly what a settings file from before the
  // catalog looks like, and it must load without gaining fields.
  for (const kind of ['openai', 'anthropic', 'ollama']) {
    const clean = normalizeProvider({ ...provider, kind })
    assert.equal(clean.kind, kind)
    assert.equal('catalogId' in clean, false)
    assert.equal('thinking' in clean, false)
  }
  for (const kind of ['openai-responses', 'google']) {
    const clean = normalizeProvider({
      ...provider,
      kind,
      thinking: { format: kind === 'google' ? 'google' : 'reasoning_effort', levels: ['low'] }
    })
    assert.equal(clean.kind, kind)
    assert.equal(clean.thinking.format, kind === 'google' ? 'google' : 'reasoning_effort')
  }
})

test('isLocalEndpoint: 回环与私网地址是本地，云端与公网不是', () => {
  for (const url of [
    'http://localhost:11434',
    'http://127.0.0.1:11434',
    'http://127.3.4.5',
    'http://[::1]:11434',
    'http://10.0.0.8:11434',
    'http://192.168.1.20:11434',
    'http://172.16.0.1',
    'http://172.31.255.255'
  ])
    assert.equal(isLocalEndpoint(url), true, url)
  for (const url of [
    'https://ollama.com',
    'https://api.openai.com/v1',
    'http://172.15.0.1',
    'http://172.32.0.1',
    'http://192.169.1.1',
    'http://8.8.8.8',
    'http://10.example.com',
    'not a url',
    ''
  ])
    assert.equal(isLocalEndpoint(url), false, url)
})
