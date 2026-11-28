import assert from 'node:assert/strict'
import test from 'node:test'

import {
  anthropicMessages,
  buildProtocolBody,
  hasCacheControl,
  ollamaMessages,
  openAIMessages,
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

test('deepseek 的 reasoning_content 只出现在最后一条 user 之后的工具轮次', () => {
  const messages = [
    { role: 'user', content: '第一问' },
    { role: 'assistant', content: '', toolCalls: [call('o1')], reasoning: '旧的思考' },
    { role: 'tool', toolCallId: 'o1', name: 'read', content: 'x' },
    { role: 'assistant', content: '答一' },
    { role: 'user', content: '第二问' },
    { role: 'assistant', content: '', toolCalls: [call('n1')], reasoning: '新的思考' },
    { role: 'tool', toolCallId: 'n1', name: 'read', content: 'y' }
  ]
  const sent = openAIMessages(messages, { echoReasoning: true })
  assert.equal(sent[1].reasoning_content, undefined)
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
  assert.equal(sent.messages[1].reasoning_content, undefined)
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
