import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import { streamChat } from '../src/main/providers.ts'
import { buildProtocolBody } from '../src/main/protocol.ts'
import { providerAuthHeaders, requestThinkingFormat } from '../src/shared/providerConfig.ts'
import {
  CATALOG_GROUPS,
  PROVIDER_CATALOG,
  catalogAuthStyle,
  catalogEntry,
  catalogEntryById,
  catalogGroups,
  catalogModel,
  catalogModelById,
  catalogModelMeta,
  catalogModelMetaById,
  catalogModels,
  catalogQuirks
} from '../src/shared/providerCatalog.ts'
import { capEndpoint, effectiveContextLimit } from '../src/renderer/src/session.ts'

const THINKING_FORMATS = new Set([
  'reasoning_effort',
  'think',
  'deepseek',
  'qwen',
  'openrouter',
  'google',
  'none'
])

const KINDS = new Set(['openai', 'openai-responses', 'anthropic', 'google', 'ollama'])

/** The provider a catalog entry would create, as the settings page makes it. */
const fromCatalog = (id) => {
  const entry = catalogEntryById(id)
  assert.ok(entry, `目录里没有 ${id}`)
  return {
    id: `p-${entry.id}`,
    name: entry.name,
    kind: entry.kind,
    baseURL: entry.baseURL,
    catalogId: entry.id,
    thinking: { format: entry.format }
  }
}

test('目录本身：id 唯一，地址规范，协议与分组都在已知取值里', () => {
  const ids = new Set()
  const groups = new Set(CATALOG_GROUPS.map((group) => group.id))
  for (const entry of PROVIDER_CATALOG) {
    assert.equal(ids.has(entry.id), false, `重复的 id ${entry.id}`)
    ids.add(entry.id)
    assert.match(entry.id, /^[a-z0-9-]+$/)
    assert.ok(entry.name.trim(), `${entry.id} 没有名字`)
    assert.ok(KINDS.has(entry.kind), entry.id)
    assert.ok(groups.has(entry.group), `${entry.id} 的分组未知`)
    assert.ok(THINKING_FORMATS.has(entry.format), `${entry.id} 的思考格式未知`)

    // An entry whose address the reader has to finish is a template, not a URL:
    // saving it unchanged is refused, so it must carry a placeholder.
    if (entry.needsAddress) {
      assert.match(entry.baseURL, /<[^<>]+>/, `${entry.id} 的地址模板没有占位符`)
      assert.throws(() => new URL(entry.baseURL), entry.id)
    } else {
      const url = new URL(entry.baseURL)
      assert.ok(url.protocol === 'https:' || url.protocol === 'http:', entry.id)
      assert.equal(url.search, '', entry.id)
      assert.equal(url.hash, '', entry.id)
      assert.equal(url.username, '', entry.id)
      assert.equal(entry.baseURL.endsWith('/'), false, `${entry.id} 的地址不该有尾斜杠`)
    }

    // The app appends `/messages` to an Anthropic address, and the SDK pi uses
    // appends `/v1/messages`: the `/v1` has to be in the base URL.
    if (entry.kind === 'anthropic') assert.ok(new URL(entry.baseURL).pathname.endsWith('/v1'), entry.id)
    if (entry.envVar) assert.match(entry.envVar, /^[A-Z0-9_]+$/, entry.id)
    if (entry.auth)
      assert.ok(['bearer', 'x-api-key', 'api-key', 'x-goog-api-key'].includes(entry.auth), entry.id)
  }
})

test('目录模型：窗口和输出上限为正，同一个供应商里模型 id 不重复', () => {
  for (const entry of PROVIDER_CATALOG) {
    const seen = new Set()
    for (const model of entry.models) {
      assert.equal(seen.has(model.id), false, `${entry.id} 重复模型 ${model.id}`)
      seen.add(model.id)
      assert.ok(model.context > 0, `${entry.id}/${model.id} 没有上下文窗口`)
      assert.ok(model.maxOutput > 0, `${entry.id}/${model.id} 没有输出上限`)
      assert.ok(model.maxOutput <= Number.MAX_SAFE_INTEGER, entry.id)
      if (model.levels) {
        assert.ok(Array.isArray(model.levels), entry.id)
        assert.equal(new Set(model.levels).size, model.levels.length, `${entry.id}/${model.id} 档位重复`)
        for (const level of model.levels) assert.ok(level.trim().length > 0, entry.id)
      }
      if (model.format) assert.ok(THINKING_FORMATS.has(model.format), entry.id)
    }
  }
})

test('Anthropic 协议上没有思考档位：这个应用不发 budget_tokens', () => {
  for (const entry of PROVIDER_CATALOG) {
    if (entry.kind === 'anthropic') assert.equal(entry.format, 'none', entry.id)
    for (const model of entry.models) {
      // A catalog model may be routed to Anthropic on an otherwise OpenAI entry.
      if ((model.kind ?? entry.kind) !== 'anthropic') continue
      assert.equal(model.levels, undefined, `${entry.id}/${model.id}`)
      assert.equal(model.format, undefined, `${entry.id}/${model.id}`)
    }
  }
})

test('catalogEntry 只认协议仍相同的条目', () => {
  const entry = catalogEntry({ kind: 'openai', catalogId: 'deepseek' })
  assert.equal(entry?.id, 'deepseek')
  // A reader who switched the protocol no longer speaks that entry's dialect.
  assert.equal(catalogEntry({ kind: 'anthropic', catalogId: 'deepseek' }), undefined)
  assert.equal(catalogEntry({ kind: 'openai', catalogId: 'nope' }), undefined)
  assert.equal(catalogEntry({ kind: 'openai' }), undefined)
  assert.equal(catalogEntry(undefined), undefined)
})

test('目录给出模型清单、上下文窗口与思考档位，自定义供应商没有', () => {
  const deepseek = { kind: 'openai', catalogId: 'deepseek' }
  assert.deepEqual(
    catalogModels(deepseek)?.map((model) => model.id),
    ['deepseek-flash', 'deepseek-v4-pro']
  )
  assert.equal(catalogModels(deepseek)?.[0].contextWindow, 1000000)
  assert.deepEqual(catalogModelMeta(deepseek, 'deepseek-v4-pro'), {
    contextLength: 1000000,
    values: ['high', 'max'],
    vision: false
  })
  // Cannot think: the control says so with an empty list, like Ollama's `false`.
  assert.deepEqual(catalogModelMeta({ kind: 'openai', catalogId: 'groq' }, 'llama-3.1-8b-instant'), {
    contextLength: 131072,
    values: [],
    vision: false
  })
  // A dialect with no switch has no levels, only the window.
  assert.deepEqual(catalogModelMeta({ kind: 'openai', catalogId: 'together' }, 'moonshotai/Kimi-K3'), {
    contextLength: 1048576,
    vision: true
  })
  assert.equal(catalogModelMeta(deepseek, 'not-in-catalog'), undefined)
  assert.equal(catalogModels({ kind: 'openai' }), undefined)
  // Ollama publishes its own list; the catalog only carries the entry.
  assert.equal(catalogModels({ kind: 'ollama', catalogId: 'ollama' }), undefined)
  assert.equal(catalogModel(catalogEntryById('deepseek'), 'deepseek-flash')?.context, 1000000)
})

test('catalogModelById：精确 id 或去掉一层厂名前缀，官方条目优先', () => {
  // OpenAI's own row and Command Code both carry the bare id.
  const bare = catalogModelById('gpt-6.1-terra')
  assert.equal(bare?.entry.id, 'openai')
  assert.equal(bare?.model.context, 272000)
  assert.deepEqual(catalogModelMetaById('gpt-6.1-terra', 'openai'), {
    contextLength: 272000,
    values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    vision: true
  })
  // One vendor prefix is stripped. OpenRouter's own `openai/...` row loses to
  // OpenAI's entry, so the prefixed id gets the same answer.
  assert.equal(catalogModelById('openai/gpt-6.1-terra')?.entry.id, 'openai')
  assert.deepEqual(
    catalogModelMetaById('openai/gpt-6.1-terra', 'openai'),
    catalogModelMetaById('gpt-6.1-terra', 'openai')
  )
  // Exactly one id, no fuzzy matching: a date suffix or another case is another model.
  assert.equal(catalogModelById('gpt-6.1-terra-2026-05-01'), undefined)
  assert.equal(catalogModelById('GPT-6.1-Terra'), undefined)
  assert.equal(catalogModelById(''), undefined)
  assert.equal(catalogModelById('openai/'), undefined)
  // An id only a gateway lists resolves to that gateway.
  assert.equal(catalogModelById('openai/gpt-6.1-terra:batch')?.entry.id, 'openrouter')
  // The vendor's own row wins over a token plan that resells it.
  assert.equal(catalogModelById('deepseek/deepseek-v4-pro')?.entry.id, 'deepseek')
})

test('catalogModelMetaById：只借这个协议能发出去的档位', () => {
  // Gemini's levels are semantic names a chat request cannot send, and Anthropic
  // publishes none for this app: both are no match, and the probe still runs.
  assert.equal(catalogModelMetaById('gemini-2.5-flash', 'openai'), undefined)
  assert.equal(catalogModelMetaById('claude-sonnet-4-6', 'openai'), undefined)
  // So is a model whose dialect writes efforts but has no recorded levels.
  assert.equal(catalogModelMetaById('aion-labs/aion-2.0', 'openai'), undefined)
  assert.equal(catalogModelMetaById('not-in-catalog', 'openai'), undefined)

  // A Responses request sends the same effort names as chat/completions.
  assert.deepEqual(
    catalogModelMetaById('gpt-6.1-terra', 'openai-responses'),
    catalogModelMetaById('gpt-6.1-terra', 'openai')
  )
  // A Gemini request sends Gemini's own names, so the Google row is the match.
  assert.deepEqual(catalogModelMetaById('gemini-2.5-flash', 'google'), {
    contextLength: 1048576,
    values: ['minimal', 'low', 'medium', 'high', 'false'],
    vision: true
  })
  // The dialects do not cross: an effort name is not a Gemini level, and the
  // reverse. Anthropic and Ollama never borrow a level from here.
  assert.equal(catalogModelMetaById('gemini-2.5-flash', 'openai-responses'), undefined)
  assert.equal(catalogModelMetaById('gpt-6.1-terra', 'google'), undefined)
  assert.equal(catalogModelMetaById('claude-sonnet-4-6', 'anthropic'), undefined)
  assert.equal(catalogModelMetaById('gpt-6.1-terra', 'ollama'), undefined)
})

test('窗口的取舍：目录给出窗口，预设上限仍然优先，本机 Ollama 仍封顶', () => {
  const provider = { kind: 'openai', catalogId: 'deepseek' }
  const meta = catalogModelMeta(provider, 'deepseek-v4-pro')
  const limit = effectiveContextLimit(0, meta.contextLength, capEndpoint(provider))
  assert.equal(limit, 1000000)
  // A preset's own ceiling is the reader's decision and wins over the model.
  assert.equal(effectiveContextLimit(32000, meta.contextLength, capEndpoint(provider)), 32000)
  // Only Ollama is told a window, so only a local address is capped.
  assert.equal(
    effectiveContextLimit(0, 131072, capEndpoint({ kind: 'ollama', baseURL: 'http://localhost:11434' })),
    32768
  )
})

test('requestThinkingFormat：目录优先，自定义供应商仍按自己的声明', () => {
  // Per-model dialects: pi's model data says Kimi K2.6 speaks DeepSeek's
  // thinking switch while Kimi K3 takes reasoning_effort, on one provider.
  const moonshot = { ...fromCatalog('moonshotai'), thinking: { format: 'openrouter' } }
  assert.equal(requestThinkingFormat(moonshot, 'kimi-k2.6'), 'deepseek')
  assert.equal(requestThinkingFormat(moonshot, 'kimi-k3'), 'reasoning_effort')
  // A model the entry does not list falls back to the provider-wide dialect.
  assert.equal(requestThinkingFormat(moonshot, 'not-in-catalog'), 'none')
  // A custom provider keeps what the reader declared.
  assert.equal(
    requestThinkingFormat({ kind: 'openai', thinking: { format: 'qwen' } }, 'x'),
    'qwen'
  )
  assert.equal(requestThinkingFormat({ kind: 'openai' }, 'x'), 'reasoning_effort')
  // Anthropic's thinking needs budget_tokens, which this app does not send.
  assert.equal(requestThinkingFormat(fromCatalog('anthropic'), 'claude-opus-5'), 'none')
  assert.equal(requestThinkingFormat(fromCatalog('ollama'), 'llama3'), 'think')
  // Responses declares efforts; Gemini its own thinkingConfig dialect.
  assert.equal(requestThinkingFormat(fromCatalog('openai'), 'gpt-5'), 'reasoning_effort')
  assert.equal(requestThinkingFormat(fromCatalog('google'), 'gemini-3.1-pro-preview'), 'google')
})

test('新目录项：OpenAI / xAI / Meta 的 Responses，Gemini，Mistral', () => {
  for (const id of ['openai', 'xai', 'meta']) {
    const entry = catalogEntryById(id)
    assert.equal(entry.kind, 'openai-responses', id)
    assert.equal(entry.auth, undefined, id)
    assert.ok(entry.models.length > 0, id)
  }
  assert.equal(catalogEntryById('openai').baseURL, 'https://api.openai.com/v1')
  assert.equal(catalogEntryById('xai').baseURL, 'https://api.x.ai/v1')
  assert.equal(catalogEntryById('meta').baseURL, 'https://api.meta.ai/v1')

  // Azure: the address is the reader's resource name, and the model id is the
  // deployment name, so the list is a hint rather than the closed set.
  const azure = catalogEntryById('azure')
  assert.equal(azure.needsAddress, true)
  assert.equal(azure.freeModel, true)
  assert.equal(azure.auth, 'api-key')
  assert.match(azure.baseURL, /^https:\/\/<resource>\.openai\.azure\.com\/openai\/v1$/)
  assert.ok(catalogModels(fromCatalog('azure')).length > 0)

  // Gemini's levels are semantic names; the request decides budget or level.
  assert.equal(catalogEntryById('google').auth, 'x-goog-api-key')
  assert.deepEqual(catalogModelMeta(fromCatalog('google'), 'gemini-3.1-pro-preview'), {
    contextLength: 1048576,
    values: ['low', 'medium', 'high'],
    vision: true
  })
  assert.deepEqual(catalogModelMeta(fromCatalog('google'), 'gemini-2.5-flash'), {
    contextLength: 1048576,
    values: ['minimal', 'low', 'medium', 'high', 'false'],
    vision: true
  })
  // A model with no thinking switch says so with an empty list.
  assert.deepEqual(catalogModelMeta(fromCatalog('openai'), 'gpt-4o'), {
    contextLength: 128000,
    values: [],
    vision: true
  })

  // Mistral keeps its efforts; only the id rule is different.
  assert.equal(catalogEntryById('mistral').kind, 'openai')
  assert.deepEqual(catalogModelMeta(fromCatalog('mistral'), 'mistral-large-4'), {
    contextLength: 1048576,
    values: ['low', 'medium', 'high'],
    vision: true
  })
})

test('请求：Responses 落在 /responses，Gemini 落在 models/<id>:streamGenerateContent', async (t) => {
  const done = 'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
  const openai = await send(t, fromCatalog('openai'), 'gpt-5', {}, done)
  assert.equal(openai.url, '/v1/responses')
  assert.equal(openai.headers.authorization, 'Bearer sk-test')
  assert.equal(openai.body.model, 'gpt-5')
  assert.equal(openai.body.stream, true)
  assert.equal(openai.body.store, false)

  const azure = await send(t, fromCatalog('azure'), 'my-deployment', {}, done)
  assert.equal(azure.url, '/openai/v1/responses')
  assert.equal(azure.headers['api-key'], 'sk-test')
  assert.equal(azure.headers.authorization, undefined)
  assert.equal(azure.body.model, 'my-deployment')

  const google = await send(t, fromCatalog('google'), 'gemini-3-flash-preview')
  assert.equal(
    google.url,
    '/v1beta/models/gemini-3-flash-preview:streamGenerateContent?alt=sse'
  )
  assert.equal(google.headers['x-goog-api-key'], 'sk-test')
  assert.equal(google.body.model, undefined)
  assert.ok(Array.isArray(google.body.contents))
})

test('catalogAuthStyle：Anthropic 协议里 MiniMax 与 Vercel 要 Bearer', () => {
  assert.equal(catalogAuthStyle({ kind: 'anthropic', catalogId: 'minimax' }), 'bearer')
  assert.equal(catalogAuthStyle({ kind: 'anthropic', catalogId: 'minimax-cn' }), 'bearer')
  assert.equal(catalogAuthStyle({ kind: 'anthropic', catalogId: 'vercel-ai-gateway' }), 'bearer')
  assert.equal(catalogAuthStyle({ kind: 'anthropic', catalogId: 'anthropic' }), 'x-api-key')
  // Azure takes its key in an `api-key` header; Gemini in `x-goog-api-key`.
  assert.equal(catalogAuthStyle({ kind: 'openai-responses', catalogId: 'azure' }), 'api-key')
  assert.equal(catalogAuthStyle({ kind: 'google', catalogId: 'google' }), 'x-goog-api-key')
  assert.equal(catalogAuthStyle({ kind: 'openai-responses', catalogId: 'openai' }), 'bearer')
  // No entry: the protocol's own header.
  assert.equal(catalogAuthStyle({ kind: 'anthropic' }), 'x-api-key')
  assert.equal(catalogAuthStyle({ kind: 'openai' }), 'bearer')
  assert.equal(catalogAuthStyle({ kind: 'google' }), 'x-goog-api-key')
})

test('认证头：目录里的 Bearer 端点不用 x-api-key', () => {
  assert.deepEqual(providerAuthHeaders({ kind: 'anthropic', catalogId: 'minimax' }, 'sk-1'), {
    authorization: 'Bearer sk-1'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'anthropic', catalogId: 'anthropic' }, 'sk-2'), {
    'x-api-key': 'sk-2'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'openai', catalogId: 'deepseek' }, 'sk-3'), {
    authorization: 'Bearer sk-3'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'openai-responses', catalogId: 'azure' }, 'sk-4'), {
    'api-key': 'sk-4'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'google', catalogId: 'google' }, 'sk-5'), {
    'x-goog-api-key': 'sk-5'
  })
  assert.deepEqual(providerAuthHeaders({ kind: 'anthropic', catalogId: 'minimax' }, ''), {})
})

test('catalogQuirks：拒绝温度的模型、以及比 ANSWER_TOKENS 小的输出上限', () => {
  assert.deepEqual(
    catalogQuirks({ kind: 'anthropic', catalogId: 'anthropic' }, 'claude-opus-5'),
    { omitTemperature: true, maxOutput: 128000 }
  )
  assert.deepEqual(
    catalogQuirks({ kind: 'anthropic', catalogId: 'anthropic' }, 'claude-haiku-4-5'),
    { maxOutput: 64000 }
  )
  // A custom provider has no declared quirks; neither has an unknown model.
  assert.deepEqual(catalogQuirks({ kind: 'anthropic' }, 'claude-opus-5'), {})
  assert.deepEqual(catalogQuirks({ kind: 'anthropic', catalogId: 'anthropic' }, 'nope'), {})
})

test('catalogGroups：分组顺序固定，搜索匹配名字、id 和地址', () => {
  const all = catalogGroups()
  assert.deepEqual(
    all.map((group) => group.id),
    ['cn', 'global', 'gateway', 'local']
  )
  assert.ok(all.every((group) => group.providers.length > 0))
  assert.ok(all.find((group) => group.id === 'gateway').providers.some((p) => p.id === 'openrouter'))
  assert.deepEqual(
    catalogGroups('moonshot').flatMap((group) => group.providers.map((p) => p.id)),
    ['moonshotai-cn', 'moonshotai']
  )
  assert.deepEqual(
    catalogGroups('api.deepseek.com').flatMap((group) => group.providers.map((p) => p.id)),
    ['deepseek']
  )
  assert.deepEqual(catalogGroups('no-such-provider'), [])
  // Case is folded, so "deepseek" and "DeepSeek" find the same row.
  assert.equal(catalogGroups('DEEPSEEK').length, 1)
})

/** Serves one POST per request and remembers what arrived. */
async function mockEndpoint(t, reply = 'data: [DONE]\n\n') {
  const requests = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(raw || '{}') })
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(reply)
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return { port: server.address().port, requests }
}

/** One real request through streamChat, pointed at the local fake. */
async function send(t, provider, model, extra = {}, reply) {
  const { port, requests } = await mockEndpoint(t, reply)
  const local = { ...provider, baseURL: `${provider.baseURL.replace(/^https?:\/\/[^/]+/, `http://127.0.0.1:${port}`)}` }
  await streamChat(
    {
      requestId: 'r1',
      provider: local,
      model,
      temperature: 0.5,
      messages: [{ role: 'user', content: '问' }],
      ...extra
    },
    'sk-test',
    () => undefined,
    new AbortController().signal
  )
  return requests[0]
}

test('请求：MiniMax 的 Anthropic 端点用 Bearer，地址落在 /v1/messages', async (t) => {
  const sent = await send(t, fromCatalog('minimax'), 'MiniMax-M3')
  assert.equal(sent.url, '/anthropic/v1/messages')
  assert.equal(sent.headers.authorization, 'Bearer sk-test')
  assert.equal(sent.headers['x-api-key'], undefined)
  assert.equal(sent.headers['anthropic-version'], '2023-06-01')
  assert.equal(sent.body.max_tokens, 8192)
  assert.equal(sent.body.temperature, 0.5)
})

test('请求：拒绝温度的模型不发 temperature，输出上限压到模型自己的上限', async (t) => {
  const claude = await send(t, fromCatalog('anthropic'), 'claude-opus-5')
  assert.equal(claude.headers['x-api-key'], 'sk-test')
  assert.equal(claude.headers.authorization, undefined)
  assert.equal('temperature' in claude.body, false)
  assert.equal(claude.body.max_tokens, 8192)

  // Vercel lists models with a 4000-token output: asking for 8192 is a 400.
  const small = await send(t, fromCatalog('vercel-ai-gateway'), 'mistral/codestral')
  assert.equal(small.body.max_tokens, 4000)
})

test('请求：思考方言按模型走，档位只发这个方言认识的东西', async (t) => {
  // DeepSeek: thinking object plus the effort.
  const deepseek = await send(t, fromCatalog('deepseek'), 'deepseek-v4-pro', { think: 'high' })
  assert.deepEqual(deepseek.body.thinking, { type: 'enabled' })
  assert.equal(deepseek.body.reasoning_effort, 'high')

  // Z.ai's GLM-4.7 cannot take an effort, only the switch; "false" is off.
  const zai = await send(t, fromCatalog('zai'), 'glm-4.7', { think: 'false' })
  assert.deepEqual(zai.body.thinking, { type: 'disabled' })
  assert.equal('reasoning_effort' in zai.body, false)

  // Kimi K2.6 on Moonshot is the same switch.
  const moonshot = await send(t, fromCatalog('moonshotai'), 'kimi-k2.6', { think: 'true' })
  assert.deepEqual(moonshot.body.thinking, { type: 'enabled' })
  assert.equal('reasoning_effort' in moonshot.body, false)

  // Kimi K3 on the same provider takes reasoning_effort, no thinking object.
  const kimi = await send(t, fromCatalog('moonshotai'), 'kimi-k3', { think: 'high' })
  assert.equal(kimi.body.reasoning_effort, 'high')
  assert.equal('thinking' in kimi.body, false)

  // Together's dialect (`reasoning: { enabled }`) is not ported: send nothing
  // rather than a field the endpoint would reject.
  const together = await send(t, fromCatalog('together'), 'moonshotai/Kimi-K3', { think: 'high' })
  assert.equal('reasoning' in together.body, false)
  assert.equal('reasoning_effort' in together.body, false)
  assert.equal('thinking' in together.body, false)
})

test('请求：Kimi K3 这类模型要求助手消息带回本轮思考，别的模型不回传', async (t) => {
  const round = [
    { role: 'user', content: '问' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 'c1', name: 'read', args: '{"path":"a"}' }],
      reasoning: '先读文件'
    },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' }
  ]
  const kimi = await send(t, fromCatalog('moonshotai'), 'kimi-k3', { messages: round })
  assert.equal(kimi.body.messages[1].reasoning_content, '先读文件')

  // Together lists the same model but does not ask for the reasoning back.
  const together = await send(t, fromCatalog('together'), 'moonshotai/Kimi-K3', { messages: round })
  assert.equal(together.body.messages[1].reasoning_content, undefined)
})

test('请求体本身不需要目录：自定义供应商照旧用声明', () => {
  const body = buildProtocolBody({
    kind: 'openai',
    thinkingFormat: requestThinkingFormat({ kind: 'openai', thinking: { format: 'qwen' } }, 'm'),
    model: 'm',
    temperature: 0.5,
    messages: [{ role: 'user', content: '问' }],
    think: 'high'
  })
  assert.equal(body.enable_thinking, true)
  assert.equal(body.reasoning_effort, 'high')
})
