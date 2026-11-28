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

test('没有 index 的续片接在同一个调用上，重复带 id 的续片也不另起一个', async (t) => {
  const { port } = await mockSSE(t, [
    'data: {"choices":[{"delta":{"tool_calls":[{"id":"a","function":{"name":"read","arguments":"{\\"path\\":"}}]}}]}\n\n',
    // The relay repeats the id on the continuation instead of an index.
    'data: {"choices":[{"delta":{"tool_calls":[{"id":"a","function":{"arguments":"\\"notes/a.md\\","}}]}}]}\n\n',
    // And the last fragment carries neither.
    'data: {"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"\\"limit\\":3}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ])

  const { calls } = await streamChat(request(port), 'k', () => undefined, new AbortController().signal)
  assert.deepEqual(
    calls.map((call) => [call.name, call.args]),
    [['read', '{"path":"notes/a.md","limit":3}']]
  )
})

test('usage 和正文在同一个 chunk 时不丢正文，重复的 usage 不叠加', async (t) => {
  const { port } = await mockSSE(t, [
    'data: {"choices":[{"delta":{"content":"a"}}],"usage":{"prompt_tokens":900,"completion_tokens":3,"prompt_tokens_details":{"cached_tokens":800}}}\n\n',
    'data: {"choices":[{"delta":{"content":"b"}}],"usage":{"prompt_tokens":900,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":800}}}\n\n',
    'data: [DONE]\n\n'
  ])

  const events = []
  const { usage } = await streamChat(
    request(port),
    'k',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )
  assert.deepEqual(events, [
    ['answer', 'a'],
    ['answer', 'b']
  ])
  assert.deepEqual(usage, { input: 900, output: 7, cached: 800 })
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

test('Ollama 的缓存命中从 prompt_eval_cached_count 读出，算在输入之内', async (t) => {
  const { port } = await mockSSE(t, [
    '{"message":{"content":"好"},"done":false}\n',
    '{"message":{"content":""},"done":true,"prompt_eval_count":6024,"prompt_eval_cached_count":6016,"eval_count":12}\n'
  ])
  const { usage } = await streamChat(request(port, 'ollama'), '', () => undefined, new AbortController().signal)
  assert.deepEqual(usage, { input: 6024, cached: 6016, output: 12 })
})

test('Ollama 没报缓存字段时不编一个 0 出来', async (t) => {
  const { port } = await mockSSE(t, [
    '{"message":{"content":"好"},"done":true,"prompt_eval_count":30,"eval_count":2}\n'
  ])
  const { usage } = await streamChat(request(port, 'ollama'), '', () => undefined, new AbortController().signal)
  assert.deepEqual(usage, { input: 30, output: 2 })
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

const usageOf = async (t, chunks, kind) => {
  const { port } = await mockSSE(t, chunks)
  return (await streamChat(request(port, kind), 'k', () => undefined, new AbortController().signal)).usage
}

test('Anthropic 的 input 含缓存读写，cached 是读，cacheWrite 是写', async (t) => {
  const usage = await usageOf(
    t,
    [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":12,"cache_read_input_tokens":800,"cache_creation_input_tokens":100,"output_tokens":1}}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"好"}}\n\n',
      'data: {"type":"message_delta","delta":{},"usage":{"output_tokens":42}}\n\n'
    ],
    'anthropic'
  )
  assert.deepEqual(usage, { input: 912, output: 42, cached: 800, cacheWrite: 100 })
})

test('Anthropic 的 message_delta 带输入与缓存字段时按替换处理，不累加', async (t) => {
  const usage = await usageOf(
    t,
    [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"cache_read_input_tokens":500,"output_tokens":1}}}\n\n',
      'data: {"type":"message_delta","delta":{},"usage":{"input_tokens":10,"cache_read_input_tokens":500,"cache_creation_input_tokens":40,"output_tokens":30}}\n\n'
    ],
    'anthropic'
  )
  assert.deepEqual(usage, { input: 550, output: 30, cached: 500, cacheWrite: 40 })
})

test('OpenAI 的 prompt_tokens 本来就含缓存，口径不变', async (t) => {
  const usage = await usageOf(
    t,
    [
      'data: {"choices":[{"delta":{"content":"a"}}]}\n\n',
      'data: {"usage":{"prompt_tokens":900,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":800}}}\n\n',
      'data: [DONE]\n\n'
    ],
    'openai'
  )
  assert.deepEqual(usage, { input: 900, output: 7, cached: 800 })
})

test('Anthropic 请求带历史断点；400 点名 cache_control 时消息里的也被剥掉', async (t) => {
  let attempts = 0
  const bodies = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      attempts += 1
      bodies.push(JSON.parse(raw))
      if (attempts === 1) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'unknown field cache_control' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))

  await streamChat(
    {
      ...request(server.address().port, 'anthropic'),
      messages: [
        { role: 'system', content: '规则' },
        { role: 'user', content: 'hi' }
      ]
    },
    'k',
    () => undefined,
    new AbortController().signal
  )
  assert.equal(attempts, 2)
  assert.equal(JSON.stringify(bodies[0]).includes('cache_control'), true)
  assert.equal(bodies[0].messages[0].content[0].cache_control.type, 'ephemeral')
  assert.equal(JSON.stringify(bodies[1]).includes('cache_control'), false)
  assert.equal(bodies[1].system, '规则')
})

test('Ollama 请求体带 num_ctx', async (t) => {
  const { port, requests } = await mockSSE(t, ['{"message":{"content":"a"},"done":true}\n'])
  await streamChat(
    { ...request(port, 'ollama'), contextLimit: 16384 },
    '',
    () => undefined,
    new AbortController().signal
  )
  assert.equal(requests[0].body.options.num_ctx, 16384)
})

test('Responses：正文、思考、跨片的工具参数、用量与推理 item', async (t) => {
  const reasoning = { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque', summary: [] }
  const { port, requests } = await mockSSE(t, [
    'data: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
    'data: {"type":"response.reasoning_summary_text.delta","output_index":0,"delta":"想"}\n\n',
    'data: {"type":"response.output_text.delta","output_index":1,"delta":"你"}\n\n',
    'data: {"type":"response.output_item.added","output_index":2,"item":{"type":"function_call","call_id":"call_a","name":"read","arguments":""}}\n\n',
    'data: {"type":"response.function_call_arguments.delta","output_index":2,"delta":"{\\"path\\":"}\n\n',
    'data: {"type":"response.function_call_arguments.delta","output_index":2,"delta":"\\"a.md\\"}"}\n\n',
    `data: {"type":"response.output_item.done","output_index":0,"item":${JSON.stringify(reasoning)}}\n\n`,
    'data: {"type":"response.output_item.done","output_index":2,"item":{"type":"function_call","call_id":"call_a","name":"read","arguments":"{\\"path\\":\\"a.md\\"}"}}\n\n',
    'data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":900,"output_tokens":7,"input_tokens_details":{"cached_tokens":800,"cache_write_tokens":20}}}}\n\n'
  ])

  const events = []
  const result = await streamChat(
    request(port, 'openai-responses'),
    'secret',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )

  assert.deepEqual(events, [
    ['thinking', '想'],
    ['answer', '你']
  ])
  assert.deepEqual(result.calls, [{ id: 'call_a', name: 'read', args: '{"path":"a.md"}' }])
  // `input` is the whole prompt, cached part included.
  assert.deepEqual(result.usage, { input: 900, output: 7, cached: 800, cacheWrite: 20 })
  assert.deepEqual(JSON.parse(result.reasoningItem), reasoning)
  assert.equal(requests[0].url, '/v1/responses')
  assert.equal(requests[0].body.stream, true)
  assert.equal(requests[0].body.store, false)
})

test('Responses：结束事件之前断流按错误报，失败事件带原因', async (t) => {
  const cut = await mockSSE(t, [
    'data: {"type":"response.output_text.delta","output_index":0,"delta":"半句"}\n\n'
  ])
  await assert.rejects(
    streamChat(request(cut.port, 'openai-responses'), 'k', () => undefined, new AbortController().signal),
    /结束事件之前中断/
  )

  const failed = await mockSSE(t, [
    'data: {"type":"response.failed","response":{"status":"failed","error":{"code":"server_error","message":"boom"}}}\n\n'
  ])
  await assert.rejects(
    streamChat(request(failed.port, 'openai-responses'), 'k', () => undefined, new AbortController().signal),
    /server_error: boom/
  )
})

test('Responses：400 点名 reasoning 时丢掉 reasoning 与 include 重试一次', async (t) => {
  let attempts = 0
  const bodies = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      attempts += 1
      bodies.push(JSON.parse(raw))
      if (attempts === 1) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Unsupported parameter: reasoning.effort' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: {"type":"response.completed","response":{"status":"completed"}}\n\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))

  await streamChat(
    { ...request(server.address().port, 'openai-responses'), think: 'high' },
    'k',
    () => undefined,
    new AbortController().signal
  )
  assert.equal(attempts, 2)
  assert.deepEqual(bodies[0].reasoning, { effort: 'high', summary: 'auto' })
  assert.equal('reasoning' in bodies[1], false)
  assert.equal('include' in bodies[1], false)
})

test('Gemini：思考与正文分流，函数调用带签名，用量含思考 token', async (t) => {
  const { port, requests } = await mockSSE(t, [
    'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"想","thought":true},{"text":"你"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"read","args":{"path":"a.md"}},"thoughtSignature":"c2ln"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":200,"cachedContentTokenCount":150,"candidatesTokenCount":8,"thoughtsTokenCount":4}}\n\n'
  ])

  const events = []
  const result = await streamChat(
    request(port, 'google'),
    'gemini-key',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )

  assert.deepEqual(events, [
    ['thinking', '想'],
    ['answer', '你']
  ])
  assert.deepEqual(result.calls, [
    {
      id: 'call_0_read',
      name: 'read',
      args: '{"path":"a.md"}',
      signature: 'c2ln',
      signatureModel: 'mock-model'
    }
  ])
  assert.deepEqual(result.usage, { input: 200, output: 12, cached: 150 })
  assert.equal(requests[0].url, '/v1/models/mock-model:streamGenerateContent?alt=sse')
  assert.equal(requests[0].headers['x-goog-api-key'], 'gemini-key')
  assert.equal(requests[0].body.generationConfig.temperature, 0.7)
})

test('Gemini：明确的失败原因报错，400 点名 thinkingConfig 时去掉思考重试', async (t) => {
  const blocked = await mockSSE(t, [
    'data: {"candidates":[{"content":{"parts":[{"text":"嗯"}]},"finishReason":"SAFETY"}]}\n\n'
  ])
  await assert.rejects(
    streamChat(request(blocked.port, 'google'), 'k', () => undefined, new AbortController().signal),
    /生成没有完成：SAFETY/
  )

  let attempts = 0
  const bodies = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      attempts += 1
      bodies.push(JSON.parse(raw))
      if (attempts === 1) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'thinkingBudget is not supported' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}\n\n')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))

  const events = []
  await streamChat(
    { ...request(server.address().port, 'google'), think: 'high' },
    'k',
    (channel, text) => events.push([channel, text]),
    new AbortController().signal
  )
  assert.equal(attempts, 2)
  assert.ok(bodies[0].generationConfig.thinkingConfig)
  assert.equal('thinkingConfig' in bodies[1].generationConfig, false)
  assert.deepEqual(events, [['answer', 'ok']])
})

test('Responses：工具参数被切断时按错误报，不当成空参数执行', async (t) => {
  const { port } = await mockSSE(t, [
    'data: {"type":"response.output_item.added","output_index":0,"item":{"type":"function_call","call_id":"c1","name":"write","arguments":""}}\n\n',
    'data: {"type":"response.function_call_arguments.delta","output_index":0,"delta":"{\\"path\\":\\"a"}\n\n',
    'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
  ])
  await assert.rejects(
    streamChat(request(port, 'openai-responses'), 'k', () => undefined, new AbortController().signal),
    /工具调用参数不完整/
  )
})

test('Gemini：流里的 error 事件按错误报', async (t) => {
  const { port } = await mockSSE(t, ['data: {"error":{"message":"quota exceeded"}}\n\n'])
  await assert.rejects(
    streamChat(request(port, 'google'), 'k', () => undefined, new AbortController().signal),
    /quota exceeded/
  )
})
