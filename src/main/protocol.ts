import type {
  ChatMessage,
  ProviderKind,
  ThinkingFormat,
  ToolSchema,
  WireToolCall
} from '../shared/types'
import {
  defaultThinkingFormat,
  isDeepSeekEndpoint,
  joinProviderURL,
  validateProviderKind
} from '../shared/providerConfig.ts'
import { catalogQuirks } from '../shared/providerCatalog.ts'

export const ANSWER_TOKENS = 8192

export function clampTemperature(kind: ProviderKind, raw: number): number {
  const finite = Number.isFinite(raw) ? raw : 0.7
  const upper = kind === 'anthropic' ? 1 : 2
  return Math.max(0, Math.min(upper, finite))
}

/**
 * DeepSeek's thinking mode wants the reasoning of a tool round handed back while
 * the same question is still being worked on, and ignores it (or refuses it)
 * once a newer user message has started. So only assistant messages after the
 * last user message carry it, and only when the endpoint asks for it.
 */
export function openAIMessages(messages: ChatMessage[], options: { echoReasoning: boolean }) {
  let lastUser = -1
  messages.forEach((message, index) => {
    if (message.role === 'user') lastUser = index
  })
  return messages.map((message, index) => {
    if (message.role === 'tool')
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content }
    if (message.role === 'assistant' && message.toolCalls?.length)
      return {
        role: 'assistant',
        content: message.content,
        ...(options.echoReasoning && index > lastUser && message.reasoning
          ? { reasoning_content: message.reasoning }
          : {}),
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.args }
        }))
      }
    return { role: message.role, content: message.content }
  })
}

type AnthropicBlock = Record<string, unknown>

/**
 * Tool arguments must be a JSON object. Anything else — a syntax error, `null`,
 * an array — is the same thing the loop executes as no arguments, so it is
 * replayed as `{}` rather than handed to a protocol that refuses it.
 */
function toolInput(args: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(args || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}
export interface AnthropicMessage {
  role: 'user' | 'assistant'
  content: string | AnthropicBlock[]
}

/**
 * Anthropic wants alternating turns: the results of parallel tool calls all sit
 * in ONE user message, and an empty text block is rejected outright.
 */
export function anthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = []
  for (const message of messages) {
    if (message.role === 'system') continue
    if (message.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: message.toolCallId,
        content: message.content
      }
      const previous = out[out.length - 1]
      // Only a message made of tool results can absorb the next one; a user
      // message of plain text must stay separate.
      if (
        previous?.role === 'user' &&
        Array.isArray(previous.content) &&
        previous.content.every((item) => item.type === 'tool_result')
      )
        previous.content.push(block)
      else out.push({ role: 'user', content: [block] })
      continue
    }
    if (message.role === 'assistant' && message.toolCalls?.length) {
      const blocks: AnthropicBlock[] = []
      if (message.content.trim()) blocks.push({ type: 'text', text: message.content })
      for (const call of message.toolCalls) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: toolInput(call.args) })
      }
      out.push({ role: 'assistant', content: blocks })
      continue
    }
    if (!message.content.trim()) continue
    out.push({ role: message.role, content: message.content })
  }
  return out
}

const EPHEMERAL = { type: 'ephemeral' } as const

/**
 * Puts a cache breakpoint on the very last block, so everything the request
 * shares with the previous round is read from cache instead of billed again.
 */
function cacheLastBlock(messages: AnthropicMessage[]): AnthropicMessage[] {
  const last = messages[messages.length - 1]
  if (!last) return messages
  const blocks: AnthropicBlock[] =
    typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...last.content]
  if (!blocks.length) return messages
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: EPHEMERAL }
  return [...messages.slice(0, -1), { ...last, content: blocks }]
}

/** True when an Anthropic body carries any cache breakpoint. */
export function hasCacheControl(body: Record<string, unknown>): boolean {
  const blocks: unknown[] = []
  if (Array.isArray(body.system)) blocks.push(...body.system)
  for (const message of (body.messages as AnthropicMessage[] | undefined) ?? [])
    if (Array.isArray(message.content)) blocks.push(...message.content)
  return blocks.some((block) => !!block && typeof block === 'object' && 'cache_control' in block)
}

/** For a relay that rejects breakpoints: the same request, caching left out. */
export function stripCacheControl(body: Record<string, unknown>): void {
  const strip = (block: AnthropicBlock) => {
    const { cache_control: _dropped, ...rest } = block
    return rest
  }
  if (Array.isArray(body.system))
    body.system = (body.system as { text: string }[]).map((block) => block.text).join('\n\n')
  if (Array.isArray(body.messages))
    body.messages = (body.messages as AnthropicMessage[]).map((message) =>
      Array.isArray(message.content)
        ? { ...message, content: message.content.map(strip) }
        : message
    )
}

export function ollamaMessages(messages: ChatMessage[]) {
  return messages.map((message) => {
    if (message.role === 'tool')
      return { role: 'tool', content: message.content, tool_name: message.name }
    if (message.role === 'assistant' && message.toolCalls?.length)
      return {
        role: 'assistant',
        content: message.content ?? '',
        tool_calls: message.toolCalls.map((call: WireToolCall) => ({
          function: { name: call.name, arguments: toolInput(call.args) }
        }))
      }
    return { role: message.role, content: message.content }
  })
}

export function toolField(kind: ProviderKind, tools?: ToolSchema[]) {
  if (!tools?.length) return {}
  if (kind === 'anthropic')
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters
      }))
    }
  return {
    tools: tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters }
    }))
  }
}

/**
 * The same level means different things on different servers: DeepSeek wants a
 * `thinking` object next to the effort, Qwen an `enable_thinking` switch,
 * OpenRouter a nested `reasoning` block. The format is declared by the provider,
 * never inferred from the model id.
 */
export function thinkingField(format: ThinkingFormat, level?: string): Record<string, unknown> {
  const value = (level ?? '').trim()
  if (!value) return {}
  const named = value !== 'true' && value !== 'false'
  // A level of "false" means off. Silently turning it into "on" is the worst
  // possible answer, so every dialect has to say which way it means.
  const on = named || value === 'true'
  if (format === 'none') return {}
  if (format === 'think') return { think: named ? value : on }
  if (!named && !on)
    return format === 'deepseek' ? { thinking: { type: 'disabled' } } : {}
  switch (format) {
    case 'deepseek':
      return { thinking: { type: 'enabled' }, ...(named ? { reasoning_effort: value } : {}) }
    case 'qwen':
      return { enable_thinking: true, ...(named ? { reasoning_effort: value } : {}) }
    case 'openrouter':
      return { reasoning: { effort: named ? value : 'high' } }
    default:
      return named ? { reasoning_effort: value } : {}
  }
}

export function buildProtocolBody(input: {
  kind: ProviderKind | string
  /** The catalog entry behind the provider; its quirks are keyed by model. */
  catalogId?: string
  thinkingFormat?: ThinkingFormat
  model: string
  temperature: number
  messages: ChatMessage[]
  think?: string
  tools?: ToolSchema[]
  /** Context window to request; only Ollama reads it. */
  contextLimit?: number
  /** Endpoint the request goes to; only the OpenAI branch looks at its host. */
  baseURL?: string
}): Record<string, unknown> {
  const kind = validateProviderKind(input.kind)
  const temperature = clampTemperature(kind, input.temperature)
  const tools = toolField(kind, input.tools)
  const format = input.thinkingFormat ?? defaultThinkingFormat(kind)
  // Declared differences for this one model: some endpoints reject a
  // temperature next to thinking, and asking for more output than a model takes
  // is a 400 as well.
  const quirks = catalogQuirks({ kind, catalogId: input.catalogId }, input.model)
  const temperatureField = quirks.omitTemperature ? {} : { temperature }

  if (kind === 'anthropic') {
    const system = input.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n')
    return {
      model: input.model,
      max_tokens: quirks.maxOutput
        ? Math.min(ANSWER_TOKENS, quirks.maxOutput)
        : ANSWER_TOKENS,
      ...temperatureField,
      // Anthropic caches nothing unless a breakpoint says so. Two are set: the
      // system block (prompt plus the tool schemas before it, identical on every
      // round) and the last block of the history. The tool loop resends the whole
      // history each round, so the second one is where most of the saving is.
      ...(system
        ? {
            system: [
              { type: 'text', text: system, cache_control: { type: 'ephemeral' } }
            ]
          }
        : {}),
      messages: cacheLastBlock(anthropicMessages(input.messages)),
      stream: true,
      // Anthropic expresses thinking as `thinking: {type, budget_tokens}`, which
      // this app does not offer yet; a declared level is not sent as a bare field.
      ...tools
    }
  }

  const thinkField = thinkingField(format, input.think)
  if (kind === 'ollama')
    return {
      model: input.model,
      messages: ollamaMessages(input.messages),
      stream: true,
      ...thinkField,
      // Ollama's own default window is a few thousand tokens, less than this
      // app's system prompt: without num_ctx the oldest turns vanish silently.
      options: {
        temperature,
        ...(Number.isFinite(input.contextLimit) && (input.contextLimit as number) > 0
          ? { num_ctx: Math.floor(input.contextLimit as number) }
          : {})
      },
      // A local model is unloaded after five idle minutes by default; reloading
      // a 20GB file mid-conversation costs more than holding it.
      keep_alive: '10m',
      ...tools
    }

  // A provider left on the default thinking format still speaks DeepSeek's
  // dialect against DeepSeek itself: that API rejects a tool loop whose
  // assistant tool calls lost the reasoning that produced them. Moonshot's Kimi
  // K3 and a few relayed models ask for the same per model, whatever dialect
  // they otherwise speak.
  const echoReasoning =
    format === 'deepseek' ||
    isDeepSeekEndpoint(input.baseURL ?? '') ||
    quirks.echoReasoning === true

  return {
    model: input.model,
    ...temperatureField,
    messages: openAIMessages(input.messages, { echoReasoning }),
    stream: true,
    // Without this the stream never reports tokens. A server that does not know
    // the field is retried once without it (see providers.ts).
    stream_options: { include_usage: true },
    ...thinkField,
    ...tools
  }
}

export function chatEndpoint(baseURL: string, kind: ProviderKind | string): string {
  const providerKind = validateProviderKind(kind)
  if (providerKind === 'ollama') return joinProviderURL(baseURL, 'api/chat')
  if (providerKind === 'anthropic') return joinProviderURL(baseURL, 'messages')
  return joinProviderURL(baseURL, 'chat/completions')
}
