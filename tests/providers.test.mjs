import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'

import { streamChat } from '../src/main/providers.ts'

/** Serves one POST /chat/completions with the given body chunks. */
async function mockSSE(t, chunks, status = 200, body = null) {
  const requests = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(raw || '{}') })
      if (status !== 200) {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body ?? {}))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const chunk of chunks) res.write(chunk)
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return { port: server.address().port, requests }
}

const provider = (port, kind = 'openai') => ({
  id: 'p',
  name: 'Mock',
  kind,
  baseURL: `http://127.0.0.1:${port}/v1`
})

const request = (port, kind) => ({
  requestId: 'r1',
  provider: provider(port, kind),
  model: 'mock-model',
  temperature: 0.7,
  messages: [{ role: 'user', content: 'hi' }]
})

test('SSE 增量按 channel 分流，并解析出工具调用', async (t) => {
  const { port, requests } = await mockSSE(t, [
    'data: {"choices":[{"delta":{"reasoning_content":"想一下"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read","arguments":"{\\"path\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a.md\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ])

  const events = []
  const { calls } = await streamChat(
    request(port),
    'secret-key',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )

  assert.deepEqual(events, [
    ['thinking', '想一下'],
    ['answer', '你'],
    ['answer', '好']
  ])
  assert.deepEqual(calls, [{ id: 'c1', name: 'read', args: '{"path":"a.md"}' }])
  assert.equal(requests[0].url, '/v1/chat/completions')
  assert.equal(requests[0].headers.authorization, 'Bearer secret-key')
  assert.equal(requests[0].body.stream, true)
  assert.equal(requests[0].body.model, 'mock-model')
})

test('没有 index 的并行工具调用不会被合并到同一个槽位', async (t) => {
  const { port } = await mockSSE(t, [
    'data: {"choices":[{"delta":{"tool_calls":[{"id":"a","function":{"name":"read","arguments":"{\\"path\\":\\"a\\"}"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"id":"b","function":{"name":"grep","arguments":"{\\"pattern\\":\\"b\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ])

  const { calls } = await streamChat(request(port), 'k', () => undefined, new AbortController().signal)
  assert.deepEqual(
    calls.map((call) => [call.name, call.args]),
    [
      ['read', '{"path":"a"}'],
      ['grep', '{"pattern":"b"}']
    ]
  )
})

test('Ollama NDJSON 的思考与正文分区，工具参数已结构化', async (t) => {
  const { port } = await mockSSE(t, [
    '{"message":{"thinking":"嗯"},"done":false}\n',
    '{"message":{"content":"好"},"done":false}\n',
    '{"message":{"tool_calls":[{"function":{"name":"ls","arguments":{"path":"."}}}]},"done":true}\n'
  ])

  const events = []
  const { calls } = await streamChat(
    request(port, 'ollama'),
    '',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )

  assert.deepEqual(events, [
    ['thinking', '嗯'],
    ['answer', '好']
  ])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'ls')
  assert.equal(calls[0].args, '{"path":"."}')
  assert.ok(calls[0].id)
})

test('400 点名 reasoning_effort 时丢掉该字段重试一次', async (t) => {
  let attempts = 0
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      attempts += 1
      if (attempts === 1) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Unsupported parameter: reasoning_effort' } }))
        return
      }
      assert.equal(JSON.parse(raw).reasoning_effort, undefined)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))

  const events = []
  await streamChat(
    { ...request(server.address().port), think: 'high' },
    'k',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )
  assert.equal(attempts, 2)
  assert.deepEqual(events, [['answer', 'ok']])
})

test('中断后不再发起第二次请求', async (t) => {
  const { port, requests } = await mockSSE(t, ['data: {"choices":[{"delta":{"content":"a"}}]}\n\n'])
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    streamChat(request(port), 'k', () => undefined, controller.signal),
    (error) => error.name === 'AbortError'
  )
  assert.equal(requests.length, 0)
})

test('Anthropic 的系统提示词带缓存断点，别的协议不带', async () => {
  const { buildProtocolBody } = await import('../src/main/protocol.ts')
  const messages = [
    { role: 'system', content: '规则' },
    { role: 'user', content: '问' }
  ]

  const claude = buildProtocolBody({
    kind: 'anthropic',
    model: 'm',
    temperature: 0.5,
    messages
  })
  assert.deepEqual(claude.system, [
    { type: 'text', text: '规则', cache_control: { type: 'ephemeral' } }
  ])
  assert.equal(
    claude.messages.some((message) => message.role === 'system'),
    false
  )

  const openai = buildProtocolBody({ kind: 'openai', model: 'm', temperature: 0.5, messages })
  assert.equal(openai.stream_options.include_usage, true)
  assert.deepEqual(openai.messages[0], { role: 'system', content: '规则' })

  const ollama = buildProtocolBody({ kind: 'ollama', model: 'm', temperature: 0.5, messages })
  assert.equal(ollama.keep_alive, '10m')
  assert.equal('stream_options' in ollama, false)
})
