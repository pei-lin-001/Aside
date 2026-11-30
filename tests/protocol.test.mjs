import assert from 'node:assert/strict'
import test from 'node:test'

import {
  anthropicMessages,
  buildProtocolBody,
  chatEndpoint,
  geminiNeedsCallIds,
  googleBody,
  googleContents,
  googleThinkingConfig,
  hasCacheControl,
  mistralCallId,
  ollamaMessages,
  openAIMessages,
  responsesBody,
  responsesInput,
  responsesReasoning,
  stripCacheControl
} from '../src/main/protocol.ts'
import { isDeepSeekEndpoint } from '../src/shared/providerConfig.ts'

const call = (id, name = 'read', args = '{"path": "a"}') => ({ id, name, args })
const body = (kind, messages, extra = {}) =>
  buildProtocolBody({ kind, model: 'm', temperature: 0.5, messages, ...extra })

const toolTurn = [
  { role: 'user', content: '看两个文件' },
  {
    role: 'assistant',
    content: '好',
    toolCalls: [call('c1'), call('c2', 'ls', '{"path":"."}')],
    reasoning: '先读后列'
  },
  { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' },
  { role: 'tool', toolCallId: 'c2', name: 'ls', content: 'B' }
]

test('anthropic 的最后一条消息的最后一块带缓存断点', () => {
  const sent = body('anthropic', [{ role: 'system', content: '规则' }, ...toolTurn])
  const last = sent.messages.at(-1)
  assert.equal(last.role, 'user')
  assert.deepEqual(last.content.at(-1).cache_control, { type: 'ephemeral' })
  // Only the last block, and the system block: two of the four allowed.
  assert.equal(last.content[0].cache_control, undefined)
  const marked = JSON.stringify(sent).split('cache_control').length - 1
  assert.equal(marked, 2)
  assert.ok(marked <= 4)
})

test('anthropic 的纯文本末尾消息被转成带断点的文本块', () => {
  const sent = body('anthropic', [{ role: 'user', content: '问' }])
  assert.deepEqual(sent.messages, [
    { role: 'user', content: [{ type: 'text', text: '问', cache_control: { type: 'ephemeral' } }] }
  ])
})

test('anthropic 连续的工具结果合并成一条 user 消息', () => {
  const messages = anthropicMessages(toolTurn)
  assert.deepEqual(
    messages.map((message) => message.role),
    ['user', 'assistant', 'user']
  )
  assert.deepEqual(
    messages[2].content.map((block) => [block.type, block.tool_use_id]),
    [
      ['tool_result', 'c1'],
      ['tool_result', 'c2']
    ]
  )
  // The next real question must not be glued onto the tool results.
  const next = anthropicMessages([
    ...toolTurn,
    { role: 'assistant', content: '完' },
    { role: 'user', content: '再问' }
  ])
  assert.deepEqual(
    next.map((message) => message.role),
    ['user', 'assistant', 'user', 'assistant', 'user']
  )
})

test('工具参数不是 JSON 对象时按 {} 重放，和实际执行时用的一致', () => {
  const messages = [
    { role: 'user', content: '问' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [call('c1', 'read', 'null'), call('c2', 'ls', '[]'), call('c3', 'grep', '{bad')]
    },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'x' },
    { role: 'tool', toolCallId: 'c2', name: 'ls', content: 'y' },
    { role: 'tool', toolCallId: 'c3', name: 'grep', content: 'z' },
    { role: 'assistant', content: '完' }
  ]

  const claude = anthropicMessages(messages)
  const uses = claude
    .filter((message) => Array.isArray(message.content))
    .flatMap((message) => message.content.filter((block) => block.type === 'tool_use'))
  assert.deepEqual(
    uses.map((block) => block.input),
    [{}, {}, {}]
  )

  const ollama = ollamaMessages(messages)
  assert.deepEqual(
    ollama[1].tool_calls.map((item) => item.function.arguments),
    [{}, {}, {}]
  )
  // OpenAI takes the arguments back as the same string it sent.
  assert.equal(
    openAIMessages(messages, { echoReasoning: false })[1].tool_calls[0].function.arguments,
    'null'
  )
})

test('anthropic 不发空文本块', () => {
  const messages = anthropicMessages([
    { role: 'user', content: '问' },
    { role: 'assistant', content: '  ', toolCalls: [call('c1')] },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' },
    { role: 'assistant', content: '' },
    { role: 'user', content: '再问' }
  ])
  assert.deepEqual(
    messages[1].content.map((block) => block.type),
    ['tool_use']
  )
  assert.equal(
    messages.some((message) => message.role === 'assistant' && message.content === ''),
    false
  )
  assert.equal(messages.length, 4)
})

test('剥掉缓存断点后消息里不再有 cache_control，system 退回字符串', () => {
  const sent = body('anthropic', [{ role: 'system', content: '规则' }, ...toolTurn])
  assert.equal(hasCacheControl(sent), true)
  stripCacheControl(sent)
  assert.equal(hasCacheControl(sent), false)
  assert.equal(sent.system, '规则')
  assert.equal(JSON.stringify(sent).includes('cache_control'), false)
})

test('ollama 把 contextLimit 写进 options.num_ctx，别的协议不带', () => {
  const messages = [{ role: 'user', content: '问' }]
  assert.deepEqual(body('ollama', messages, { contextLimit: 32768 }).options, {
    temperature: 0.5,
    num_ctx: 32768
  })
  assert.deepEqual(body('ollama', messages).options, { temperature: 0.5 })
  assert.equal(JSON.stringify(body('openai', messages, { contextLimit: 32768 })).includes('num_ctx'), false)
  assert.equal(JSON.stringify(body('anthropic', messages, { contextLimit: 32768 })).includes('num_ctx'), false)
})

test('deepseek 的工具轮次每次都带着自己的 reasoning_content 重放', () => {
  const messages = [
    { role: 'user', content: '第一问' },
    { role: 'assistant', content: '', toolCalls: [call('o1')], reasoning: '旧的思考' },
    { role: 'tool', toolCallId: 'o1', name: 'read', content: 'x' },
    { role: 'assistant', content: '答一' },
    { role: 'user', content: '第二问' },
    { role: 'assistant', content: '', toolCalls: [call('n1')], reasoning: '新的思考' },
    { role: 'tool', toolCallId: 'n1', name: 'read', content: 'y' }
  ]
  // Whether a round still followed the newest question used to decide this,
  // which changed the bytes of an old message on the next turn and ended the
  // provider's cached prefix right there. A round's reasoning is its own.
  const sent = openAIMessages(messages, { echoReasoning: true })
  assert.equal(sent[1].reasoning_content, '旧的思考')
  assert.equal(sent[5].reasoning_content, '新的思考')
  assert.equal(sent[5].tool_calls[0].function.arguments, '{"path": "a"}')

  // Without the flag nothing is echoed, whatever the provider called itself.
  assert.equal(
    JSON.stringify(openAIMessages(messages, { echoReasoning: false })).includes(
      'reasoning_content'
    ),
    false
  )

  // buildProtocolBody threads the provider's declared format through.
  const viaBody = body('openai', messages, { thinkingFormat: 'deepseek' })
  assert.equal(viaBody.messages[5].reasoning_content, '新的思考')
  assert.equal(body('openai', messages, { thinkingFormat: 'qwen' }).messages[5].reasoning_content, undefined)
})

test('DeepSeek 官方地址上默认思考格式也回传 reasoning_content', () => {
  const messages = [
    { role: 'user', content: '第一问' },
    { role: 'assistant', content: '', toolCalls: [call('o1')], reasoning: '旧的思考' },
    { role: 'tool', toolCallId: 'o1', name: 'read', content: 'x' },
    { role: 'assistant', content: '答一' },
    { role: 'user', content: '第二问' },
    { role: 'assistant', content: '', toolCalls: [call('n1')], reasoning: '新的思考' },
    { role: 'tool', toolCallId: 'n1', name: 'read', content: 'y' }
  ]
  // The provider was never declared `deepseek`: the host alone forces the echo.
  const sent = body('openai', messages, { baseURL: 'https://api.deepseek.com' })
  assert.equal(sent.messages[1].reasoning_content, '旧的思考')
  assert.equal(sent.messages[5].reasoning_content, '新的思考')

  for (const baseURL of [
    'https://openrouter.ai/api/v1',
    'https://relay.example.com/v1',
    'https://api.deepseek.com.evil.test/v1'
  ])
    assert.equal(
      JSON.stringify(body('openai', messages, { baseURL })).includes('reasoning_content'),
      false,
      baseURL
    )
})

test('isDeepSeekEndpoint 只认 DeepSeek 自己的域名', () => {
  for (const url of [
    'https://api.deepseek.com',
    'https://api.deepseek.com/v1',
    'https://api.deepseek.com/v1/',
    'https://API.DeepSeek.com/v1'
  ])
    assert.equal(isDeepSeekEndpoint(url), true, url)
  for (const url of [
    'https://openrouter.ai/api/v1',
    'https://deepseek.com',
    'https://api.deepseek.com.evil.test/v1',
    'not a url',
    ''
  ])
    assert.equal(isDeepSeekEndpoint(url), false, url)
})

test('Responses：system 进 instructions，工具调用与结果成为成对的 item', () => {
  const sent = body('openai-responses', [
    { role: 'system', content: '规则' },
    { role: 'user', content: '看两个文件' },
    {
      role: 'assistant',
      content: '好',
      toolCalls: [call('c1'), call('c2', 'ls', '{"path":"."}')],
      reasoning: '先读后列'
    },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' },
    { role: 'tool', toolCallId: 'c2', name: 'ls', content: 'B' }
  ])
  // The leading prompt is not an input item.
  assert.equal(sent.instructions, '规则')
  assert.equal(
    sent.input.some((item) => item.role === 'system'),
    false
  )
  assert.deepEqual(
    sent.input.map((item) => item.type ?? item.role),
    ['user', 'message', 'function_call', 'function_call', 'function_call_output', 'function_call_output']
  )
  assert.deepEqual(sent.input[0], { role: 'user', content: [{ type: 'input_text', text: '看两个文件' }] })
  assert.deepEqual(sent.input[1].content, [{ type: 'output_text', text: '好' }])
  assert.equal(sent.input[2].call_id, 'c1')
  assert.equal(sent.input[2].name, 'read')
  assert.deepEqual(sent.input[2].arguments, '{"path":"a"}')
  assert.equal(sent.input[4].call_id, sent.input[2].call_id)
  assert.equal(sent.input[5].output, 'B')
  // The DeepSeek-style reasoning text is not a Responses field.
  assert.equal(JSON.stringify(sent).includes('reasoning_content'), false)
  assert.equal(sent.stream, true)
  assert.equal(sent.store, false)
  assert.equal('max_tokens' in sent, false)
})

test('Responses：工具参数不是 JSON 时按实际执行的 {} 重放', () => {
  const sent = body('openai-responses', [
    { role: 'user', content: '问' },
    { role: 'assistant', content: '', toolCalls: [call('c1', 'read', '{bad')] },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' }
  ])
  const item = sent.input.find((entry) => entry.type === 'function_call')
  assert.equal(item.arguments, '{}')
})

test('Responses：思考是 reasoning.effort，加密推理随 include 一起要', () => {
  assert.deepEqual(responsesReasoning('high'), {
    reasoning: { effort: 'high', summary: 'auto' },
    include: ['reasoning.encrypted_content']
  })
  assert.deepEqual(responsesReasoning('true'), {
    reasoning: { effort: 'medium', summary: 'auto' },
    include: ['reasoning.encrypted_content']
  })
  // An explicit off stays off; the model's default is not a request field.
  assert.deepEqual(responsesReasoning('false'), { reasoning: { effort: 'none' } })
  assert.deepEqual(responsesReasoning(''), {})
  assert.deepEqual(responsesReasoning(undefined), {})

  const on = body('openai-responses', [{ role: 'user', content: '问' }], { think: 'low' })
  assert.deepEqual(on.reasoning, { effort: 'low', summary: 'auto' })
  assert.deepEqual(on.include, ['reasoning.encrypted_content'])
  const off = body('openai-responses', [{ role: 'user', content: '问' }])
  assert.equal('reasoning' in off, false)
  assert.equal('include' in off, false)
})

test('Responses：本轮的推理 item 原样重放，排在它产生的内容前面', () => {
  const item = { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque', summary: [] }
  const sent = body('openai-responses', [
    { role: 'user', content: '问' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [call('c1')],
      reasoningItem: JSON.stringify(item)
    },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' }
  ])
  assert.deepEqual(sent.input.map((entry) => entry.type ?? entry.role), [
    'user',
    'reasoning',
    'function_call',
    'function_call_output'
  ])
  assert.deepEqual(sent.input[1], item)
  // A damaged item is dropped rather than sent as something the API rejects.
  const damaged = responsesInput([
    { role: 'assistant', content: '答', reasoningItem: '{not json' }
  ])
  assert.deepEqual(damaged.map((entry) => entry.type ?? entry.role), ['message'])
})

test('Responses：工具是扁平的 function 声明', () => {
  const sent = body('openai-responses', [{ role: 'user', content: '问' }], {
    tools: [{ name: 'read', description: '读文件', parameters: { type: 'object' } }]
  })
  assert.deepEqual(sent.tools, [
    { type: 'function', name: 'read', description: '读文件', parameters: { type: 'object' } }
  ])
})

test('Gemini：systemInstruction、contents 与 functionResponse 的形状', () => {
  const sent = body('google', [
    { role: 'system', content: '规则' },
    { role: 'user', content: '看两个文件' },
    { role: 'assistant', content: '好', toolCalls: [call('c1'), call('c2', 'ls', '{"path":"."}')] },
    { role: 'tool', toolCallId: 'c1', name: 'read', content: 'A' },
    { role: 'tool', toolCallId: 'c2', name: 'ls', content: 'B' },
    { role: 'assistant', content: '完' }
  ], { model: 'gemini-2.5-flash' })

  assert.deepEqual(sent.systemInstruction, { parts: [{ text: '规则' }] })
  assert.deepEqual(sent.contents.map((content) => content.role), ['user', 'model', 'user', 'model'])
  assert.deepEqual(sent.contents[0].parts, [{ text: '看两个文件' }])
  assert.deepEqual(sent.contents[1].parts[0], { text: '好' })
  // Parallel results answer in one user turn.
  assert.deepEqual(sent.contents[2].parts.map((part) => part.functionResponse.name), ['read', 'ls'])
  assert.deepEqual(sent.contents[2].parts[0].functionResponse.response, { output: 'A' })
  // Gemini 2.5 does not take tool-call ids.
  assert.equal('id' in sent.contents[2].parts[0].functionResponse, false)
  assert.equal('id' in sent.contents[1].parts[1].functionCall, false)
  assert.deepEqual(sent.contents[1].parts[2].functionCall.args, { path: '.' })
})

test('Gemini 3：functionCall 与 functionResponse 带同一个 id，签名只在原模型上重放', () => {
  const round = [
    { role: 'user', content: '问' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        {
          id: 'call_1',
          name: 'read',
          args: '{"path":"a"}',
          signature: 'c2lnbmF0dXJl',
          signatureModel: 'gemini-3-flash-preview'
        }
      ]
    },
    { role: 'tool', toolCallId: 'call_1', name: 'read', content: 'A' }
  ]
  const same = googleContents(round, 'gemini-3-flash-preview')
  assert.equal(same[1].parts[0].functionCall.id, 'call_1')
  assert.equal(same[1].parts[0].thoughtSignature, 'c2lnbmF0dXJl')
  assert.equal(same[2].parts[0].functionResponse.id, 'call_1')

  // The signature is opaque and belongs to one model: another model drops it.
  const other = googleContents(round, 'gemini-3.1-pro-preview')
  assert.equal('thoughtSignature' in other[1].parts[0], false)
  assert.equal(geminiNeedsCallIds('gemini-3-flash-preview'), true)
  assert.equal(geminiNeedsCallIds('gemini-3.1-pro-preview'), true)
  assert.equal(geminiNeedsCallIds('gemini-2.5-flash'), false)
  assert.equal(geminiNeedsCallIds('gemma-4-31b-it'), false)
})

test('Gemini 的思考：3 以上发档位，2.5 发 token 预算，关是按模型能关的方式关', () => {
  assert.deepEqual(googleThinkingConfig('gemini-3-flash-preview', 'high'), {
    includeThoughts: true,
    thinkingLevel: 'HIGH'
  })
  assert.deepEqual(googleThinkingConfig('gemini-2.5-flash', 'high'), {
    includeThoughts: true,
    thinkingBudget: 24576
  })
  assert.deepEqual(googleThinkingConfig('gemini-2.5-pro', 'minimal'), {
    includeThoughts: true,
    thinkingBudget: 128
  })
  // A model with no budget table thinks as much as it likes.
  assert.deepEqual(googleThinkingConfig('deep-research-preview-04-2026', 'low'), {
    includeThoughts: true,
    thinkingBudget: -1
  })
  // Turning off: a budget of zero, or the lowest level where zero is not an option.
  assert.deepEqual(googleThinkingConfig('gemini-2.5-flash', 'false'), { thinkingBudget: 0 })
  assert.deepEqual(googleThinkingConfig('gemini-3-flash-preview', 'false'), {
    includeThoughts: true,
    thinkingLevel: 'MINIMAL'
  })
  // Nothing chosen: nothing sent, and the model's default decides.
  assert.equal(googleThinkingConfig('gemini-3-flash-preview', ''), undefined)
  assert.equal(googleThinkingConfig('gemini-3-flash-preview', undefined), undefined)
})

test('Gemini 的请求体：generationConfig 的温度、输出上限与工具声明', () => {
  const sent = body('google', [{ role: 'user', content: '问' }], {
    model: 'gemini-2.5-flash',
    think: 'high',
    tools: [{ name: 'read', description: '读文件', parameters: { type: 'object' } }]
  })
  assert.equal(sent.generationConfig.temperature, 0.5)
  // The answer keeps ANSWER_TOKENS on top of the thinking budget.
  assert.equal(sent.generationConfig.maxOutputTokens, 8192 + 24576)
  assert.deepEqual(sent.generationConfig.thinkingConfig, {
    includeThoughts: true,
    thinkingBudget: 24576
  })
  assert.deepEqual(sent.tools, [
    { functionDeclarations: [{ name: 'read', description: '读文件', parameters: { type: 'object' } }] }
  ])

  const plain = googleBody({ model: 'gemini-2.5-flash', temperature: 0.4, messages: [{ role: 'user', content: '问' }], omitTemperature: false })
  assert.equal(plain.generationConfig.maxOutputTokens, 8192)
  assert.equal('thinkingConfig' in plain.generationConfig, false)
})

test('Mistral：工具调用 id 必须是 9 位字母数字，调用与结果同步改写', () => {
  assert.equal(mistralCallId('abc123456'), 'abc123456')
  const id = mistralCallId('r0_0_abc_call_123456')
  assert.equal(id.length, 9)
  assert.match(id, /^[a-zA-Z0-9]{9}$/)
  // Deterministic, so the next round and the next turn agree.
  assert.equal(mistralCallId('r0_0_abc_call_123456'), id)
  assert.notEqual(mistralCallId('r0_0_abc_call_654321'), id)
  // Two different long ids that hash to one short one are salted apart.
  const messages = [
    { role: 'user', content: '问' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [call('very-long-call-id-aaaaaaaaaaaaaaaaaaaa'), call('very-long-call-id-bbbbbbbbbbbbbbbbbbbb')]
    },
    { role: 'tool', toolCallId: 'very-long-call-id-aaaaaaaaaaaaaaaaaaaa', name: 'read', content: 'A' },
    { role: 'tool', toolCallId: 'very-long-call-id-bbbbbbbbbbbbbbbbbbbb', name: 'read', content: 'B' }
  ]
  const sent = buildProtocolBody({
    kind: 'openai',
    catalogId: 'mistral',
    model: 'mistral-large-4',
    temperature: 0.5,
    messages
  })
  const ids = sent.messages[1].tool_calls.map((item) => item.id)
  assert.equal(ids.every((value) => /^[a-zA-Z0-9]{9}$/.test(value)), true)
  assert.notEqual(ids[0], ids[1])
  assert.deepEqual(
    sent.messages.slice(2).map((message) => message.tool_call_id),
    ids
  )
  // Another provider keeps the ids it was given.
  const relay = body('openai', messages, { model: 'mistral-large-4' })
  assert.equal(relay.messages[1].tool_calls[0].id, 'very-long-call-id-aaaaaaaaaaaaaaaaaaaa')
})

test('chatEndpoint：五种协议的路径', () => {
  assert.equal(chatEndpoint('https://api.deepseek.com', 'openai'), 'https://api.deepseek.com/chat/completions')
  assert.equal(chatEndpoint('https://api.openai.com/v1', 'openai-responses'), 'https://api.openai.com/v1/responses')
  assert.equal(chatEndpoint('https://api.anthropic.com/v1', 'anthropic'), 'https://api.anthropic.com/v1/messages')
  assert.equal(
    chatEndpoint('https://generativelanguage.googleapis.com/v1beta', 'google', 'gemini-3-flash-preview'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:streamGenerateContent?alt=sse'
  )
  // A typed `models/` prefix is accepted; the model never becomes a query.
  assert.equal(
    chatEndpoint('https://generativelanguage.googleapis.com/v1beta', 'google', 'models/gemini-2.5-flash'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse'
  )
  assert.equal(chatEndpoint('http://localhost:11434', 'ollama'), 'http://localhost:11434/api/chat')
})

test('Responses：超长 id 裁到 64 位，撞在一起也会分开，调用与结果仍成对', () => {
  const prefix = `r0_0_${'x'.repeat(100)}`
  const messages = [
    { role: 'user', content: '问' },
    { role: 'assistant', content: '', toolCalls: [call(`${prefix}a`), call(`${prefix}b`)] },
    { role: 'tool', toolCallId: `${prefix}a`, name: 'read', content: 'A' },
    { role: 'tool', toolCallId: `${prefix}b`, name: 'read', content: 'B' }
  ]
  const sent = body('openai-responses', messages)
  const ids = sent.input.filter((item) => item.type === 'function_call').map((item) => item.call_id)
  assert.equal(new Set(ids).size, 2)
  for (const id of ids) assert.ok(id.length <= 64, id)
  assert.deepEqual(
    sent.input.filter((item) => item.type === 'function_call_output').map((item) => item.call_id),
    ids
  )
})

test('拒绝温度的模型在新协议里也不带 temperature', () => {
  const messages = [{ role: 'user', content: '问' }]
  const responses = responsesBody({ model: 'm', temperature: 0.5, messages, omitTemperature: true })
  assert.equal('temperature' in responses, false)
  const google = googleBody({
    model: 'gemini-2.5-flash',
    temperature: 0.5,
    messages,
    omitTemperature: true
  })
  assert.equal('temperature' in google.generationConfig, false)
  assert.equal(google.generationConfig.maxOutputTokens, 8192)
})

test('Azure 的地址照 pi 补成 /openai/v1，别的域名不动', () => {
  assert.equal(
    chatEndpoint('https://mine.openai.azure.com', 'openai-responses'),
    'https://mine.openai.azure.com/openai/v1/responses'
  )
  assert.equal(
    chatEndpoint('https://mine.openai.azure.com/openai', 'openai-responses'),
    'https://mine.openai.azure.com/openai/v1/responses'
  )
  assert.equal(
    chatEndpoint('https://mine.openai.azure.com/openai/v1', 'openai-responses'),
    'https://mine.openai.azure.com/openai/v1/responses'
  )
  assert.equal(
    chatEndpoint('https://mine.openai.azure.com/openai/v1/responses', 'openai-responses'),
    'https://mine.openai.azure.com/openai/v1/responses'
  )
  assert.equal(
    chatEndpoint('https://mine.cognitiveservices.azure.com', 'openai-responses'),
    'https://mine.cognitiveservices.azure.com/openai/v1/responses'
  )
  assert.equal(
    chatEndpoint('https://api.openai.com/v1', 'openai-responses'),
    'https://api.openai.com/v1/responses'
  )
  assert.equal(
    chatEndpoint('https://relay.example.com/proxy', 'openai-responses'),
    'https://relay.example.com/proxy/responses'
  )
})
