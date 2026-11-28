import type { ChatRequest, ToolSchema, Usage, WireToolCall } from '../shared/types'
import {
  normalizeProvider,
  providerAuthHeaders,
  requestThinkingFormat
} from '../shared/providerConfig.ts'
import { buildProtocolBody, chatEndpoint, hasCacheControl, stripCacheControl } from './protocol.ts'
import { readNDJSON, readSSE } from './streamParsers.ts'

export type Channel = 'answer' | 'thinking'

/** Tools plus whatever the provider said the round cost. */
export interface StreamResult {
  calls: WireToolCall[]
  usage?: Usage
}

/** Sums of whatever fields both sides reported; a field nobody sent stays out. */
export function mergeUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a) return b
  if (!b) return a
  const out: Usage = {}
  const add = (key: keyof Usage) => {
    const sum = (a[key] ?? 0) + (b[key] ?? 0)
    if (sum) out[key] = sum
  }
  add('input')
  add('output')
  add('cached')
  add('cacheWrite')
  return Object.keys(out).length ? out : undefined
}

/**
 * Anthropic's `input_tokens` excludes whatever was read from or written to the
 * cache, while every other protocol's prompt count includes it. Folding the
 * three together keeps "input" meaning "the whole prompt" everywhere.
 * Counts are cumulative within a message, so a later report replaces an earlier
 * one field by field.
 */
export interface AnthropicCounts {
  fresh?: number
  read?: number
  write?: number
  output?: number
}

export function foldAnthropicUsage(counts: AnthropicCounts, reported: any): Usage | undefined {
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
  const fresh = num(reported?.input_tokens)
  const read = num(reported?.cache_read_input_tokens)
  const write = num(reported?.cache_creation_input_tokens)
  const output = num(reported?.output_tokens)
  if (fresh !== undefined) counts.fresh = fresh
  if (read !== undefined) counts.read = read
  if (write !== undefined) counts.write = write
  if (output !== undefined) counts.output = output
  const out: Usage = {}
  if (counts.fresh !== undefined || counts.read !== undefined || counts.write !== undefined)
    out.input = (counts.fresh ?? 0) + (counts.read ?? 0) + (counts.write ?? 0)
  if (counts.output !== undefined) out.output = counts.output
  if (counts.read !== undefined) out.cached = counts.read
  if (counts.write !== undefined) out.cacheWrite = counts.write
  return Object.keys(out).length ? out : undefined
}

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
): Promise<StreamResult> {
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
    ...(provider.catalogId ? { catalogId: provider.catalogId } : {}),
    thinkingFormat: requestThinkingFormat(provider, model),
    model,
    temperature,
    messages,
    think,
    tools,
    contextLimit: req.contextLimit,
    baseURL: provider.baseURL
  })

  let delivered = false
  const emit = (channel: Channel, text: string) => {
    delivered = true
    onDelta(channel, text)
  }

  const run = async (): Promise<StreamResult> => {
    // A retry starts from zero: the first attempt delivered nothing.
    let usage: Usage | undefined
    const anthropicCounts: AnthropicCounts = {}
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
      const rejected = [
        'reasoning_effort',
        'reasoning',
        'enable_thinking',
        'thinking',
        'stream_options'
      ].filter(
        (field) => field in (body as Record<string, unknown>) && detail.includes(field)
      )
      // A compatible relay may not know Anthropic's cache breakpoints; fall back
      // to plain text — in the system prompt and in the messages — rather than
      // failing the turn.
      const cacheRejected =
        detail.includes('cache_control') && hasCacheControl(body as Record<string, unknown>)
      if (res.status === 400 && (rejected.length || cacheRejected)) {
        for (const field of rejected) delete (body as Record<string, unknown>)[field]
        if (cacheRejected) stripCacheControl(body as Record<string, unknown>)
        return run()
      }
      throw new Error(`${provider.name} ${res.status}: ${detail || res.statusText}`)
    }

    const calls = new Map<string, WireToolCall>()

    if (ollama) {
      await readNDJSON(res.body, (json) => {
        delivered = true
        if (json.error) throw new Error(String(json.error))
        // Ollama reports the counts on its final object, after the last token.
        // The cache hit is its own field, already inside prompt_eval_count — the
        // same convention `input` keeps here — so it is copied, not added.
        if (json.done)
          usage = mergeUsage(usage, {
            ...(Number.isFinite(json.prompt_eval_count) ? { input: json.prompt_eval_count } : {}),
            ...(Number.isFinite(json.prompt_eval_cached_count)
              ? { cached: json.prompt_eval_cached_count }
              : {}),
            ...(Number.isFinite(json.eval_count) ? { output: json.eval_count } : {})
          })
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
      return { calls: [...calls.values()], ...(usage ? { usage } : {}) }
    }

    const partial = new Map<number, { id: string; name: string; args: string }>()
    // The slot the previous chunk without an `index` belonged to, so a
    // fragmented call is not mistaken for a new one.
    let lastSlot = -1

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
        if (json.type === 'message_start') {
          usage = foldAnthropicUsage(anthropicCounts, json.message?.usage)
        } else if (json.type === 'message_delta' && json.usage) {
          // Cumulative within the message, not deltas: replace, don't add. Newer
          // API versions repeat the input and cache counts here too.
          usage = foldAnthropicUsage(anthropicCounts, json.usage) ?? usage
        } else if (json.type === 'content_block_start' && json.content_block?.type === 'tool_use') {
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

      // The usage chunk usually arrives last with no choices at all; a server
      // that attaches it to the final content chunk must not lose that chunk.
      // A usage object describes the whole response, so a repeat replaces the
      // earlier report instead of being added to it.
      if (json.usage && typeof json.usage === 'object') {
        const reported = json.usage
        const fields: Usage = {
          ...(Number.isFinite(reported.prompt_tokens) ? { input: reported.prompt_tokens } : {}),
          ...(Number.isFinite(reported.completion_tokens)
            ? { output: reported.completion_tokens }
            : {}),
          ...(Number.isFinite(reported.prompt_tokens_details?.cached_tokens)
            ? { cached: reported.prompt_tokens_details.cached_tokens }
            : {})
        }
        if (Object.keys(fields).length) usage = { ...usage, ...fields }
      }

      const delta = json.choices?.[0]?.delta
      if (!delta) return
      // DeepSeek/Qwen use reasoning_content, OpenRouter reasoning, Ollama thinking.
      const reasoning = delta.reasoning_content ?? delta.reasoning ?? delta.thinking
      if (typeof reasoning === 'string' && reasoning) emit('thinking', reasoning)
      if (typeof delta.content === 'string' && delta.content) emit('answer', delta.content)

      for (const item of delta.tool_calls ?? []) {
        // A call without `index` (some relays) is new only when it names an id
        // that was not seen yet; anything else continues the previous slot, or
        // two parallel calls would merge into invalid JSON args, and a
        // fragmented call would be split in two.
        let slotIndex: number
        if (typeof item.index === 'number') slotIndex = item.index
        else if (typeof item.id === 'string' && item.id) {
          const known = [...partial].find(([, slot]) => slot.id === item.id)
          slotIndex = known ? known[0] : partial.size
        } else slotIndex = lastSlot >= 0 ? lastSlot : partial.size
        const slot = partial.get(slotIndex) ?? { id: '', name: '', args: '' }
        if (typeof item.id === 'string' && item.id) slot.id = item.id
        if (typeof item.function?.name === 'string' && item.function.name)
          slot.name = item.function.name
        if (typeof item.function?.arguments === 'string') slot.args += item.function.arguments
        partial.set(slotIndex, slot)
        lastSlot = slotIndex
      }
    })

    return {
      calls: [...partial.values()]
        .filter((call) => call.name)
        .map((call) => ({
          id: call.id || `call_${call.name}_${Math.random().toString(36).slice(2, 8)}`,
          name: call.name,
          args: call.args || '{}'
        })),
      ...(usage ? { usage } : {})
    }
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
