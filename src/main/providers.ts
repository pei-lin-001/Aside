import type { ChatRequest, ToolSchema, WireToolCall } from '../shared/types'
import {
  normalizeProvider,
  providerAuthHeaders,
  thinkingFormatOf
} from '../shared/providerConfig.ts'
import { buildProtocolBody, chatEndpoint } from './protocol.ts'
import { readNDJSON, readSSE } from './streamParsers.ts'

export type Channel = 'answer' | 'thinking'

/**
 * The key comes in as an argument: the secret store needs Electron, and keeping
 * it off this import path is what lets the stream mapping be tested in plain Node.
 */
export async function streamChat(
  req: ChatRequest,
  apiKey: string,
  onDelta: (channel: Channel, text: string) => void,
  signal: AbortSignal,
  tools?: ToolSchema[]
): Promise<WireToolCall[]> {
  const provider = normalizeProvider(req.provider)
  const { model, temperature, messages, think } = req
  if (typeof model !== 'string' || !model.trim()) throw new Error('还没有填写模型 id。')
  const key = String(apiKey ?? '').trim()

  const anthropic = provider.kind === 'anthropic'
  const ollama = provider.kind === 'ollama'
  const url = chatEndpoint(provider.baseURL, provider.kind)

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: ollama ? 'application/x-ndjson' : 'text/event-stream',
    ...providerAuthHeaders(provider, key)
  }
  if (anthropic) headers['anthropic-version'] = '2023-06-01'

  const body = buildProtocolBody({
    kind: provider.kind,
    thinkingFormat: thinkingFormatOf(provider),
    model,
    temperature,
    messages,
    think,
    tools
  })

  let delivered = false
  const emit = (channel: Channel, text: string) => {
    delivered = true
    onDelta(channel, text)
  }

  const run = async (): Promise<WireToolCall[]> => {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal
    })

    if (!res.ok || !res.body) {
      const detail = (await res.text().catch(() => '')).slice(0, 500)
      // A relay or older model may not know reasoning_effort; drop it and retry
      // once rather than failing the whole turn over one optional field.
      // Whatever way thinking was expressed, a server that rejects the field by
      // name gets one retry without it rather than a failed turn.
      const rejected = ['reasoning_effort', 'reasoning', 'enable_thinking', 'thinking'].filter(
        (field) => field in (body as Record<string, unknown>) && detail.includes(field)
      )
      if (res.status === 400 && rejected.length) {
        for (const field of rejected) delete (body as Record<string, unknown>)[field]
        return run()
      }
      throw new Error(`${provider.name} ${res.status}: ${detail || res.statusText}`)
    }

    const calls = new Map<string, WireToolCall>()

    if (ollama) {
      await readNDJSON(res.body, (json) => {
        delivered = true
        if (json.error) throw new Error(String(json.error))
        const message = json.message
        // Reasoning and answer arrive in separate fields, interleaved.
        if (typeof message?.thinking === 'string' && message.thinking)
          emit('thinking', message.thinking)
        if (typeof message?.content === 'string' && message.content)
          emit('answer', message.content)
        // Ollama hands over whole calls with parsed arguments. Its `index` is
        // local to one chunk, so the running count is what keeps two calls apart.
        for (const [index, call] of (message?.tool_calls ?? []).entries()) {
          const name = String(call?.function?.name ?? '')
          if (!name) continue
          calls.set(`ollama-${calls.size}-${name}`, {
            id: String(call?.id ?? `call_${index}_${name}`),
            name,
            args: JSON.stringify(call?.function?.arguments ?? {})
          })
        }
      })
      return [...calls.values()]
    }

    const partial = new Map<number, { id: string; name: string; args: string }>()

    await readSSE(res.body, (payload) => {
      if (payload === '[DONE]') return
      let json: any
      try {
        json = JSON.parse(payload)
      } catch {
        throw new Error(`流式响应不是有效 JSON：${payload.slice(0, 180)}`)
      }
      delivered = true
      if (json.error) throw new Error(json.error.message ?? JSON.stringify(json.error))

      if (anthropic) {
        if (json.type === 'content_block_start' && json.content_block?.type === 'tool_use') {
          partial.set(json.index, {
            id: String(json.content_block.id ?? `tool_${json.index}`),
            name: String(json.content_block.name ?? ''),
            args: ''
          })
        } else if (json.type === 'content_block_delta') {
          const delta = json.delta
          if (delta?.type === 'thinking_delta') emit('thinking', delta.thinking ?? '')
          else if (delta?.type === 'text_delta') emit('answer', delta.text ?? '')
          else if (delta?.type === 'input_json_delta') {
            // Arguments arrive as a JSON string cut into arbitrary slices.
            const slot = partial.get(json.index)
            if (slot) slot.args += delta.partial_json ?? ''
          }
        } else if (json.type === 'error') {
          throw new Error(json.error?.message ?? 'stream error')
        }
        return
      }

      const delta = json.choices?.[0]?.delta
      if (!delta) return
      // DeepSeek/Qwen use reasoning_content, OpenRouter reasoning, Ollama thinking.
      const reasoning = delta.reasoning_content ?? delta.reasoning ?? delta.thinking
      if (typeof reasoning === 'string' && reasoning) emit('thinking', reasoning)
      if (typeof delta.content === 'string' && delta.content) emit('answer', delta.content)

      for (const item of delta.tool_calls ?? []) {
        // A call without `index` (some relays) is a new one, not a continuation
        // of slot 0 — otherwise two parallel calls merge into invalid JSON args.
        const slotIndex = typeof item.index === 'number' ? item.index : partial.size
        const slot = partial.get(slotIndex) ?? { id: '', name: '', args: '' }
        if (typeof item.id === 'string' && item.id) slot.id = item.id
        if (typeof item.function?.name === 'string' && item.function.name)
          slot.name = item.function.name
        if (typeof item.function?.arguments === 'string') slot.args += item.function.arguments
        partial.set(slotIndex, slot)
      }
    })

    return [...partial.values()]
      .filter((call) => call.name)
      .map((call) => ({
        id: call.id || `call_${call.name}_${Math.random().toString(36).slice(2, 8)}`,
        name: call.name,
        args: call.args || '{}'
      }))
  }

  try {
    return await run()
  } catch (error) {
    // A pooled keep-alive socket the server has already closed dies as
    // UND_ERR_SOCKET before a single byte: worth one fresh connection.
    const code = (error as { cause?: { code?: string } }).cause?.code
    if (code === 'UND_ERR_SOCKET' && !delivered && !signal.aborted) return await run()
    throw error
  }
}
