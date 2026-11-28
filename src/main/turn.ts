import type { WireToolCall } from '../shared/types'

/**
 * The small pure pieces of the tool loop, kept apart from agent.ts because that
 * file reaches for Electron's secret store and so cannot be imported by a test.
 */

/**
 * What one tool result may cost the conversation. It is replayed on every later
 * round and every later turn, so a single huge file read must not be able to
 * crowd out everything else.
 */
export const TOOL_RESULT_CHARS = 60_000

/**
 * The same clipped text goes into this turn's history and into the stored wire
 * record. If the two differed, the next turn's prefix would not match what was
 * actually sent and the provider's cache would miss.
 */
export function clipToolResult(text: string): string {
  if (text.length <= TOOL_RESULT_CHARS) return text
  return `${text.slice(0, TOOL_RESULT_CHARS)}\n…（已截断，共 ${text.length} 字符）`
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
