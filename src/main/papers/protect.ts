/**
 * Placeholders protect the two things a translator must never touch: inline
 * math and citation brackets. The token is intentionally hard to rewrite and
 * easy to count; validation happens after every model call.
 *
 * The protected text is what the model sees and what the cache key is taken
 * from; the tokens are restored after the call, so stored translations keep the
 * reader's `$…$` and `[12]` exactly as the paper printed them.
 */

export const PLACEHOLDER_PATTERN = /⟦([MC])(\d+)⟧/g

const MATH_PATTERN = /\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$/g
const CITATION_PATTERN = /\[(\d+(?:\s*[,–—\-]\s*\d+)*)\](?:\s*[–—\-]\s*\[(\d+)\])?/g

export type PlaceholderType = 'math' | 'citation'

export interface Placeholder {
  token: string
  type: PlaceholderType
  /** The original source run the token stands for. */
  value: string
  offset: number
}

export interface ProtectedText {
  text: string
  tokens: Placeholder[]
}

function token(type: 'M' | 'C', index: number): string {
  return `⟦${type}${index}⟧`
}

/**
 * Math is replaced first. A bracket inside math is therefore part of the math
 * token and can never be mistaken for a citation.
 */
export function protectText(source: unknown): ProtectedText {
  const tokens: Placeholder[] = []
  let mathIndex = 0
  let citationIndex = 0
  let text = String(source ?? '')

  text = text.replace(MATH_PATTERN, (value, offset: number) => {
    mathIndex += 1
    const placeholder = token('M', mathIndex)
    tokens.push({ token: placeholder, type: 'math', value, offset })
    return placeholder
  })

  text = text.replace(CITATION_PATTERN, (value, _first: string, _second: string, offset: number) => {
    citationIndex += 1
    const placeholder = token('C', citationIndex)
    tokens.push({ token: placeholder, type: 'citation', value, offset })
    return placeholder
  })

  return { text, tokens }
}

export interface Validation {
  ok: boolean
  missing: string[]
  duplicated: string[]
  unexpected: string[]
}

export function validatePlaceholders(translated: unknown, tokens: Placeholder[]): Validation {
  const expected = new Map(tokens.map((entry) => [entry.token, 0]))
  for (const match of String(translated ?? '').matchAll(PLACEHOLDER_PATTERN)) {
    const seen = `⟦${match[1]}${match[2]}⟧`
    if (expected.has(seen)) expected.set(seen, (expected.get(seen) ?? 0) + 1)
  }
  const missing: string[] = []
  const duplicated: string[] = []
  for (const [placeholder, count] of expected) {
    if (count === 0) missing.push(placeholder)
    if (count > 1) duplicated.push(placeholder)
  }
  const known = new Set(tokens.map((entry) => entry.token))
  const unexpected: string[] = []
  for (const match of String(translated ?? '').matchAll(PLACEHOLDER_PATTERN)) {
    const placeholder = `⟦${match[1]}${match[2]}⟧`
    if (!known.has(placeholder) && !unexpected.includes(placeholder)) unexpected.push(placeholder)
  }
  return {
    ok: missing.length === 0 && duplicated.length === 0 && unexpected.length === 0,
    missing,
    duplicated,
    unexpected
  }
}

export function restoreText(
  translated: unknown,
  tokens: Placeholder[],
  render: (value: string, type: PlaceholderType) => string = (value) => value
): string {
  let out = String(translated ?? '')
  for (const entry of tokens) out = out.split(entry.token).join(render(entry.value, entry.type))
  return out
}

export function countTokens(text: unknown): number {
  return [...String(text ?? '').matchAll(PLACEHOLDER_PATTERN)].length
}
