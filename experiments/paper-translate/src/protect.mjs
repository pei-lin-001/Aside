/**
 * Placeholders protect the two things a translator must never touch: inline
 * math and citation brackets. The token is intentionally hard to rewrite and
 * easy to count; validation happens after every model call.
 */

export const PLACEHOLDER_PATTERN = /⟦([MC])(\d+)⟧/g

const MATH_PATTERN = /\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$/g
const CITATION_PATTERN = /\[(\d+(?:\s*[,–—\-]\s*\d+)*)\](?:\s*[–—\-]\s*\[(\d+)\])?/g

function token(type, index) {
  return `⟦${type}${index}⟧`
}

/**
 * Math is replaced first. A bracket inside math is therefore part of the math
 * token and can never be mistaken for a citation.
 */
export function protectText(source) {
  const tokens = []
  let mathIndex = 0
  let citationIndex = 0
  let text = String(source ?? '')

  text = text.replace(MATH_PATTERN, (value, offset) => {
    mathIndex += 1
    const placeholder = token('M', mathIndex)
    tokens.push({ token: placeholder, type: 'math', value, offset })
    return placeholder
  })

  text = text.replace(CITATION_PATTERN, (value, first, second, offset) => {
    citationIndex += 1
    const placeholder = token('C', citationIndex)
    tokens.push({ token: placeholder, type: 'citation', value, offset })
    return placeholder
  })

  return { text, tokens }
}

export function validatePlaceholders(protectedSource, translated, tokens) {
  const expected = new Map(tokens.map((entry) => [entry.token, 0]))
  for (const match of String(translated ?? '').matchAll(PLACEHOLDER_PATTERN)) {
    const seen = `⟦${match[1]}${match[2]}⟧`
    if (expected.has(seen)) expected.set(seen, expected.get(seen) + 1)
  }
  const missing = []
  const duplicated = []
  for (const [placeholder, count] of expected) {
    if (count === 0) missing.push(placeholder)
    if (count > 1) duplicated.push(placeholder)
  }
  const known = new Set(tokens.map((entry) => entry.token))
  const unexpected = []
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

export function restoreText(translated, tokens, render = (value) => value) {
  let out = String(translated ?? '')
  for (const entry of tokens) {
    out = out.split(entry.token).join(render(entry.value, entry.type))
  }
  return out
}

export function countTokens(text) {
  return [...String(text ?? '').matchAll(PLACEHOLDER_PATTERN)].length
}
