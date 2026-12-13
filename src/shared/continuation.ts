import type { ChatMessage } from './types.ts'
import { CONTINUE_PROMPT } from './prompts.ts'

/**
 * Carrying a stopped answer on.
 *
 * A provider cannot be asked to carry on by handing it a trailing assistant
 * message: OpenAI's chat and responses APIs, Gemini and Ollama all treat it as
 * something to answer anew (often rewriting from the top), DeepSeek-class
 * servers insist the last turn is the user's, and Anthropic refuses a prefill
 * outright when thinking is on, and newer Claude models refuse it in general.
 * So the request ends with two messages instead: the words already written as
 * the assistant's own turn, then a user turn that asks for the rest. That last
 * turn belongs to the request only — it is never a node in the thread.
 */
export function continuationMessages(
  kept: readonly ChatMessage[],
  written: string
): ChatMessage[] {
  return [
    ...kept,
    { role: 'assistant', content: written },
    { role: 'user', content: CONTINUE_PROMPT }
  ]
}

/** Below this a shared opening is as likely to be a stock phrase as a repeat. */
export const CONTINUE_OVERLAP = 8

/**
 * How far into the new text the opening is compared. A repeat is a prefix, so a
 * model that has written this much without repeating has none; checking every
 * chunk until then is what makes a repeat split across two chunks still match.
 */
export const CONTINUE_SCAN_MAX = 400

/**
 * Drops a repeated opening: the longest tail of what was already written that
 * the new text starts with, when it is at least `min` characters. A model that
 * ignored 「接着写」 and restarted from the top loses that opening instead of
 * showing the reader the same sentences twice.
 */
export function stripRepeatedStart(
  written: string,
  incoming: string,
  min = CONTINUE_OVERLAP
): string {
  if (!written || !incoming) return incoming
  const most = Math.min(written.length, incoming.length)
  for (let size = most; size >= min; size -= 1) {
    if (written.endsWith(incoming.slice(0, size))) return incoming.slice(size)
  }
  return incoming
}
