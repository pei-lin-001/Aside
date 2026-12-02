import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import { streamChat } from '../src/main/providers.ts'
import { buildProtocolBody, chatEndpoint } from '../src/main/protocol.ts'
import {
  normalizeProvider,
  providerAuthHeaders,
  providerBinding,
  requestKind,
  requestThinkingFormat
} from '../src/shared/providerConfig.ts'
import {
  catalogEntry,
  catalogEntryById,
  catalogModels,
  mergeModelLists
} from '../src/shared/providerCatalog.ts'
import {
  COMMAND_CODE_BASE_URL,
  COMMAND_CODE_PROVIDER,
  commandCodeModelList
} from '../src/shared/providerCatalogCommandCode.ts'
import { describeError } from '../src/shared/errors.ts'

/** The provider the catalog entry creates, as the settings page makes it. */
const provider = (extra = {}) => ({
  id: 'p-commandcode',
  name: 'Command Code',
  kind: 'openai',
  baseURL: COMMAND_CODE_BASE_URL,
  catalogId: 'commandcode',
  ...extra
})

/** Serves one POST and remembers what arrived; the path keeps the catalog's. */
async function mockEndpoint(t, { status = 200, body = null } = {}) {
  const requests = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(raw || '{}') })
      if (status !== 200) {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(typeof body === 'string' ? body : JSON.stringify(body ?? {}))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return { port: server.address().port, requests }
}

/** The same provider, pointed at the fake while keeping /provider/v1. */
const local = (port, extra = {}) => ({
  ...provider(extra),
  baseURL: COMMAND_CODE_BASE_URL.replace(/^https:\/\/[^/]+/, `http://127.0.0.1:${port}`)
})

async function send(t, model, extra = {}, providerExtra = {}) {
  const { port, requests } = await mockEndpoint(t)
  await streamChat(
    {
      requestId: 'r1',
      provider: local(port, providerExtra),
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

test('目录：Command Code 在聚合与网关，快照里 105 个聊天模型都可用', () => {
  const entry = catalogEntryById('commandcode')
  assert.equal(entry, COMMAND_CODE_PROVIDER)
  assert.equal(entry.name, 'Command Code')
  assert.equal(entry.group, 'gateway')
  assert.equal(entry.kind, 'openai')
  assert.equal(entry.baseURL, 'https://api.commandcode.ai/provider/v1')
  assert.equal(entry.models.length, 105)

  const ids = new Set()
  for (const model of entry.models) {
    assert.equal(ids.has(model.id), false, `重复的模型 ${model.id}`)
    ids.add(model.id)
    assert.ok(model.context > 0, `${model.id} 没有上下文窗口`)
    assert.ok(model.maxOutput > 0, `${model.id} 没有输出上限`)
    // A decision model answers with probabilities on /systemone, never text.
    assert.equal(/typesafe|jev|systemone/i.test(model.id), false, model.id)
    // Claude models answer only on /messages; everything else keeps the entry's
    // own kind. This is the whole point of the per-model override.
    assert.equal(model.kind, model.id.startsWith('claude-') ? 'anthropic' : undefined, model.id)
  }
  assert.ok(ids.has('gpt-6-astra'))
  assert.ok(ids.has('claude-sonnet-5'))
  // One key serves both protocols.
  assert.equal(providerAuthHeaders(provider(), 'sk-test').authorization, 'Bearer sk-test')
  assert.equal(providerAuthHeaders(provider(), 'sk-test')['x-api-key'], undefined)
  assert.equal(entry.zdr, true)
})

test('requestKind：聊天模型走 OpenAI，只有 messages 的走 Anthropic，读者改协议后目录闭嘴', () => {
  assert.equal(requestKind(provider(), 'claude-sonnet-5'), 'anthropic')
  assert.equal(requestKind(provider(), 'claude-haiku-4-5-20251001'), 'anthropic')
  assert.equal(requestKind(provider(), 'gpt-6-astra'), 'openai')
  assert.equal(requestKind(provider(), 'deepseek/deepseek-v4.1-flash'), 'openai')
  // A model the snapshot predates still follows its family's endpoint.
  assert.equal(requestKind(provider(), 'claude-sonnet-6-future'), 'anthropic')
  assert.equal(requestKind(provider(), 'some-new-model'), 'openai')
  // No model chosen yet: nothing to override.
  assert.equal(requestKind(provider()), 'openai')
  // The reader switched the protocol: the entry no longer speaks for it, and the
  // catalog falls silent instead of pulling the request back.
  assert.equal(requestKind(provider({ kind: 'anthropic' }), 'gpt-6-astra'), 'anthropic')
  assert.equal(catalogEntry(provider({ kind: 'anthropic' })), undefined)
  // A hand-configured provider has no entry to consult.
  assert.equal(requestKind({ kind: 'openai' }, 'claude-sonnet-5'), 'openai')

  // The thinking dialect follows the same resolution: the Anthropic path takes no
  // level, the chat path keeps the entry's dialect.
  assert.equal(requestThinkingFormat(provider(), 'claude-sonnet-5'), 'none')
  assert.equal(requestThinkingFormat(provider(), 'gpt-6-astra'), 'reasoning_effort')
  assert.equal(requestThinkingFormat(provider(), 'deepseek/deepseek-v4-pro'), 'deepseek')
})

test('地址：一个 base 拼出两个端点，末尾斜杠被规范化', () => {
  assert.equal(
    chatEndpoint(COMMAND_CODE_BASE_URL, requestKind(provider(), 'claude-sonnet-5')),
    'https://api.commandcode.ai/provider/v1/messages'
  )
  assert.equal(
    chatEndpoint(COMMAND_CODE_BASE_URL, requestKind(provider(), 'gpt-6-astra')),
    'https://api.commandcode.ai/provider/v1/chat/completions'
  )
  assert.equal(
    chatEndpoint(`${COMMAND_CODE_BASE_URL}/`, 'anthropic'),
    'https://api.commandcode.ai/provider/v1/messages'
  )
})

test('请求：Claude 模型落在 /messages，同一把 key 仍是 Bearer，温度钳到 1', async (t) => {
  const sent = await send(t, 'claude-sonnet-4-6', { temperature: 1.7 }, { zdr: true })
  assert.equal(sent.url, '/provider/v1/messages')
  assert.equal(sent.headers.authorization, 'Bearer sk-test')
  assert.equal(sent.headers['x-api-key'], undefined)
  assert.equal(sent.headers['anthropic-version'], '2023-06-01')
  assert.equal(sent.headers['x-cmd-zdr'], '1')
  assert.equal(sent.body.model, 'claude-sonnet-4-6')
  assert.equal(sent.body.stream, true)
  assert.equal(sent.body.max_tokens, 8192)
  assert.equal(sent.body.temperature, 1)
})

test('请求：GPT 模型走 /chat/completions，思考档位按目录的方言发出', async (t) => {
  const sent = await send(t, 'gpt-6-astra', { think: 'high' })
  assert.equal(sent.url, '/provider/v1/chat/completions')
  assert.equal(sent.headers.authorization, 'Bearer sk-test')
  assert.equal(sent.headers['anthropic-version'], undefined)
  assert.equal(sent.headers['x-cmd-zdr'], undefined)
  assert.equal(sent.body.reasoning_effort, 'high')
  assert.equal(sent.body.max_tokens, undefined)
})

test('请求：DeepSeek 的模型用它的 thinking 方言，工具轮回传本轮推理', async (t) => {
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
  const sent = await send(t, 'deepseek/deepseek-v4-pro', { think: 'max', messages: round })
  assert.equal(sent.url, '/provider/v1/chat/completions')
  assert.deepEqual(sent.body.thinking, { type: 'enabled' })
  assert.equal(sent.body.reasoning_effort, 'max')
  assert.equal(sent.body.messages[1].reasoning_content, '先读文件')
})

test('请求体：模型级协议切换后仍按目录找 quirks（拒绝温度的模型）', () => {
  const switched = buildProtocolBody({
    kind: 'anthropic',
    providerKind: 'openai',
    catalogId: 'commandcode',
    model: 'claude-sonnet-5-5',
    temperature: 0.5,
    messages: [{ role: 'user', content: '问' }]
  })
  assert.equal('temperature' in switched, false)
  assert.equal(switched.max_tokens, 8192)
  // Without the provider's own kind the entry cannot be found, which is exactly
  // what the extra field prevents.
  const entryLost = buildProtocolBody({
    kind: 'anthropic',
    catalogId: 'commandcode',
    model: 'claude-sonnet-5-5',
    temperature: 0.5,
    messages: [{ role: 'user', content: '问' }]
  })
  assert.equal('temperature' in entryLost, true)
})

test('一把 key 服务两个端点：绑定只看协议和地址，切换模型不重新要 key', () => {
  // The binding is what a stored secret is checked against; a model never enters
  // it, so a Claude model and a GPT model share the same saved key.
  assert.equal(providerBinding(provider()), 'openai:https://api.commandcode.ai/provider/v1')
  assert.equal(providerBinding(provider()), providerBinding(provider({ zdr: true })))
  // No model, no protocol switch, nothing to rebind.
  assert.equal(providerBinding({ kind: 'anthropic', baseURL: COMMAND_CODE_BASE_URL }),
    'anthropic:https://api.commandcode.ai/provider/v1')
  // The switch travels with the provider; absent reads as off.
  assert.deepEqual(normalizeProvider(provider({ zdr: true })), provider({ zdr: true }))
  assert.equal('zdr' in normalizeProvider(provider()), false)
})

test('/models 合并：快照已知的 id 用快照，新 id 补窗口，决策与不能用 chat 的丢掉', () => {
  const live = commandCodeModelList({
    data: [
      {
        id: 'claude-sonnet-5',
        name: 'Claude Sonnet 5 (live)',
        context_length: 1,
        supported_endpoints: ['/messages']
      },
      {
        id: 'claude-sonnet-6',
        name: 'Claude Sonnet 6',
        context_length: 1200000,
        supported_endpoints: ['/messages']
      },
      { id: 'typesafe/jev', name: 'Jev', context_length: 1000000, supported_endpoints: [] },
      {
        id: 'systemone-beta',
        name: 'System One',
        context_length: 8000,
        supported_endpoints: ['/chat/completions']
      },
      { id: 'responses-only', name: 'Responses', context_length: 8000, supported_endpoints: ['/responses'] },
      { id: 'no-endpoints', name: 'None', context_length: 8000 },
      { id: 'claude-sonnet-6', name: 'Claude Sonnet 6', context_length: 1200000, supported_endpoints: ['/messages'] }
    ]
  })
  assert.deepEqual(
    live.map((model) => model.id),
    ['claude-sonnet-5', 'claude-sonnet-6']
  )
  assert.deepEqual(live[1], {
    id: 'claude-sonnet-6',
    name: 'Claude Sonnet 6',
    contextWindow: 1200000
  })

  const snapshot = catalogModels(provider())
  const merged = mergeModelLists(snapshot, live)
  assert.equal(merged.length, snapshot.length + 1)
  // The snapshot wins for a known id: its window and quirks are the curated ones.
  assert.equal(merged[0].contextWindow, 1000000)
  assert.equal(merged.at(-1).id, 'claude-sonnet-6')
  assert.equal(merged.at(-1).contextWindow, 1200000)

  // A malformed or empty answer adds nothing instead of throwing.
  assert.deepEqual(commandCodeModelList(null), [])
  assert.deepEqual(commandCodeModelList({ data: 'nope' }), [])
  assert.deepEqual(mergeModelLists(snapshot, []), snapshot)
})

test('错误：Command Code 的响应走通用规则，没有专属文案', () => {
  const envelope = (error) => JSON.stringify({ error })
  const describe = (status, body, model = 'm') =>
    describeError(new Error(`Command Code ${status}: ${body}`), {
      provider: { id: 'p-commandcode', name: 'Command Code' },
      model
    }).text
  // The model is missing from the endpoint, said with a code any gateway may send.
  assert.equal(
    describe(
      400,
      envelope({ type: 'invalid_request_error', code: 'unsupported_model', message: 'nope' }),
      'ghost-model'
    ),
    'Command Code 没有模型 ghost-model'
  )
  assert.equal(
    describe(403, envelope({ code: 'upgrade_required', message: 'upgrade' })),
    'Command Code 额度不足'
  )
  // A ZDR refusal has no rule of its own: it is a 422 the endpoint turned down.
  assert.equal(
    describe(
      422,
      envelope({ code: 'cmd_zdr_no_providers', message: 'zero data retention unavailable' })
    ),
    'Command Code 拒绝了请求，检查设置'
  )
  // Anthropic's envelope carries no code; the wrong-endpoint 400 still reads.
  assert.equal(
    describe(
      400,
      JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'bad' } })
    ),
    'Command Code 拒绝了请求，检查设置'
  )
  assert.equal(describe(500, envelope({ type: 'server_error', message: 'down' })), 'Command Code 500 暂时不可用，稍后再试')
  assert.equal(describe(400, 'not json'), 'Command Code 拒绝了请求，检查设置')
})

test('错误：状态码的文案走到对话里，而不是只留在解析函数里', async (t) => {
  const { port } = await mockEndpoint(t, {
    status: 403,
    body: { error: { type: 'permission_error', code: 'upgrade_required', message: 'upgrade' } }
  })
  await assert.rejects(
    streamChat(
      {
        requestId: 'r1',
        provider: local(port),
        model: 'gpt-6-astra',
        temperature: 0.5,
        messages: [{ role: 'user', content: '问' }]
      },
      'sk-test',
      () => undefined,
      new AbortController().signal
    ),
    (error) => {
      // The endpoint's own HTTP failure keeps the one shape every provider
      // throws; the Chinese sentence is made later, at display time.
      assert.match(error.message, /^Command Code 403: \{/)
      assert.equal(
        describeError(error, {
          provider: { id: 'p-commandcode', name: 'Command Code' },
          model: 'gpt-6-astra'
        }).text,
        'Command Code 额度不足'
      )
      return true
    }
  )
})

test('ZDR：只在这个条目上、只在打开时，才发 x-cmd-zdr', async (t) => {
  const { port, requests } = await mockEndpoint(t)
  const run = (providerExtra) =>
    streamChat(
      {
        requestId: 'r1',
        provider: local(port, providerExtra),
        model: 'claude-sonnet-5',
        temperature: 0.5,
        messages: [{ role: 'user', content: '问' }]
      },
      'sk-test',
      () => undefined,
      new AbortController().signal
    )
  await run({ zdr: true })
  await run({})
  // A provider of another entry cannot smuggle the header in.
  await streamChat(
    {
      requestId: 'r1',
      provider: { ...local(port, { zdr: true }), catalogId: 'deepseek' },
      model: 'deepseek-flash',
      temperature: 0.5,
      messages: [{ role: 'user', content: '问' }]
    },
    'sk-test',
    () => undefined,
    new AbortController().signal
  )

  assert.equal(requests[0].headers['x-cmd-zdr'], '1')
  assert.equal(requests[1].headers['x-cmd-zdr'], undefined)
  assert.equal(requests[2].headers['x-cmd-zdr'], undefined)
})
