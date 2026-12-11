import type { ChatRequest, ToolSchema, Usage, WireToolCall } from '../shared/types'
import {
  normalizeProvider,
  providerAuthHeaders,
  requestKind,
  requestThinkingFormat
} from '../shared/providerConfig.ts'
import { catalogEntry } from '../shared/providerCatalog.ts'
import { buildProtocolBody, chatEndpoint, hasCacheControl, stripCacheControl } from './protocol.ts'
import { retryPlan } from '../shared/retry.ts'
import { readNDJSON, readSSE } from './streamParsers.ts'

export type Channel = 'answer' | 'thinking'

/** Tools plus whatever the provider said the round cost. */
export interface StreamResult {
  calls: WireToolCall[]
  usage?: Usage
  /**
   * Responses: the reasoning item of this round, verbatim. It is encrypted for
   * one provider and model, so it only ever travels inside this turn's history.
   */
  reasoningItem?: string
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
 * Responses reports `input_tokens` as the whole prompt, cached part included —
 * the same convention `input` keeps here, so it is copied rather than summed.
 */
export function responsesUsage(reported: any): Usage | undefined {
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
  const input = num(reported?.input_tokens)
  const cached = num(reported?.input_tokens_details?.cached_tokens)
  const written = num(reported?.input_tokens_details?.cache_write_tokens)
  const output = num(reported?.output_tokens)
  const out: Usage = {}
  if (input !== undefined) out.input = input
  if (output !== undefined) out.output = output
  if (cached !== undefined) out.cached = cached
  if (written !== undefined) out.cacheWrite = written
  return Object.keys(out).length ? out : undefined
}

/** Gemini's prompt count includes the cached part, as `input` always does here. */
export function googleUsage(reported: any): Usage | undefined {
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
  const input = num(reported?.promptTokenCount)
  const cached = num(reported?.cachedContentTokenCount)
  const candidates = num(reported?.candidatesTokenCount)
  const thoughts = num(reported?.thoughtsTokenCount)
  const out: Usage = {}
  if (input !== undefined) out.input = input
  if (candidates !== undefined || thoughts !== undefined)
    out.output = (candidates ?? 0) + (thoughts ?? 0)
  if (cached !== undefined) out.cached = cached
  return Object.keys(out).length ? out : undefined
}

function parseEvent(payload: string): any {
  try {
    return JSON.parse(payload)
  } catch {
    throw new Error('响应不是有效的 JSON')
  }
}

interface OpenCall {
  id: string
  name: string
  args: string
}

/**
 * Responses streams one item at a time. Text and reasoning arrive as deltas;
 * a function call arrives as an added item, argument deltas and a done item
 * carrying the complete arguments.
 */
async function readResponses(
  body: ReadableStream<Uint8Array>,
  emit: (channel: Channel, text: string) => void,
  touch: () => void
): Promise<StreamResult> {
  const slots = new Map<number, OpenCall>()
  let usage: Usage | undefined
  let reasoningItem: string | undefined
  let terminal = false

  const slot = (index: number) => {
    let hit = slots.get(index)
    if (!hit) {
      hit = { id: '', name: '', args: '' }
      slots.set(index, hit)
    }
    return hit
  }
  const remember = (item: any) => {
    if (item?.type === 'reasoning') reasoningItem = JSON.stringify(item)
  }

  await readSSE(body, (payload) => {
    if (payload === '[DONE]') return
    const json = parseEvent(payload)
    // A relay may report an error in the chat/completions shape instead of a
    // failed response event; either way it must not look like a quiet end.
    if (json?.error && !json.type)
      throw new Error(String(json.error.message ?? '响应里有一个错误'))
    const type = String(json?.type ?? '')

    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') {
      if (typeof json.delta === 'string' && json.delta) emit('answer', json.delta)
      return
    }
    if (
      type === 'response.reasoning_summary_text.delta' ||
      type === 'response.reasoning_text.delta'
    ) {
      if (typeof json.delta === 'string' && json.delta) emit('thinking', json.delta)
      return
    }
    // Two summaries in a row read as one paragraph each.
    if (type === 'response.reasoning_summary_part.done') {
      emit('thinking', '\n\n')
      return
    }
    if (type === 'response.output_item.added') {
      const item = json.item
      if (item?.type === 'function_call') {
        touch()
        const hit = slot(Number(json.output_index ?? slots.size))
        hit.id = String(item.call_id ?? '')
        hit.name = String(item.name ?? '')
        if (typeof item.arguments === 'string') hit.args = item.arguments
      }
      return
    }
    if (type === 'response.function_call_arguments.delta') {
      slot(Number(json.output_index ?? 0)).args += String(json.delta ?? '')
      return
    }
    if (type === 'response.function_call_arguments.done') {
      // The done event carries the complete arguments: replace, don't append.
      slot(Number(json.output_index ?? 0)).args = String(json.arguments ?? '')
      return
    }
    if (type === 'response.output_item.done') {
      const item = json.item
      if (item?.type === 'function_call') {
        const hit = slot(Number(json.output_index ?? 0))
        hit.id = String(item.call_id ?? hit.id)
        hit.name = String(item.name ?? hit.name)
        if (typeof item.arguments === 'string') hit.args = item.arguments
      }
      remember(item)
      return
    }
    if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
      terminal = true
      const response = json.response ?? {}
      // Azure can leave the encrypted reasoning out of output_item.done and
      // only repeat the whole output on the terminal event.
      for (const item of response.output ?? []) remember(item)
      if (type === 'response.failed') {
        const error = response.error
        throw new Error(
          error
            ? `生成失败：${error.message ?? error.code ?? '没有说明'}`
            : `生成失败（${response.incomplete_details?.reason ?? response.status ?? '未知原因'}）`
        )
      }
      if (response.status === 'failed' || response.status === 'cancelled')
        throw new Error(String(response.error?.message ?? `生成失败（${response.status}）`))
      const incomplete = response.incomplete_details?.reason
      if (type === 'response.incomplete' && incomplete && incomplete !== 'max_output_tokens')
        throw new Error(`生成没有完成（${incomplete}）`)
      usage = responsesUsage(response.usage) ?? usage
      return
    }
    if (type === 'error') {
      throw new Error(json.message ? `生成失败：${json.message}` : '生成失败')
    }
  })

  if (!terminal) throw new Error('回答在结束之前中断')

  const calls = [...slots.values()].flatMap((call, index) => {
    if (!call.name) return []
    // Arguments cut off by an aborted stream must not be executed as no-args.
    try {
      JSON.parse(call.args || '{}')
    } catch {
      throw new Error(`工具调用缺少参数（${call.name}）`)
    }
    return [
      {
        id: call.id || `call_${index}_${call.name}`,
        name: call.name,
        args: call.args || '{}'
      }
    ]
  })
  return { calls, ...(usage ? { usage } : {}), ...(reasoningItem ? { reasoningItem } : {}) }
}

/**
 * Gemini streams whole parts per event: text and thought arrive as parts of the
 * candidate, a function call arrives complete with its arguments and, on Gemini
 * 3, the thought signature the next request has to hand back.
 */
async function readGoogle(
  body: ReadableStream<Uint8Array>,
  emit: (channel: Channel, text: string) => void,
  touch: () => void,
  model: string
): Promise<StreamResult> {
  const calls: WireToolCall[] = []
  let usage: Usage | undefined
  let finishReason: string | undefined

  await readSSE(body, (payload) => {
    if (payload === '[DONE]') return
    const json = parseEvent(payload)
    if (json.error) throw new Error(String(json.error.message ?? '响应里有一个错误'))
    const candidate = json.candidates?.[0]
    for (const part of candidate?.content?.parts ?? []) {
      if (typeof part.text === 'string' && part.text)
        emit(part.thought === true ? 'thinking' : 'answer', part.text)
      if (!part.functionCall) continue
      const name = String(part.functionCall.name ?? '')
      if (!name) continue
      touch()
      // Gemini 3 hands an id back; older models have none, so one is made up.
      const provided = String(part.functionCall.id ?? '')
      const id = provided && !calls.some((call) => call.id === provided)
        ? provided
        : `call_${calls.length}_${name}`
      const signature = typeof part.thoughtSignature === 'string' ? part.thoughtSignature : ''
      calls.push({
        id,
        name,
        args: JSON.stringify(part.functionCall.args ?? {}),
        ...(signature ? { signature, signatureModel: model } : {})
      })
    }
    if (candidate?.finishReason) finishReason = String(candidate.finishReason)
    if (json.usageMetadata) usage = googleUsage(json.usageMetadata) ?? usage
  })

  if (finishReason && !['STOP', 'MAX_TOKENS', 'CONTINUATION'].includes(finishReason))
    throw new Error(`生成没有完成（${finishReason}）`)
  return { calls, ...(usage ? { usage } : {}) }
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
  tools?: ToolSchema[],
  /**
   * Called once per pause before a retry, so the renderer can say
   * 「重试 1/2」 where it would otherwise still say 思考中.
   */
  onRetry?: (retry: { attempt: number; max: number; delayMs: number }) => void,
  /**
   * Whether a failed request may be sent again. A turn that the renderer can
   * retry from its own button (改写) turns this off: an automatic retry would
   * spend the reader's plan changes and hide the failure they asked to see.
   */
  retry = true
): Promise<StreamResult> {
  const provider = normalizeProvider(req.provider)
  const { model, temperature, messages, think } = req
  if (typeof model !== 'string' || !model.trim()) throw new Error('还没有填写模型 id')
  const key = String(apiKey ?? '').trim()

  // A catalog entry may route this one model to another protocol; the provider
  // keeps its own kind, which is what the key is bound to.
  const kind = requestKind(provider, model)
  const anthropic = kind === 'anthropic'
  const ollama = kind === 'ollama'
  const responses = kind === 'openai-responses'
  const google = kind === 'google'
  const url = chatEndpoint(provider.baseURL, kind, model)

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: ollama ? 'application/x-ndjson' : 'text/event-stream',
    ...providerAuthHeaders(provider, key)
  }
  if (anthropic) headers['anthropic-version'] = '2023-06-01'
  // Zero data retention: the endpoint refuses rather than falling back to an
  // upstream that keeps prompts, so this is only offered where it is honoured.
  if (provider.zdr === true && catalogEntry(provider)?.zdr) headers['x-cmd-zdr'] = '1'

  const body = buildProtocolBody({
    kind,
    providerKind: provider.kind,
    ...(provider.catalogId ? { catalogId: provider.catalogId } : {}),
    thinkingFormat: requestThinkingFormat(provider, model),
    model,
    temperature,
    messages,
    think,
    tools,
    contextLimit: req.contextLimit,
    baseURL: provider.baseURL,
    ...(req.attachmentData ? { attachmentData: req.attachmentData } : {})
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
      // Gemini's thinking lives inside generationConfig, so it has to be cut
      // out of there rather than deleted from the top level.
      const generation = body.generationConfig as Record<string, unknown> | undefined
      const thinkingRejected =
        google &&
        !!generation?.thinkingConfig &&
        ['thinkingConfig', 'thinkingBudget', 'thinkingLevel', 'includeThoughts'].some((field) =>
          detail.includes(field)
        )
      if (res.status === 400 && (rejected.length || cacheRejected || thinkingRejected)) {
        for (const field of rejected) delete (body as Record<string, unknown>)[field]
        // The encrypted reasoning is only requested to replay what `reasoning`
        // asked for; it goes with it.
        if (rejected.includes('reasoning')) delete (body as Record<string, unknown>).include
        if (cacheRejected) stripCacheControl(body as Record<string, unknown>)
        if (thinkingRejected && generation) delete generation.thinkingConfig
        return run()
      }
      // The status and the server's own pause travel with the error: the retry
      // loop below decides from them, not from a parsed message.
      const failure = new Error(
        `${provider.name} ${res.status}: ${detail || res.statusText}`
      ) as Error & { status?: number; retryAfter?: string | null }
      failure.status = res.status
      failure.retryAfter = res.headers.get('retry-after')
      throw failure
    }

    if (responses) return await readResponses(res.body, emit, () => (delivered = true))
    if (google) return await readGoogle(res.body, emit, () => (delivered = true), model)

    const calls = new Map<string, WireToolCall>()

    if (ollama) {
      await readNDJSON(res.body, (json) => {
        if (json.error)
          throw new Error(
            typeof json.error === 'string'
              ? json.error
              : String(json.error.message ?? '响应里有一个错误')
          )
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
        const ollamaCalls = message?.tool_calls ?? []
        if (ollamaCalls.length) delivered = true
        for (const [index, call] of ollamaCalls.entries()) {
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
        throw new Error('响应不是有效的 JSON')
      }
      if (json.error) throw new Error(json.error.message ?? '响应里有一个错误')

      if (anthropic) {
        if (json.type === 'message_start') {
          usage = foldAnthropicUsage(anthropicCounts, json.message?.usage)
        } else if (json.type === 'message_delta' && json.usage) {
          // Cumulative within the message, not deltas: replace, don't add. Newer
          // API versions repeat the input and cache counts here too.
          usage = foldAnthropicUsage(anthropicCounts, json.usage) ?? usage
        } else if (json.type === 'content_block_start' && json.content_block?.type === 'tool_use') {
          delivered = true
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
          throw new Error(json.error?.message ?? '响应里有一个错误')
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
      // Each dialect puts reasoning in its own field: reasoning_content,
      // reasoning, or thinking.
      const reasoning = delta.reasoning_content ?? delta.reasoning ?? delta.thinking
      if (typeof reasoning === 'string' && reasoning) emit('thinking', reasoning)
      if (typeof delta.content === 'string' && delta.content) emit('answer', delta.content)

      for (const item of delta.tool_calls ?? []) {
        delivered = true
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

  for (let retries = 0; ; retries++) {
    // A retry starts from zero: anything the failed attempt emitted would be
    // repeated, so `delivered` is reset with the bytes that never arrived.
    delivered = false
    try {
      return await run()
    } catch (error) {
      if (signal.aborted || !retry) throw error
      const failure = error as Error & {
        status?: number
        retryAfter?: string | null
        cause?: { code?: string; message?: string }
      }
      const plan = retryPlan({
        ...(typeof failure.status === 'number' ? { status: failure.status } : {}),
        retryAfter: failure.retryAfter ?? null,
        // undici hides a cut socket's reason in `cause`; both lines classify.
        message: [failure.message, failure.cause?.code, failure.cause?.message]
          .filter(Boolean)
          .join(' '),
        delivered,
        retries
      })
      if (!plan) throw error
      onRetry?.(plan)
      // A stop during the wait ends the turn at once: no further request.
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer)
          reject(
            signal.reason ??
              Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })
          )
        }
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort)
          resolve()
        }, plan.delayMs)
        signal.addEventListener('abort', abort, { once: true })
        if (signal.aborted) abort()
      })
    }
  }
}
