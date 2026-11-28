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
 * Row ids must be unique across the whole answer. A provider's call ids are not:
 * Ollama makes them `call_${index}_${name}`, identical on every round, so the
 * round and position have to be part of the id or a second round's rows would
 * overwrite the first's, and so would their approval keys.
 */
export function toolRowId(round: number, index: number, callId: string): string {
  return `r${round}_${index}_${callId}`
}
