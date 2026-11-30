import type {
  AttachmentData,
  ChatMessage,
  ProviderKind,
  ThinkingFormat,
  ToolSchema,
  WireToolCall
} from '../shared/types'
import {
  attachmentRefusal,
  dataBase64,
  expandUserText,
  filePartsOf,
  imageDataUrl,
  imagesOf
} from '../shared/attachments.ts'
import {
  defaultThinkingFormat,
  isDeepSeekEndpoint,
  isMistralEndpoint,
  joinProviderURL,
  validateProviderKind
} from '../shared/providerConfig.ts'
import { catalogEntry, catalogQuirks } from '../shared/providerCatalog.ts'

export const ANSWER_TOKENS = 8192

export function clampTemperature(kind: ProviderKind, raw: number): number {
  const finite = Number.isFinite(raw) ? raw : 0.7
  const upper = kind === 'anthropic' ? 1 : 2
  return Math.max(0, Math.min(upper, finite))
}

/**
 * DeepSeek's thinking mode wants the reasoning of a tool round handed back
 * while the same question is still being worked on; a later user message drops
 * it.
 *
 * Whether a round is "still being worked on" cannot depend on where the history
 * ends now: that moves with every turn, and with it the bytes of a message the
 * history already held. A request whose middle differs from the previous
 * request stops being a cache hit at that message — the whole conversation
 * after it is billed again. So the rule is a property of the round itself: it
 * followed a tool result, so it is part of a tool loop, and it keeps its
 * reasoning on every replay. The closing message of a tool loop has no call of
 * its own and carries nothing either way.
 */
export function openAIMessages(
  messages: ChatMessage[],
  options: { echoReasoning: boolean; attachmentData?: Record<string, AttachmentData> }
) {
  return messages.map((message) => {
    if (message.role === 'tool')
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content }
    if (message.role === 'assistant' && message.toolCalls?.length)
      return {
        role: 'assistant',
        content: message.content,
        ...(options.echoReasoning && message.reasoning
          ? { reasoning_content: message.reasoning }
          : {}),
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.args }
        }))
      }
    // A user message with an image is the one chat/completions shape that takes
    // content parts instead of a string. Text files are inlined below the images;
    // a PDF never reaches this branch (the request is refused first).
    if (message.role === 'user' && message.attachments?.length) {
      const images = imagesOf(message.attachments).map((ref) => ({
        type: 'image_url',
        image_url: { url: imageDataUrl(ref, options.attachmentData) }
      }))
      const text = expandUserText(message.content, message.attachments, options.attachmentData)
      // A text file alone stays a plain string: not every compatible server
      // accepts content parts, and there is no image that needs one.
      if (!images.length) return { role: 'user', content: text }
      const parts: Record<string, unknown>[] = [...images]
      if (text.trim()) parts.push({ type: 'text', text })
      return { role: 'user', content: parts }
    }
    return { role: message.role, content: message.content }
  })
}

type AnthropicBlock = Record<string, unknown>

/**
 * One call id is carried by two messages that must agree: the assistant's tool
 * call and its result. A protocol with its own id rules gets both rewritten in
 * one pass, so a replayed history still pairs every call with its result.
 */
export function normalizeToolCallIds(
  messages: ChatMessage[],
  normalize: (id: string, attempt: number) => string
): ChatMessage[] {
  const mapped = new Map<string, string>()
  const used = new Set<string>()
  const rewrite = (id: string) => {
    const hit = mapped.get(id)
    if (hit) return hit
    let attempt = 0
    let candidate = normalize(id, attempt)
    // Two long ids can land on the same short one; each rule salts its own
    // output, so the retry cannot be truncated back to the same value.
    while (used.has(candidate)) candidate = normalize(id, ++attempt)
    mapped.set(id, candidate)
    used.add(candidate)
    return candidate
  }
  return messages.map((message) => {
    if (message.role === 'assistant' && message.toolCalls?.length)
      return {
        ...message,
        toolCalls: message.toolCalls.map((call) => ({ ...call, id: rewrite(call.id) }))
      }
    if (message.role === 'tool') return { ...message, toolCallId: rewrite(message.toolCallId) }
    return message
  })
}

/**
 * Mistral accepts only nine alphanumerics as a tool-call id. The hash is
 * deterministic, so the same call keeps its id across rounds and turns; the
 * attempt only matters when two ids would collide.
 */
export function mistralCallId(id: string, attempt = 0): string {
  const plain = id.replace(/[^a-zA-Z0-9]/g, '')
  if (attempt === 0 && plain.length === 9) return plain
  const seed = attempt === 0 ? id : `${id}#${attempt}`
  let hash = 0x811c9dc5
  for (const char of seed) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193)
  }
  return (plain.slice(0, 2).padEnd(2, '0') + (hash >>> 0).toString(36).padStart(7, '0')).slice(0, 9)
}

/** Responses pairs items by an id field of at most 64 safe characters. */
export function responsesCallId(id: string, attempt = 0): string {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+$/, '') || 'call'
  if (attempt === 0) return clean.slice(0, 64) || 'call'
  return `${clean.slice(0, 60)}_${attempt.toString(36)}`.slice(0, 64)
}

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
 *
 * Plain text is always written as a `text` block, never as a bare string. The
 * cache breakpoint is put on the last block of the last message, and a string
 * cannot carry one: it would be rewritten into a block when its message happens
 * to be last and back into a string on the next request, so the byte after that
 * message changed on every turn and the cached prefix ended there. One shape for
 * every message keeps a conversation's bytes growing by appending only.
 */
export function anthropicMessages(
  messages: ChatMessage[],
  attachmentData?: Record<string, AttachmentData>
): AnthropicMessage[] {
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
    if (message.role === 'user' && message.attachments?.length) {
      const blocks: AnthropicBlock[] = []
      for (const ref of filePartsOf(message.attachments)) {
        const data = dataBase64(ref, attachmentData)
        blocks.push(
          ref.kind === 'image'
            ? {
                type: 'image',
                source: { type: 'base64', media_type: ref.mime || 'image/jpeg', data }
              }
            : {
                type: 'document',
                source: { type: 'base64', media_type: 'application/pdf', data }
              }
        )
      }
      const text = expandUserText(message.content, message.attachments, attachmentData)
      if (text.trim()) blocks.push({ type: 'text', text })
      if (blocks.length) out.push({ role: 'user', content: blocks })
      continue
    }
    if (!message.content.trim()) continue
    // A text block even when there is no breakpoint on it this round: see the
    // note above `anthropicMessages`. `cacheLastBlock` then only ever adds a
    // key to a block, never reshapes the message.
    out.push({ role: message.role, content: [{ type: 'text', text: message.content }] })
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
  const blocks: AnthropicBlock[] = Array.isArray(last.content)
    ? [...last.content]
    : [{ type: 'text', text: last.content }]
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

export function ollamaMessages(
  messages: ChatMessage[],
  attachmentData?: Record<string, AttachmentData>
) {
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
    if (message.role === 'user' && message.attachments?.length) {
      const images = imagesOf(message.attachments).map((ref) => dataBase64(ref, attachmentData))
      return {
        role: 'user',
        content: expandUserText(message.content, message.attachments, attachmentData),
        ...(images.length ? { images } : {})
      }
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
  if (kind === 'openai-responses')
    return {
      tools: tools.map((tool) => ({
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }))
    }
  if (kind === 'google')
    return {
      tools: [
        {
          functionDeclarations: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters
          }))
        }
      ]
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
  // Google's thinking is `generationConfig.thinkingConfig`, not a top-level
  // field of a chat/completions body.
  if (format === 'google') return {}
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

/** Tool arguments must parse on replay; a broken one becomes the same `{}` the loop ran. */
function toolArguments(args: string): string {
  return JSON.stringify(toolInput(args))
}

/**
 * The Responses API takes a flat list of items instead of chat turns: a call and
 * its result are separate items, paired by `call_id`, and a reasoning item has
 * to come before the output it produced.
 */
export function responsesInput(
  messages: ChatMessage[],
  attachmentData?: Record<string, AttachmentData>
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  for (const message of messages) {
    if (message.role === 'system') continue
    if (message.role === 'user') {
      const content: Record<string, unknown>[] = []
      for (const ref of filePartsOf(message.attachments)) {
        const data = dataBase64(ref, attachmentData)
        content.push(
          ref.kind === 'image'
            ? { type: 'input_image', image_url: imageDataUrl(ref, attachmentData) }
            : {
                type: 'input_file',
                filename: ref.name,
                file_data: `data:application/pdf;base64,${data}`
              }
        )
      }
      const text = expandUserText(message.content, message.attachments, attachmentData)
      if (text.trim() || !content.length) content.push({ type: 'input_text', text })
      out.push({ role: 'user', content })
      continue
    }
    if (message.role === 'tool') {
      out.push({ type: 'function_call_output', call_id: message.toolCallId, output: message.content })
      continue
    }
    if (message.reasoningItem) {
      try {
        const item: unknown = JSON.parse(message.reasoningItem)
        if (item && typeof item === 'object') out.push(item as Record<string, unknown>)
      } catch {
        // An item that will not parse is one the endpoint would reject anyway.
      }
    }
    if (message.content.trim())
      out.push({
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: message.content }]
      })
    for (const call of message.toolCalls ?? [])
      out.push({
        type: 'function_call',
        call_id: call.id,
        name: call.name,
        arguments: toolArguments(call.args)
      })
  }
  return out
}

/**
 * Responses thinking is one effort with an optional summary. The empty level
 * means "leave it to the model", as everywhere else here, so nothing is sent.
 * `include` is what lets a stateless tool loop hand its reasoning back.
 */
export function responsesReasoning(level?: string): Record<string, unknown> {
  const value = (level ?? '').trim()
  if (!value) return {}
  if (value === 'false') return { reasoning: { effort: 'none' } }
  return {
    reasoning: { effort: value === 'true' ? 'medium' : value, summary: 'auto' },
    include: ['reasoning.encrypted_content']
  }
}

export function responsesBody(input: {
  model: string
  temperature: number
  messages: ChatMessage[]
  think?: string
  tools?: ToolSchema[]
  omitTemperature: boolean
  attachmentData?: Record<string, AttachmentData>
}): Record<string, unknown> {
  const messages = normalizeToolCallIds(input.messages, responsesCallId)
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
  return {
    model: input.model,
    // `instructions` carries the system prompt for every turn; pi sends it as a
    // developer item instead, which older non-reasoning models reject.
    ...(system ? { instructions: system } : {}),
    input: responsesInput(messages, input.attachmentData),
    stream: true,
    // Nothing is kept on the vendor's side: the conversation is replayed whole
    // on every turn.
    store: false,
    ...(input.omitTemperature ? {} : { temperature: input.temperature }),
    ...responsesReasoning(input.think),
    ...toolField('openai-responses', input.tools)
  }
}

interface GoogleContent {
  role: 'user' | 'model'
  parts: Record<string, unknown>[]
}

/** Gemini 3 and later expect the client to hand tool-call ids back. */
export function geminiNeedsCallIds(model: string): boolean {
  const id = String(model ?? '').toLowerCase()
  if (id.startsWith('claude-') || id.startsWith('gpt-oss-')) return true
  const major = /^gemini(?:-live)?-(\d+)/.exec(id)
  return !!major && Number(major[1]) >= 3
}

/**
 * Gemini has no tool-call ids of its own: one is made up here so a result can
 * pair with its call, and the same id goes back on both for Gemini 3.
 * Thought signatures are opaque and only valid for the model that issued them.
 */
export function googleContents(
  messages: ChatMessage[],
  model: string,
  attachmentData?: Record<string, AttachmentData>
): GoogleContent[] {
  const contents: GoogleContent[] = []
  const needsId = geminiNeedsCallIds(model)
  for (const message of messages) {
    if (message.role === 'system') continue
    if (message.role === 'user') {
      const parts: Record<string, unknown>[] = filePartsOf(message.attachments).map((ref) => ({
        inlineData: {
          mimeType: ref.mime || (ref.kind === 'pdf' ? 'application/pdf' : 'image/jpeg'),
          data: dataBase64(ref, attachmentData)
        }
      }))
      const text = expandUserText(message.content, message.attachments, attachmentData)
      if (text.trim()) parts.push({ text })
      if (!parts.length) continue
      contents.push({ role: 'user', parts })
      continue
    }
    if (message.role === 'assistant') {
      const parts: Record<string, unknown>[] = []
      if (message.content.trim()) parts.push({ text: message.content })
      for (const call of message.toolCalls ?? []) {
        const signature =
          call.signature && (call.signatureModel ?? model) === model ? call.signature : undefined
        parts.push({
          functionCall: {
            name: call.name,
            args: toolInput(call.args),
            ...(needsId ? { id: call.id } : {})
          },
          ...(signature ? { thoughtSignature: signature } : {})
        })
      }
      if (parts.length) contents.push({ role: 'model', parts })
      continue
    }
    // Parallel calls answer in one user turn, which is what Gemini expects.
    const part: Record<string, unknown> = {
      functionResponse: {
        name: message.name,
        response: { output: message.content },
        ...(needsId ? { id: message.toolCallId } : {})
      }
    }
    const last = contents[contents.length - 1]
    if (last?.role === 'user' && last.parts.some((item) => 'functionResponse' in item))
      last.parts.push(part)
    else contents.push({ role: 'user', parts: [part] })
  }
  return contents
}

/** pi's model-id rule: Gemini 3 and later switch with a level, 2.5 with a budget. */
export function googleUsesThinkingLevel(model: string): boolean {
  const id = String(model ?? '').toLowerCase()
  return (
    /gemini-3(?:\.\d+)?-(?:pro|flash)/.test(id) ||
    /gemini-(?:[4-9]|[1-9]\d)/.test(id) ||
    id === 'gemini-flash-latest' ||
    id === 'gemini-flash-lite-latest' ||
    /gemma-?4/.test(id)
  )
}

/** pi's per-model thinking budgets, in tokens. An unmatched model thinks dynamically. */
const GOOGLE_BUDGETS: { match: RegExp; budgets: Record<string, number> }[] = [
  { match: /2\.5-pro/, budgets: { minimal: 128, low: 2048, medium: 8192, high: 32768 } },
  { match: /2\.5-flash-lite/, budgets: { minimal: 512, low: 2048, medium: 8192, high: 24576 } },
  { match: /2\.5-flash/, budgets: { minimal: 128, low: 2048, medium: 8192, high: 24576 } }
]

const GOOGLE_LEVELS: Record<string, string> = {
  minimal: 'MINIMAL',
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH'
}

/** Room a level-model's thinking may take, for sizing the output ceiling. */
const GOOGLE_LEVEL_BUDGETS: Record<string, number> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384
}

export function googleThinkingConfig(
  model: string,
  level?: string
): Record<string, unknown> | undefined {
  const value = (level ?? '').trim()
  if (!value) return undefined
  if (googleUsesThinkingLevel(model)) {
    // A level model cannot always be switched off; pi falls back to its lowest
    // level rather than sending a field the model rejects.
    const wire = GOOGLE_LEVELS[value === 'false' ? 'minimal' : value]
    return { includeThoughts: true, ...(wire ? { thinkingLevel: wire } : {}) }
  }
  if (value === 'false') return { thinkingBudget: 0 }
  const budgets = GOOGLE_BUDGETS.find((entry) => entry.match.test(model))?.budgets
  const budget = budgets ? budgets[value] : -1
  return { includeThoughts: true, ...(budget !== undefined ? { thinkingBudget: budget } : {}) }
}

export function googleBody(input: {
  model: string
  temperature: number
  messages: ChatMessage[]
  think?: string
  tools?: ToolSchema[]
  omitTemperature: boolean
  /** The model's own output ceiling, when the catalog knows it. */
  maxOutput?: number
  attachmentData?: Record<string, AttachmentData>
}): Record<string, unknown> {
  const system = input.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
  const thinking = googleThinkingConfig(input.model, input.think)
  // Thinking counts against the output ceiling, so the answer keeps ANSWER_TOKENS
  // of room on top of it (pi's rule, with base = our answer cap).
  const level = (input.think ?? '').trim()
  const budget =
    typeof thinking?.thinkingBudget === 'number'
      ? Math.max(0, thinking.thinkingBudget)
      : thinking && level && level !== 'false'
        ? (GOOGLE_LEVEL_BUDGETS[level] ?? GOOGLE_LEVEL_BUDGETS.medium)
        : 0
  const wanted = ANSWER_TOKENS + budget
  const maxOutputTokens =
    input.maxOutput && input.maxOutput > 0 ? Math.min(wanted, input.maxOutput) : wanted
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: googleContents(input.messages, input.model, input.attachmentData),
    generationConfig: {
      ...(input.omitTemperature ? {} : { temperature: input.temperature }),
      maxOutputTokens,
      ...(thinking ? { thinkingConfig: thinking } : {})
    },
    ...toolField('google', input.tools)
  }
}

export function buildProtocolBody(input: {
  /** The protocol this request actually speaks (see `requestKind`). */
  kind: ProviderKind | string
  /**
   * The provider's own protocol, when one model overrides it: the catalog entry
   * is keyed on the provider, so its quirks still have to be found there.
   */
  providerKind?: ProviderKind | string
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
  /** The bytes behind every user-message attachment ref, loaded by the main process. */
  attachmentData?: Record<string, AttachmentData>
}): Record<string, unknown> {
  const kind = validateProviderKind(input.kind)
  // The catalog entry is keyed on the provider's own protocol, which may differ
  // from the one this model is sent on.
  const providerKind = input.providerKind ? validateProviderKind(input.providerKind) : kind
  const temperature = clampTemperature(kind, input.temperature)
  const tools = toolField(kind, input.tools)
  const format = input.thinkingFormat ?? defaultThinkingFormat(kind)
  // A protocol that has no block for a PDF must not be handed one. This is the
  // last gate before the bytes go out: the composers already refused, but a
  // preset can be switched after the tray was filled.
  if (input.attachmentData) {
    const entry = catalogEntry({ kind: providerKind, catalogId: input.catalogId })
    const refs = input.messages.flatMap((message) =>
      message.role === 'user' ? (message.attachments ?? []) : []
    )
    const refusal = attachmentRefusal(refs, {
      kind,
      ...(entry ? { catalogId: entry.id } : {})
    })
    if (refusal) throw new Error(refusal)
  }
  // Declared differences for this one model: some endpoints reject a
  // temperature next to thinking, and asking for more output than a model takes
  // is a 400 as well.
  const quirks = catalogQuirks({ kind: providerKind, catalogId: input.catalogId }, input.model)
  const temperatureField = quirks.omitTemperature ? {} : { temperature }
  // A declared `none` means the dialect has no switch, whatever the protocol's
  // own shape would otherwise be.
  const think = format === 'none' ? undefined : input.think

  if (kind === 'openai-responses')
    return responsesBody({
      model: input.model,
      temperature,
      messages: input.messages,
      ...(think ? { think } : {}),
      ...(input.tools ? { tools: input.tools } : {}),
      omitTemperature: quirks.omitTemperature === true,
      ...(input.attachmentData ? { attachmentData: input.attachmentData } : {})
    })

  if (kind === 'google')
    return googleBody({
      model: input.model,
      temperature,
      messages: input.messages,
      ...(think ? { think } : {}),
      ...(input.tools ? { tools: input.tools } : {}),
      omitTemperature: quirks.omitTemperature === true,
      ...(quirks.maxOutput ? { maxOutput: quirks.maxOutput } : {}),
      ...(input.attachmentData ? { attachmentData: input.attachmentData } : {})
    })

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
      messages: cacheLastBlock(anthropicMessages(input.messages, input.attachmentData)),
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
      messages: ollamaMessages(input.messages, input.attachmentData),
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

  // Mistral's tool-call ids are nine alphanumerics and nothing else, on every
  // replayed call and its result.
  const mistral = input.catalogId === 'mistral' || isMistralEndpoint(input.baseURL ?? '')
  const wire = mistral ? normalizeToolCallIds(input.messages, mistralCallId) : input.messages

  return {
    model: input.model,
    ...temperatureField,
    messages: openAIMessages(wire, {
      echoReasoning,
      ...(input.attachmentData ? { attachmentData: input.attachmentData } : {})
    }),
    stream: true,
    // Without this the stream never reports tokens. A server that does not know
    // the field is retried once without it (see providers.ts).
    stream_options: { include_usage: true },
    ...thinkField,
    ...tools
  }
}

/**
 * Azure's v1 API lives under `/openai/v1` whatever part of it the reader
 * typed, which is what pi's azure-openai-config.js normalises. Only Azure
 * hosts are touched; any other Responses endpoint is used as given.
 */
export function azureV1Base(baseURL: string): string {
  let url: URL
  try {
    url = new URL(baseURL)
  } catch {
    return baseURL
  }
  const host = url.hostname.toLowerCase()
  const azure =
    host.endsWith('.openai.azure.com') ||
    host.endsWith('.cognitiveservices.azure.com') ||
    host.endsWith('.ai.azure.com')
  if (!azure) return baseURL
  const path = url.pathname.replace(/\/+$/, '')
  if (path === '' || path === '/openai' || path === '/openai/v1/responses')
    return `${url.origin}/openai/v1`
  return baseURL
}

export function chatEndpoint(baseURL: string, kind: ProviderKind | string, model = ''): string {
  const providerKind = validateProviderKind(kind)
  if (providerKind === 'ollama') return joinProviderURL(baseURL, 'api/chat')
  if (providerKind === 'anthropic') return joinProviderURL(baseURL, 'messages')
  if (providerKind === 'openai-responses')
    return joinProviderURL(azureV1Base(baseURL), 'responses')
  if (providerKind === 'google') {
    const id = String(model).trim().replace(/^models\//, '')
    return `${joinProviderURL(baseURL, `models/${encodeURIComponent(id)}:streamGenerateContent`)}?alt=sse`
  }
  return joinProviderURL(baseURL, 'chat/completions')
}
