import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { describeError } from '../src/shared/errors.ts'

const zh = { id: 'p-relay', name: '中转' }

test('HTTP 401 / 403：说 Key 被拒，并给出设置入口', () => {
  const openai = describeError(
    `Error invoking remote method 'model:meta': Error: 中转 401: {"error":{"message":"Incorrect API key provided","type":"invalid_request_error","code":"invalid_api_key"}}`,
    { provider: zh }
  )
  assert.equal(openai.text, '中转 拒绝了 Key')
  assert.equal(openai.detail, 'Incorrect API key provided')
  assert.deepEqual(openai.action, {
    label: '去设置',
    target: { kind: 'provider-settings', providerId: 'p-relay' }
  })

  // Anthropic's own shape, with the status in the transport line.
  const anthropic = describeError(
    'Anthropic 403: {"type":"error","error":{"type":"permission_error","message":"invalid x-api-key"}}',
    { provider: { id: 'p-anthropic', name: 'Anthropic' } }
  )
  assert.equal(anthropic.text, 'Anthropic 拒绝了 Key')
  assert.equal(anthropic.detail, 'invalid x-api-key')

  // No provider known: the action falls back to plain settings, not a dead row.
  const orphan = describeError('401 {"error":{"message":"Unauthorized"}}')
  assert.equal(orphan.text, '服务 拒绝了 Key')
  assert.deepEqual(orphan.action, { label: '去设置', target: { kind: 'settings' } })
})

test('额度、限流、5xx、413、400 各有各的话', () => {
  assert.equal(
    describeError(
      'OpenAI 429: {"error":{"message":"You exceeded your current quota","type":"insufficient_quota"}}',
      { provider: { id: 'p', name: 'OpenAI' } }
    ).text,
    'OpenAI 额度不足'
  )
  assert.equal(
    describeError('OpenAI 402: {"error":{"message":"Payment required"}}', {
      provider: { id: 'p', name: 'OpenAI' }
    }).text,
    'OpenAI 额度不足'
  )
  assert.equal(
    describeError('DeepSeek 429: rate limit reached', { provider: { id: 'p', name: 'DeepSeek' } }).text,
    'DeepSeek 限流了，稍后再试'
  )
  const outage = describeError(
    '中转 503: {"error":{"message":"Service temporarily unavailable","type":"api_error"}}',
    { provider: zh }
  )
  // The status is part of the line: an outage and a dropped stream read alike without it.
  assert.equal(outage.text, '中转 503 暂时不可用，稍后再试')
  assert.equal(outage.detail, 'Service temporarily unavailable')
  assert.equal(
    describeError('Anthropic 529: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', {
      provider: { id: 'p', name: 'Anthropic' }
    }).text,
    'Anthropic 529 暂时不可用，稍后再试'
  )
  assert.equal(describeError('中转 413: too large', { provider: zh }).text, '请求太大，去掉一些附件')
  assert.equal(
    describeError('中转 400: {"error":{"message":"temperature is not supported"}}', { provider: zh })
      .text,
    '中转 拒绝了请求，检查设置'
  )
})

test('探测包在外面的 503 也认得出：状态优先于整段中文', () => {
  const probe = describeError(
    '无法确定 中转 的思考档位（503）：{"error":{"message":"Service temporarily unavailable","type":"api_error"}}',
    { provider: zh }
  )
  assert.equal(probe.text, '中转 503 暂时不可用，稍后再试')
  assert.equal(probe.detail, 'Service temporarily unavailable')
  assert.equal(probe.action, undefined)
})

test('404：模型和地址分开说', () => {
  const model = describeError(
    `中转 404: {"error":{"message":"The model 'gpt-6.1-terra' does not exist","code":"model_not_found"}}`,
    { provider: zh, model: 'gpt-6.1-terra' }
  )
  assert.equal(model.text, '中转 没有模型 gpt-6.1-terra')
  const address = describeError('中转 404: Not Found', { provider: zh })
  assert.equal(address.text, '地址不对')
  assert.deepEqual(address.action, {
    label: '去设置',
    target: { kind: 'provider-settings', providerId: 'p-relay' }
  })
})

test('上下文超限与内容策略按正文判断，不受状态码影响', () => {
  assert.equal(
    describeError(
      "OpenAI 400: {'error':{'message':\"This model's maximum context length is 8192 tokens\"}}",
      { provider: { id: 'p', name: 'OpenAI' }, model: 'gpt-4' }
    ).text,
    '上下文超出 gpt-4 的上限，调小上限或换模型'
  )
  assert.equal(
    describeError('OpenAI 400: Your request was rejected by our safety system', {
      provider: { id: 'p', name: 'OpenAI' }
    }).text,
    'OpenAI 拒绝了这条内容'
  )
  assert.equal(
    describeError('Gemini 400: {"error":{"message":"blocked by safety filters"}}', {
      provider: { id: 'g', name: 'Gemini' }
    }).text,
    'Gemini 拒绝了这条内容'
  )
})

test('网络、超时、文件系统各有固定说法，原始信息进 detail', () => {
  const refused = new Error('fetch failed')
  refused.cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
    code: 'ECONNREFUSED'
  })
  const offline = describeError(refused, { provider: zh })
  assert.equal(offline.text, '连不上 中转，检查网络或地址')
  assert.match(offline.detail ?? '', /ECONNREFUSED/)

  assert.equal(
    describeError('getaddrinfo ENOTFOUND relay.example.com', { provider: zh }).text,
    '连不上 中转，检查网络或地址'
  )
  assert.equal(
    describeError('RequestError: connect ETIMEDOUT 1.2.3.4:443', { provider: zh }).text,
    '中转 响应超时'
  )
  assert.equal(
    describeError(new Error('The operation was aborted due to timeout'), { provider: zh }).text,
    '中转 响应超时'
  )

  const missing = describeError("ENOENT: no such file or directory, open '/x/settings.json'")
  assert.equal(missing.text, '找不到文件')
  assert.match(missing.detail ?? '', /settings\.json/)
  assert.equal(describeError('EACCES: permission denied, open /x', { what: '读取文件' }).text, '没有权限读取')
})

test('Ollama 的中文/英文错误体和模型名', () => {
  const ollama = describeError('{"error":"model \'llama9\' not found"}', {
    provider: { id: 'o', name: 'Ollama' }
  })
  assert.equal(ollama.text, 'Ollama 没有模型 llama9')
})

test('IPC 包装、Error 前缀和嵌套 Error 只剥一层', () => {
  assert.equal(
    describeError("Error invoking remote method 'session:save': Error: ENOENT: no such file").text,
    '找不到文件'
  )
  assert.equal(describeError('Error: 找不到文件').text, '找不到文件')
  assert.equal(
    describeError({ message: 'TypeError: Something exploded' }).text,
    '操作失败，稍后再试'
  )
})

test('我们自己的中文原样通过，过长才截断', () => {
  const tool = '没有这个路径或链接已失效：src/main.ts'
  assert.deepEqual(describeError(tool), { text: tool })
  assert.equal(describeError('这条对话使用的预设已被删除，重新选一个再发').text, '这条对话使用的预设已被删除，重新选一个再发')

  const long = `路径跑到项目外面了：${'x'.repeat(200)}`
  const clipped = describeError(long)
  assert.ok(clipped.text.length < 130)
  assert.ok(clipped.text.endsWith('…'))
  assert.equal(clipped.detail, long)
})

test('未知的英文错误给一句通用的话，原文留在 detail', () => {
  assert.deepEqual(describeError('Something exploded'), {
    text: '操作失败，稍后再试',
    detail: 'Something exploded'
  })
  assert.deepEqual(describeError(new Error('kaboom'), { what: '保存设置' }), {
    text: '保存设置失败，稍后再试',
    detail: 'kaboom'
  })
  // A Latin word at the end keeps the space before 失败.
  assert.equal(describeError(new Error('kaboom'), { what: '保存 Key' }).text, '保存 Key 失败，稍后再试')
  assert.deepEqual(describeError(null), { text: '操作失败，稍后再试' })
  assert.deepEqual(describeError(''), { text: '操作失败，稍后再试' })
})

test('供应商名和模型名过长时用省略号收住', () => {
  const provider = { id: 'p', name: '超长供应商名字'.repeat(8) }
  const described = describeError('429: rate limit', { provider })
  assert.ok(described.text.startsWith('超长供应商名字超长供应商名字超长供应商名字超长…'))
  assert.ok(described.text.includes('限流了'))

  const model = 'm'.repeat(60)
  const context = describeError('context length exceeded', { provider: zh, model })
  assert.ok(context.text.includes(`${'m'.repeat(31)}…`))
  assert.ok(context.text.endsWith('的上限，调小上限或换模型'))
})

test('供应商信封：OpenAI / Anthropic / Gemini / Ollama', () => {
  // OpenAI: error.message + type + code.
  assert.equal(
    describeError(
      'https://relay 500: {"error":{"message":"upstream exploded","type":"api_error","code":500}}'
    ).text,
    'https://relay 500 暂时不可用，稍后再试'
  )
  // Anthropic: type/error nested, message inside.
  assert.equal(
    describeError('Anthropic 401: {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
      .text,
    'Anthropic 拒绝了 Key'
  )
  // Gemini: numeric error.code is the status.
  assert.equal(
    describeError('{"error":{"code":429,"message":"Resource has been exhausted","status":"RESOURCE_EXHAUSTED"}}')
      .text,
    '服务 限流了，稍后再试'
  )
  // A relay's own Chinese sentence passes through: it is already for the reader.
  assert.equal(
    describeError('「gpt-nope」在这个供应商里不可用', { provider: { id: 'c', name: '中转' } }).text,
    '「gpt-nope」在这个供应商里不可用'
  )
})

test('通用规则：信封里的 code/type 决定说法，不认供应商', () => {
  const relay = { provider: { id: 'p', name: '中转' }, model: 'gpt-nope' }
  // A model the endpoint does not have, said with a code any gateway may send.
  assert.equal(
    describeError(
      '中转 400: {"error":{"message":"unknown model","type":"invalid_request_error","code":"unsupported_model"}}',
      relay
    ).text,
    '中转 没有模型 gpt-nope'
  )
  // Plan and billing meanings are quota, whichever word the gateway chose.
  for (const error of [
    { code: 'upgrade_required', type: 'permission_error' },
    { code: 'payment_required' },
    { code: 'billing_hard_limit_reached', type: 'invalid_request_error' }
  ])
    assert.equal(
      describeError(`中转 403: ${JSON.stringify({ error })}`, relay).text,
      '中转 额度不足',
      error.code
    )
  // A 422 with no rule of its own is the provider turning the request down.
  const zdr = describeError(
    '中转 422: {"error":{"message":"no upstream","code":"cmd_zdr_no_providers"}}',
    relay
  )
  assert.equal(zdr.text, '中转 拒绝了请求，检查设置')
  assert.equal(zdr.detail, 'no upstream')
  const body = describeError(
    '中转 400: {"error":{"type":"invalid_request_error","message":"bad body"}}',
    relay
  )
  assert.equal(body.text, '中转 拒绝了请求，检查设置')
  assert.equal(body.detail, 'bad body')
})

test('同一种失败，五种协议信封、三个供应商名，说法只随名字变', () => {
  const names = ['DeepSeek', '中转', 'Ollama']
  const outcomes = {
    auth: {
      status: 401,
      type: 'invalid_request_error',
      code: 'invalid_api_key',
      gemini: 'UNAUTHENTICATED',
      message: 'Incorrect API key provided',
      text: (name) => `${name} 拒绝了 Key`
    },
    model: {
      status: 404,
      type: 'not_found_error',
      code: 'model_not_found',
      gemini: 'NOT_FOUND',
      message: "The model 'probe-model' does not exist",
      text: (name) => `${name} 没有模型 probe-model`
    },
    rate: {
      status: 429,
      type: 'rate_limit_error',
      code: 'rate_limit_exceeded',
      gemini: 'RESOURCE_EXHAUSTED',
      message: 'Rate limit reached for requests',
      text: (name) => `${name} 限流了，稍后再试`
    },
    outage: {
      status: 503,
      type: 'api_error',
      code: 'server_error',
      gemini: 'UNAVAILABLE',
      message: 'Service temporarily unavailable',
      text: (name) => `${name} 503 暂时不可用，稍后再试`
    },
    context: {
      status: 400,
      type: 'invalid_request_error',
      code: 'context_length_exceeded',
      gemini: 'INVALID_ARGUMENT',
      message: "This model's maximum context length is 8192 tokens",
      text: () => '上下文超出 probe-model 的上限，调小上限或换模型'
    }
  }
  const envelopes = {
    // OpenAI: error.message + type + code.
    openai: (spec) =>
      JSON.stringify({
        error: { message: spec.message, type: spec.type, code: spec.code }
      }),
    // Responses: the error event puts code/message at the top level.
    responses: (spec) =>
      JSON.stringify({ type: 'error', code: spec.code, message: spec.message }),
    // Anthropic: type/error nested, message and code inside.
    anthropic: (spec) =>
      JSON.stringify({
        type: 'error',
        error: { type: spec.type, code: spec.code, message: spec.message }
      }),
    // Gemini: numeric error.code is the status; error.status is the reason.
    gemini: (spec) =>
      JSON.stringify({
        error: { code: spec.status, message: spec.message, status: spec.gemini }
      }),
    // Ollama: one string, no fields; the transport line carries the status.
    ollama: (spec) => JSON.stringify({ error: spec.message })
  }

  for (const [outcome, spec] of Object.entries(outcomes)) {
    const byProvider = new Map(names.map((name) => [name, []]))
    for (const [shape, envelope] of Object.entries(envelopes)) {
      for (const name of names) {
        const described = describeError(`${name} ${spec.status}: ${envelope(spec)}`, {
          provider: { id: `p-${name}`, name },
          model: 'probe-model'
        })
        assert.equal(described.text, spec.text(name), `${outcome} / ${shape} / ${name}`)
        byProvider.get(name).push(described.text)
      }
    }
    // All five envelopes say the same thing for one provider.
    for (const [name, texts] of byProvider)
      assert.equal(new Set(texts).size, 1, `${outcome} ${name}: ${texts.join(' | ')}`)
    // And across providers only the name differs.
    const actual = names.map((name) => byProvider.get(name)[0])
    assert.equal(
      new Set(actual.map((text, index) => text.replace(names[index], '{供应商}'))).size,
      1,
      actual.join(' | ')
    )
  }
})

test('5xx：文本里带状态码，服务端原话进 detail', () => {
  const exploded = describeError('中转 500: {"error":{"message":"model exploded"}}', { provider: zh })
  assert.equal(exploded.text, '中转 500 暂时不可用，稍后再试')
  assert.equal(exploded.detail, 'model exploded')

  // A body that is not JSON has no sentence of its own: the raw line is the detail.
  const html = describeError('中转 502: <html>Bad Gateway</html>', { provider: zh })
  assert.equal(html.text, '中转 502 暂时不可用，稍后再试')
  assert.equal(html.detail, '中转 502: <html>Bad Gateway</html>')

  // An envelope without a message: nothing to quote, the status still shows.
  const blank = describeError('中转 500: {"error":{"type":"api_error"}}', { provider: zh })
  assert.equal(blank.text, '中转 500 暂时不可用，稍后再试')
  assert.equal(blank.detail, '中转 500: {"error":{"type":"api_error"}}')

  // The same 5xx without a JSON body at all.
  assert.equal(
    describeError('中转 503: Service Unavailable', { provider: zh }).text,
    '中转 503 暂时不可用，稍后再试'
  )
  // No provider to name: the default still carries the status.
  assert.equal(describeError('500 {"error":{}}').text, '服务 500 暂时不可用，稍后再试')

  // A status the text never states, from a stream error, keeps the old line.
  assert.equal(
    describeError('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', {
      provider: zh
    }).text,
    '中转 暂时不可用，稍后再试'
  )
})

test('EACCES / EPERM：文字跟着操作方向，写入时带上出错路径', () => {
  // Export opens its target for writing; the word `open` in the message proves nothing.
  const exported = describeError(
    Object.assign(new Error("EACCES: permission denied, open '/System/开题.docx'"), {
      code: 'EACCES',
      path: '/System/开题.docx'
    }),
    { what: '导出' }
  )
  assert.equal(exported.text, '没有权限写入：/System/开题.docx')
  assert.match(exported.detail ?? '', /permission denied/)

  // Saving settings, another write, even when the code is EPERM.
  assert.equal(
    describeError(
      Object.assign(new Error('EPERM: operation not permitted, rename /x'), { code: 'EPERM' }),
      { what: '保存设置' }
    ).text,
    '没有权限写入'
  )

  // A read keeps the old words, and shows the path too.
  assert.equal(
    describeError(
      {
        code: 'EACCES',
        path: '/Users/me/paper.pdf',
        message: "EACCES: permission denied, open '/Users/me/paper.pdf'"
      },
      { what: '读取文件' }
    ).text,
    '没有权限读取：/Users/me/paper.pdf'
  )

  // No path on the error object: the line stays short.
  assert.equal(
    describeError({ code: 'EACCES', message: 'permission denied' }, { what: '保存对话' }).text,
    '没有权限写入'
  )
  assert.equal(
    describeError({ code: 'EPERM', message: 'operation not permitted' }, { what: '打开文稿' }).text,
    '没有权限读取'
  )

  // No operation named: the line stays as it was.
  assert.equal(describeError('EACCES: permission denied, open /x').text, '没有权限读取')
  // Importing and attaching only read the file the reader picked.
  assert.equal(
    describeError(
      { code: 'EACCES', path: '/x', message: 'permission denied' },
      { what: '导入 Word' }
    ).text,
    '没有权限读取：/x'
  )
  assert.equal(
    describeError({ code: 'EACCES', message: 'permission denied' }, { what: '添加附件' }).text,
    '没有权限读取'
  )
  // An operation that names no direction is not guessed either way.
  assert.equal(
    describeError({ code: 'EPERM', message: 'operation not permitted' }, { what: '改写' }).text,
    '没有权限访问'
  )

  // Only permission codes move: other fs errors keep their own words, path or not.
  assert.equal(
    describeError(
      Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT', path: '/x' }),
      { what: '导出' }
    ).text,
    '找不到文件'
  )
})

test('EACCES / EPERM：没有 path 字段时从 message 取路径', () => {
  // The real export shape: Electron keeps the message and drops `path`.
  const exported = describeError(
    "Error invoking remote method 'writing:export': Error: EACCES: permission denied, open '/System/开题.docx'",
    { what: '导出' }
  )
  assert.equal(exported.text, '没有权限写入：/System/开题.docx')
  assert.ok(!exported.text.includes('writing:export'))

  // The other syscalls Node names read the same way.
  assert.equal(
    describeError("EPERM: operation not permitted, mkdir '/System/x'", { what: '保存设置' }).text,
    '没有权限写入：/System/x'
  )
  assert.equal(
    describeError("EACCES: permission denied, scandir '/Users/me/Library'", { what: '读取文件夹' })
      .text,
    '没有权限读取：/Users/me/Library'
  )
  // Two paths in the line: the one that failed comes first.
  assert.equal(
    describeError("EPERM: operation not permitted, rename '/a' -> '/b'", { what: '导入论文' }).text,
    '没有权限读取：/a'
  )

  // A `path` field wins over the message.
  assert.equal(
    describeError(
      {
        code: 'EACCES',
        path: '/field/file.docx',
        message: "EACCES: permission denied, open '/message/file.docx'"
      },
      { what: '导出' }
    ).text,
    '没有权限写入：/field/file.docx'
  )

  // No syscall and quoted path in the message: nothing to show.
  assert.equal(
    describeError("EACCES: permission denied, no syscall here 'x'", { what: '导出' }).text,
    '没有权限写入'
  )

  // A long path is cut, so the notice stays one line.
  const long = `/Users/me/${'deep/'.repeat(20)}file.docx`
  assert.equal(
    describeError(`EACCES: permission denied, open '${long}'`, { what: '导出' }).text,
    `没有权限写入：${[...long].slice(0, 63).join('')}…`
  )
})

test('错误规则里没有目录 id 或供应商名字面量', () => {
  const files = ['src/shared/errors.ts', 'src/main/providers.ts']
  const literals = [
    'commandcode',
    'Command Code',
    'deepseek',
    'DeepSeek',
    'openrouter',
    'OpenRouter'
  ]
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    for (const literal of literals)
      assert.ok(!source.includes(literal), `${file} 里出现了 ${literal}`)
  }
})
