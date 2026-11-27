import type {
  ChatMessage,
  ProviderKind,
  ThinkingFormat,
  ToolSchema,
  WireToolCall
} from '../shared/types'
import {
  defaultThinkingFormat,
  joinProviderURL,
  validateProviderKind
} from '../shared/providerConfig.ts'

export const ANSWER_TOKENS = 8192

export function clampTemperature(kind: ProviderKind, raw: number): number {
  const finite = Number.isFinite(raw) ? raw : 0.7
  const upper = kind === 'anthropic' ? 1 : 2
  return Math.max(0, Math.min(upper, finite))
}

export function openAIMessages(messages: ChatMessage[]) {
  return messages.map((message) => {
    if (message.role === 'tool')
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content }
    if (message.role === 'assistant' && message.toolCalls?.length)
      return {
        role: 'assistant',
        content: message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.args }
        }))
      }
    return { role: message.role, content: message.content }
  })
}

export function anthropicMessages(messages: ChatMessage[]) {
  return messages
    .filter((message) => message.role !== 'system')
    .map((message) => {
      if (message.role === 'tool')
        return {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: message.toolCallId, content: message.content }]
        }
      if (message.role === 'assistant' && message.toolCalls?.length) {
        const blocks: Record<string, unknown>[] = []
        if (message.content.trim()) blocks.push({ type: 'text', text: message.content })
        for (const call of message.toolCalls) {
          let input: unknown = {}
          try {
            input = JSON.parse(call.args || '{}')
          } catch {
            input = {}
          }
          blocks.push({ type: 'tool_use', id: call.id, name: call.name, input })
        }
        return { role: 'assistant', content: blocks }
      }
      return { role: message.role, content: message.content }
    })
}

export function ollamaMessages(messages: ChatMessage[]) {
  return messages.map((message) => {
    if (message.role === 'tool')
      return { role: 'tool', content: message.content, tool_name: message.name }
    if (message.role === 'assistant' && message.toolCalls?.length)
      return {
        role: 'assistant',
        content: message.content ?? '',
        tool_calls: message.toolCalls.map((call: WireToolCall) => {
          let args: unknown = {}
          try {
            args = JSON.parse(call.args || '{}')
          } catch {
            args = {}
          }
          return { function: { name: call.name, arguments: args } }
        })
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
  thinkingFormat?: ThinkingFormat
  model: string
  temperature: number
  messages: ChatMessage[]
  think?: string
  tools?: ToolSchema[]
}): Record<string, unknown> {
  const kind = validateProviderKind(input.kind)
  const temperature = clampTemperature(kind, input.temperature)
  const tools = toolField(kind, input.tools)
  const format = input.thinkingFormat ?? defaultThinkingFormat(kind)

  if (kind === 'anthropic') {
    const system = input.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n')
    return {
      model: input.model,
      max_tokens: ANSWER_TOKENS,
      temperature,
      // Anthropic caches nothing unless a breakpoint says so. The block is the
      // whole prompt plus the tool schemas that precede it, and it is identical
      // on every round of a conversation — exactly the prefix worth keeping.
      // shortcut: one breakpoint on the system block; history caching would need
      // more, and four are allowed.
      ...(system
        ? {
            system: [
              { type: 'text', text: system, cache_control: { type: 'ephemeral' } }
            ]
          }
        : {}),
      messages: anthropicMessages(input.messages),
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
      options: { temperature },
      // A local model is unloaded after five idle minutes by default; reloading
      // a 20GB file mid-conversation costs more than holding it.
      keep_alive: '10m',
      ...tools
    }

  return {
    model: input.model,
    temperature,
    messages: openAIMessages(input.messages),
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
