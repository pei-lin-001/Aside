import type { ChatMessage, WireToolCall } from '../shared/types'
import { estimateTokens, messageTokens } from '../shared/tokens.ts'
import { ANSWER_TOKENS } from './protocol.ts'

/**
 * The small pure pieces of the tool loop, kept apart from agent.ts because that
 * file reaches for Electron's secret store and so cannot be imported by a test.
 */

/**
 * A tool result is replayed on every later round and every later turn, so one
 * huge read must not crowd out everything else. The per-result cap is what a
 * single result may take; the pool is what all results of one turn may take,
 * and both are in estimated tokens rather than characters (sixty thousand
 * Chinese characters are sixty thousand tokens, not fifteen thousand).
 */
export const TOOL_RESULT_TOKENS = 12_000
export const TOOL_RESULTS_TOKENS = 24_000
/** Never make a result uselessly tiny; a few hundred tokens still says something. */
export const TOOL_RESULT_FLOOR = 400

/**
 * The conversation's token cost, counted once per message. A tool round pushes
 * new messages onto the same history and needs the whole total again, so
 * counting everything every round re-walks the whole context — up to 24 times
 * in one turn, with the context at its largest. Messages are immutable once
 * pushed, which is what makes a WeakMap keyed by the object a safe memo: it
 * dies with the history.
 */
export class MessageTokens {
  private readonly counts = new WeakMap<ChatMessage, number>()

  /** What this message costs; computed on first sight, then reused. */
  count(message: ChatMessage): number {
    const known = this.counts.get(message)
    if (known !== undefined) return known
    const value = messageTokens([message])
    this.counts.set(message, value)
    return value
  }

  /** `messageTokens(messages)`, with only the messages not seen before counted. */
  total(messages: readonly ChatMessage[]): number {
    let sum = 0
    for (const message of messages) sum += this.count(message)
    return sum
  }
}

/** Tokens left for the model's next answer before tool results may use the rest. */
function answerReserve(limit: number): number {
  return Math.min(ANSWER_TOKENS, Math.max(512, Math.floor(limit / 4)))
}

/** How many tokens this turn's tool results may spend in total. */
export function toolResultRoom(limit: number | undefined, used: number): number {
  const known = limit && limit > 0 ? limit : 0
  const room = known ? Math.max(0, known - used - answerReserve(known)) : TOOL_RESULTS_TOKENS
  return Math.min(TOOL_RESULTS_TOKENS, room)
}

/**
 * A prefix whose estimate fits `tokens`, never splitting a surrogate pair.
 * Kept linear: results can be a quarter of a megabyte.
 */
export function prefixToTokens(text: string, tokens: number): string {
  let cjk = 0
  let length = 0
  for (const char of text) {
    const isCjk = /[\u3000-\u9fff\uff00-\uffef]/.test(char)
    const nextCjk = cjk + (isCjk ? 1 : 0)
    const nextLength = length + char.length
    if (Math.ceil(nextCjk + (nextLength - nextCjk) / 4) > tokens) break
    cjk = nextCjk
    length = nextLength
  }
  return text.slice(0, length)
}

/** The same clipped text goes into this turn's history and into the stored wire. */
export function clipResult(text: string, tokens: number): string {
  const total = estimateTokens(text)
  if (total <= tokens) return text
  const head = prefixToTokens(text, Math.max(1, tokens - 32))
  return `${head}\n…（已截断，原结果约 ${total} tokens；用 offset/limit 或更窄的条件再取。）`
}

/**
 * The token budget one answer's tool results share. `used` is the conversation
 * as it stands right now (system, schemas and messages); `remaining` counts the
 * results this round still has to produce, so several large ones split what is
 * left instead of each taking the whole pool.
 */
export class ToolResultBudget {
  private left: number

  constructor(input: { limit?: number; used: number }) {
    this.left = toolResultRoom(input.limit, input.used)
  }

  take(text: string, remaining = 1): string {
    const cap = Math.min(
      TOOL_RESULT_TOKENS,
      Math.max(TOOL_RESULT_FLOOR, Math.floor(this.left / Math.max(1, remaining)))
    )
    const clipped = clipResult(text, cap)
    this.left = Math.max(0, this.left - estimateTokens(clipped))
    return clipped
  }
}

/**
 * Ids must be unique across the whole conversation, not just one answer. A
 * provider's call ids are not: Ollama's fallback is `call_${index}_${name}`,
 * identical on every round and every turn, so the turn, round and position have
 * to be part of the id or a replayed conversation would carry duplicate
 * tool_use ids, and their approval keys would collide too.
 */
export function toolRowId(turn: string, round: number, index: number, callId: string): string {
  return `r${round}_${index}_${turn}_${callId}`
}

/**
 * Ids go into the stored wire and are replayed on later turns — possibly to
 * another provider after a preset switch. Anthropic pairs tool_use and
 * tool_result by id and expects them unique across the request, so every round
 * gets turn-wide unique ids here. Ids are opaque on all three protocols; the
 * arguments stay byte for byte as the provider sent them.
 */
export function roundCalls(turn: string, round: number, calls: WireToolCall[]): WireToolCall[] {
  return calls.map((call, index) => ({
    ...call,
    id: toolRowId(turn, round, index, call.id)
  }))
}

/**
 * The wire as it is stored and reported: everything this turn added, minus the
 * protocol-local blobs. A Responses reasoning item is encrypted for the one
 * provider and model that issued it, so it may live in this turn's history —
 * where the tool loop hands it back — but must never be replayed to whatever
 * provider the reader picks next.
 */
export function storedWire(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    if (message.role !== 'assistant' || !message.reasoningItem) return message
    const { reasoningItem: _dropped, ...rest } = message
    return rest
  })
}

/**
 * The wire a stopped round may still contribute. A write that already ran must
 * stay in the conversation so the model knows the file changed; a call that
 * never produced a result is dropped rather than left without one — every
 * protocol pairs a tool call with its result inside the next message.
 */
export function stoppedRound(
  assistant: ChatMessage,
  calls: WireToolCall[],
  results: ChatMessage[]
): ChatMessage[] {
  if (assistant.role !== 'assistant' || !calls.length || calls.length !== results.length) return []
  return [{ ...assistant, toolCalls: calls }, ...results]
}
