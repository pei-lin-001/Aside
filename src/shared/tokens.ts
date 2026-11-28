import type { ChatMessage, ToolSchema } from './types'
import { toolSchemas } from './toolSchemas.ts'
import { attachmentsTokens } from './attachments.ts'

/**
 * CJK is roughly one token per character; latin roughly four characters.
 *
 * Scanned by UTF-16 code unit, not code point: `text.length` below already
 * counts a surrogate pair as two, so counting each half separately is what
 * keeps an emoji worth half a token rather than one. A per-character `for…of`
 * plus a regex measured ~7.5× slower, and this runs per streamed frame.
 */
export function estimateTokens(text: string): number {
  let cjk = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if ((code >= 0x3000 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef)) cjk += 1
  }
  return Math.ceil(cjk + (text.length - cjk) / 4)
}

/**
 * What a conversation costs when replayed: content, roles, tool arguments, the
 * reasoning a thinking provider asks to have echoed back with its calls, and
 * the attachments a user message carries. Attachments are charged even though
 * their bytes are not in `content`: images and PDFs go as separate parts.
 */
export function messageTokens(messages: ChatMessage[]): number {
  let total = 0
  for (const message of messages) {
    total += estimateTokens(message.content) + 4
    if (message.role === 'user') total += attachmentsTokens(message.attachments)
    if (message.role === 'assistant') {
      if (message.reasoning) total += estimateTokens(message.reasoning) + 2
      for (const call of message.toolCalls ?? [])
        total += estimateTokens(call.args) + estimateTokens(call.name) + 4
    }
  }
  return total
}

/** What the tool block costs the prompt; providers count the JSON they receive. */
export function toolSchemaTokens(tools: ToolSchema[]): number {
  return estimateTokens(JSON.stringify(tools))
}

/**
 * Measured JSON size of the project tool block. The renderer has to price it
 * before it knows the request, so it uses the same list the agent sends.
 */
export const TOOL_SCHEMA_TOKENS = toolSchemaTokens(toolSchemas())
