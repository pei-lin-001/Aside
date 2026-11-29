import katex from 'katex'

/**
 * Inline fragments can contain MinerU's <sup>/<sub> tags as well as protected
 * math and citations. Escape everything else so translated text cannot inject
 * HTML, but keep the handful of tags that carry meaning in a citation.
 */

const ALLOWED_TAG = /(<\/?(?:sub|sup|i|b|em|strong|br|code)\b[^>]*>)/gi
const ALLOWED_TAG_ONLY = /^<\/?(?:sub|sup|i|b|em|strong|br|code)\b[^>]*>$/i
const MATH = /\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$/g

export function escapeText(value) {
  return String(value ?? '')
    .replace(/&(?!(?:amp|lt|gt|quot|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function mathHtml(latex, displayMode = false) {
  const value = String(latex ?? '').trim()
  const body = value.startsWith('$$') && value.endsWith('$$')
    ? value.slice(2, -2)
    : value.startsWith('$') && value.endsWith('$')
      ? value.slice(1, -1)
      : value
  try {
    return katex.renderToString(body, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false
    })
  } catch {
    return `<code class="math-fallback">${escapeText(latex)}</code>`
  }
}

/**
 * KaTeX display math, with the equation number kept outside the formula so
 * it can right-align without becoming part of the math.
 */
export function displayMathHtml(latex, number = '') {
  return `<div class="equation"><div class="equation-body">${mathHtml(latex, true)}</div>${number ? `<span class="equation-number">(${escapeText(number)})</span>` : ''}</div>`
}

function escapeWithTags(value) {
  return String(value ?? '')
    .split(ALLOWED_TAG)
    .map((part) => (ALLOWED_TAG_ONLY.test(part) ? part : escapeText(part)))
    .join('')
}

/**
 * Small models sometimes rewrite a source symbol as inline LaTeX even though
 * the source itself had no protected math token. Render those raw $...$ runs
 * rather than printing dollar signs into the PDF.
 */
function formatText(value) {
  const source = String(value ?? '')
  let out = ''
  let last = 0
  for (const match of source.matchAll(MATH)) {
    out += escapeWithTags(source.slice(last, match.index))
    out += mathHtml(match[0], match[0].startsWith('$$'))
    last = match.index + match[0].length
  }
  out += escapeWithTags(source.slice(last))
  return out
}

/** Replace protected tokens, then escape the remaining prose. */
export function renderRich(text, tokens = []) {
  const byToken = new Map(tokens.map((entry) => [entry.token, entry]))
  const source = String(text ?? '')
  const pattern = /⟦([MC])(\d+)⟧/g
  let out = ''
  let last = 0
  for (const match of source.matchAll(pattern)) {
    out += formatText(source.slice(last, match.index))
    const entry = byToken.get(match[0])
    if (entry?.type === 'math') out += mathHtml(entry.value)
    else if (entry?.type === 'citation') out += `<span class="cite">${escapeText(entry.value)}</span>`
    else out += escapeText(match[0])
    last = match.index + match[0].length
  }
  out += formatText(source.slice(last))
  return out
}

/** For MinerU table HTML: only math is converted; the table markup stays. */
export function renderMathInHtml(html) {
  return String(html ?? '').replace(MATH, (value) => {
    const display = value.startsWith('$$')
    const latex = display ? value.slice(2, -2) : value.slice(1, -1)
    return mathHtml(latex, display)
  })
}

export function renderSourceRich(source) {
  // Callers that need citations/math protected can use protectText first.
  return renderRich(source)
}
