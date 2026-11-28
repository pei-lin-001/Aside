import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'

import { ModelCapabilityCache } from '../src/main/modelCapabilityCache.ts'
import {
  CapabilityProbeInconclusiveError,
  modelCapabilityCacheKey,
  parseReasoningEffortValues,
  probeReasoningEffort
} from '../src/main/openaiCapability.ts'
import { joinProviderURL, providerAuthHeaders } from '../src/shared/providerConfig.ts'

async function localService(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}/v1`
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

const provider = (baseURL) => ({
  id: 'compatible',
  name: 'Compatible',
  kind: 'openai',
  baseURL
})

function capability(baseURL, key = '') {
  const item = provider(baseURL)
  return new ModelCapabilityCache().resolve(baseURL, () =>
    probeReasoningEffort({
      endpoint: joinProviderURL(baseURL, 'chat/completions'),
      headers: {
        'content-type': 'application/json',
        ...providerAuthHeaders(item, key)
      },
      providerName: item.name,
      model: 'relay-model'
    })
  )
}

test('OpenAI 兼容探测带 Bearer key，并解析 allowed values 与成功缓存', async (t) => {
  let calls = 0
  let authorization = ''
  let requestBody = null
  const baseURL = await localService(t, async (request, response) => {
    calls += 1
    authorization = request.headers.authorization ?? ''
    requestBody = JSON.parse(await readBody(request))
    response.writeHead(400, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        error: {
          message:
            "Invalid reasoning_effort '__probe__'. Allowed values are: 'none', 'low', 'medium', 'high', 'xhigh', and 'max'."
        }
      })
    )
  })

  const cache = new ModelCapabilityCache()
  const run = () =>
    cache.resolve(baseURL, () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: {
          'content-type': 'application/json',
          ...providerAuthHeaders(provider(baseURL), 'sk-local')
        },
        providerName: 'Compatible',
        model: 'relay-model'
      })
    )
  const first = await run()
  const second = await run()

  assert.deepEqual(first, {
    values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    default: 'medium'
  })
  assert.deepEqual(second, first)
  assert.equal(calls, 1)
  assert.equal(authorization, 'Bearer sk-local')
  assert.equal(requestBody.model, 'relay-model')
  assert.equal(requestBody.reasoning_effort, '__probe__')
})

test('OpenAI 兼容探测支持 must be one of 的常见校验文案', async (t) => {
  const baseURL = await localService(t, (_request, response) => {
    response.writeHead(422)
    response.end('reasoning_effort must be one of: none, minimal, low, medium, high')
  })

  const meta = await capability(baseURL)
  assert.deepEqual(meta, {
    values: ['none', 'minimal', 'low', 'medium', 'high'],
    default: 'medium'
  })
})

test('HTTP 200 只表示探测未确认，刷新失败后保留上次成功档位', async (t) => {
  let calls = 0
  const baseURL = await localService(t, (_request, response) => {
    calls += 1
    if (calls === 1) {
      response.writeHead(400, { 'content-type': 'application/json' })
      response.end('reasoning_effort must be one of: none, low, medium, high')
      return
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"choices":[{"message":{"content":"OK"}}]}')
  })

  const cache = new ModelCapabilityCache()
  const run = (refresh = false) =>
    cache.resolve(
      baseURL,
      () =>
        probeReasoningEffort({
          endpoint: joinProviderURL(baseURL, 'chat/completions'),
          headers: { 'content-type': 'application/json' },
          providerName: 'Compatible',
          model: 'relay-model'
        }),
      { refresh }
    )

  assert.deepEqual(await run(), {
    values: ['none', 'low', 'medium', 'high'],
    default: 'medium'
  })
  await assert.rejects(
    run(true),
    /无法确认 Compatible 是否支持 reasoning_effort（HTTP 200）/
  )
  assert.deepEqual(await run(), {
    values: ['none', 'low', 'medium', 'high'],
    default: 'medium'
  })
  assert.equal(calls, 2)
})

test('档位解析覆盖 valid、accepted 与 expected one of 文案', () => {
  assert.deepEqual(
    parseReasoningEffortValues('reasoning_effort valid values: none, low, medium, high'),
    ['none', 'low', 'medium', 'high']
  )
  assert.deepEqual(
    parseReasoningEffortValues(
      "reasoning_effort accepted values are 'minimal', 'low', 'medium', and 'high'."
    ),
    ['minimal', 'low', 'medium', 'high']
  )
  assert.deepEqual(
    parseReasoningEffortValues('reasoning_effort expected one of: [none, low, medium]'),
    ['none', 'low', 'medium']
  )
})

test('无法解析的 reasoning_effort 400 不会被当成无能力永久缓存', async (t) => {
  let calls = 0
  const baseURL = await localService(t, (_request, response) => {
    calls += 1
    response.writeHead(400)
    response.end("Invalid reasoning_effort value '__probe__'.")
  })
  const cache = new ModelCapabilityCache()
  const run = () =>
    cache.resolve(baseURL, () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: {
          'content-type': 'application/json',
          ...providerAuthHeaders(provider(baseURL), 'sk-local')
        },
        providerName: 'Compatible',
        model: 'relay-model'
      })
    )

  await assert.rejects(run(), /Compatible 400: .*Invalid reasoning_effort/)
  await assert.rejects(run(), /Compatible 400: .*Invalid reasoning_effort/)
  assert.equal(calls, 2)
})

test('明确拒绝 reasoning_effort 参数时返回无能力并缓存该确定结果', async (t) => {
  let calls = 0
  const baseURL = await localService(t, (_request, response) => {
    calls += 1
    response.writeHead(400)
    response.end('reasoning_effort: Extra inputs are not permitted')
  })
  const cache = new ModelCapabilityCache()
  const run = () =>
    cache.resolve(baseURL, () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: { 'content-type': 'application/json' },
        providerName: 'Compatible',
        model: 'plain-model'
      })
    )

  assert.equal(await run(), null)
  assert.equal(await run(), null)
  assert.equal(calls, 1)
})

test('认证失败不会缓存成无能力，修正后可再次探测', async (t) => {
  let calls = 0
  const baseURL = await localService(t, (_request, response) => {
    calls += 1
    if (calls === 1) {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end('{"error":{"message":"Invalid API key"}}')
      return
    }
    response.writeHead(400)
    response.end('reasoning_effort must be one of: low, medium, high')
  })
  const cache = new ModelCapabilityCache()
  const run = () =>
    cache.resolve(baseURL, () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: { 'content-type': 'application/json' },
        providerName: 'Compatible',
        model: 'relay-model'
      })
    )

  await assert.rejects(run(), /Compatible 401: .*Invalid API key/)
  assert.deepEqual(await run(), {
    values: ['low', 'medium', 'high'],
    default: 'medium'
  })
  assert.equal(calls, 2)
})

test('网络中断不会缓存成无能力，恢复后可再次探测', async (t) => {
  let calls = 0
  const baseURL = await localService(t, (request, response) => {
    calls += 1
    if (calls === 1) {
      request.socket.destroy()
      return
    }
    response.writeHead(400)
    response.end('reasoning_effort should be one of: minimal, low, medium')
  })
  const cache = new ModelCapabilityCache()
  const run = () =>
    cache.resolve(baseURL, () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: { 'content-type': 'application/json' },
        providerName: 'Compatible',
        model: 'relay-model'
      })
    )

  // The socket was destroyed, so a network-shaped failure is the only pass.
  await assert.rejects(run(), (error) => error instanceof CapabilityProbeInconclusiveError)
  assert.deepEqual(await run(), {
    values: ['minimal', 'low', 'medium'],
    default: 'medium'
  })
  assert.equal(calls, 2)
})

test('供应商 503 是无法确认，不是无能力：不落盘，恢复后能再探测', async (t) => {
  let calls = 0
  const baseURL = await localService(t, (_request, response) => {
    calls += 1
    if (calls === 1) {
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end(
        '{"error":{"message":"Service temporarily unavailable","type":"api_error"}}'
      )
      return
    }
    response.writeHead(400)
    response.end('reasoning_effort must be one of: none, low, medium, high')
  })
  const saved = []
  const cache = new ModelCapabilityCache({
    load: async () => ({}),
    save: async (cacheKey, meta) => {
      saved.push([cacheKey, meta])
    }
  })
  const run = () =>
    cache.resolve(baseURL, () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: { 'content-type': 'application/json' },
        providerName: 'Compatible',
        model: 'relay-model'
      })
    )

  await assert.rejects(run(), (error) => {
    assert.equal(error.name, 'CapabilityProbeInconclusiveError')
    assert.match(error.message, /Compatible 503: .*Service temporarily unavailable/)
    assert.match(error.message, /Service temporarily unavailable/)
    return true
  })
  assert.deepEqual(saved, [], '一次 5xx 不该写进能力缓存')
  assert.deepEqual(await run(), {
    values: ['none', 'low', 'medium', 'high'],
    default: 'medium'
  })
  assert.equal(calls, 2)
  assert.equal(saved.length, 1)
})

test('限流 429 也是无法确认，不是「不支持」', async (t) => {
  const baseURL = await localService(t, (_request, response) => {
    response.writeHead(429, { 'content-type': 'application/json' })
    response.end('{"error":{"message":"rate limit reached"}}')
  })

  await assert.rejects(capability(baseURL), (error) => {
    assert.equal(error.name, 'CapabilityProbeInconclusiveError')
    assert.match(error.message, /Compatible 429: .*rate limit reached/)
    return true
  })
})

test('探测超时是无法确认：不落盘，也不重试', async (t) => {
  let calls = 0
  // Never answers: only the probe's own deadline ends this request.
  const baseURL = await localService(t, () => {
    calls += 1
  })
  const saved = []
  const cache = new ModelCapabilityCache({
    load: async () => ({}),
    save: async (cacheKey, meta) => {
      saved.push([cacheKey, meta])
    }
  })

  await assert.rejects(
    cache.resolve('relay', () =>
      probeReasoningEffort({
        endpoint: joinProviderURL(baseURL, 'chat/completions'),
        headers: { 'content-type': 'application/json' },
        providerName: 'Compatible',
        model: 'relay-model',
        timeoutMs: 40
      })
    ),
    (error) => {
      assert.equal(error.name, 'CapabilityProbeInconclusiveError')
      assert.match(error.message, /无法确认 Compatible 的思考档位/)
      return true
    }
  )
  assert.deepEqual(saved, [])
  assert.equal(calls, 1, '超时后不该自己再发一次')
})

test('缓存键隔离协议、规范化地址、模型和凭据身份', () => {
  const provider = {
    id: 'compatible',
    kind: 'openai',
    baseURL: 'https://relay.example/v1'
  }
  const first = modelCapabilityCacheKey(provider, 'relay-model', 'sk-first')
  const second = modelCapabilityCacheKey(provider, 'relay-model', 'sk-second')

  assert.notEqual(first, second)
  assert.match(first, /^[a-f0-9]{64}$/)
  assert.doesNotMatch(first, /sk-first/)
  assert.equal(
    modelCapabilityCacheKey({ ...provider, baseURL: 'https://relay.example/v1/' }, 'relay-model', 'sk-first'),
    first
  )
  assert.notEqual(modelCapabilityCacheKey({ ...provider, kind: 'ollama' }, 'relay-model', 'sk-first'), first)
  assert.notEqual(
    modelCapabilityCacheKey({ ...provider, baseURL: 'https://other.example/v1' }, 'relay-model', 'sk-first'),
    first
  )
  assert.notEqual(modelCapabilityCacheKey(provider, 'other-model', 'sk-first'), first)
  assert.notEqual(modelCapabilityCacheKey(provider, 'relay-model ', 'sk-first'), first)
})
