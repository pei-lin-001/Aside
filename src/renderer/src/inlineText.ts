/**
 * One line of model-written text, typeset where a paragraph is too much: a
 * conversation's title, a branch's label, a quote card's summary, a jump card
 * and the breadcrumb. These places used to print markdown as it was written — a
 * formula's dollars, a heading's hashes, a bold word's stars.
 *
 * The pieces are the source's own segments, so the caller can draw a formula
 * with KaTeX and everything else as text. This module only decides where the
 * cuts are; nothing here renders or measures.
 *
 * A line is inline all the way: a display formula is shown inline (a card two
 * rows tall is not a title), a block construct contributes its words only, and
 * the result never contains a newline.
 */

/** What one segment of a line is. */
export type InlinePiece =
  | { kind: 'text'; text: string }
  /** Math; `tex` is what KaTeX is given. */
  | { kind: 'math'; tex: string }

/** The longest a title or a label is allowed to become, in characters. */
export const INLINE_MAX = 120

/**
 * The source `InlineText` draws: markup stripped, and never cut by character.
 *
 * The cut belongs to `inlinePieces`, which treats a formula as one piece. A
 * character cap applied before parsing can land inside `\sqrt`, and what is
 * left of it then renders as a stray backslash at the end of a title.
 */
export function inlineSource(source: string): string {
  return stripInlineMarkdown(source, Number.POSITIVE_INFINITY)
}

/** A formula longer than this is a paragraph that lost its fence. */
const MATH_MAX = 200

const CJK = /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/

/**
 * Whether a `$…$` body reads as math rather than as money or as prose between
 * two prices: `$5 与 $6` is a sentence, `$a^2$` is a formula. The marks only
 * math has are enough, plus a bare letter; a plain number is a price.
 */
export function looksLikeMath(tex: string): boolean {
  const body = tex.trim()
  if (!body || body.length > MATH_MAX) return false
  if (CJK.test(body)) return false
  if (/^\d+(?:[.,]\d+)?$/.test(body)) return false
  return /[\\^_=+*/<>()[\]{}|]|[A-Za-z]/.test(body)
}

const DOUBLE = /^\$\$([\s\S]+?)\$\$$/
const ESCAPED_DISPLAY = /^\\\[([\s\S]+?)\\\]/
const ESCAPED_INLINE = /^\\\(([\s\S]+?)\\\)/

/** The next unescaped `$`, or -1. */
function closingDollar(text: string, from: number): number {
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === '\\') {
      at += 1
      continue
    }
    if (text[at] === '$') return at
  }
  return -1
}

/** Where the next formula in `text` begins, if one does. */
function formulaAt(text: string, from: number): { at: number; end: number; tex: string } | null {
  for (let at = from; at < text.length; at += 1) {
    if (text[at] === '\\') {
      const rest = text.slice(at)
      const escaped = ESCAPED_DISPLAY.exec(rest) ?? ESCAPED_INLINE.exec(rest)
      if (escaped) return { at, end: at + escaped[0].length, tex: escaped[1] }
      // Not a formula opener: the backslash escapes the character after it.
      at += 1
      continue
    }
    if (text[at] !== '$') continue
    const rest = text.slice(at)
    const doubled = DOUBLE.exec(rest)
    if (doubled) return { at, end: at + doubled[0].length, tex: doubled[1] }
    const close = closingDollar(text, at + 1)
    if (close > at + 1) {
      const tex = text.slice(at + 1, close)
      if (looksLikeMath(tex)) return { at, end: close + 1, tex }
    }
    // A lone `$` before a number is a price, not an opener: the search goes on
    // past it, so `$5 与 $6` cannot pair into one "formula".
    at += 1
  }
  return null
}

/**
 * Splits one line of markdown into text and formulas.
 *
 * Code spans are literal — their dollars are not math — so each one is its own
 * text piece and the search for a formula resumes after it. Anything the guards
 * reject stays text: a line half a formula long reads better as written.
 */
export function inlinePieces(source: string, max = INLINE_MAX): InlinePiece[] {
  const line = source.replace(/\r\n?/g, '\n').split('\n')[0].trim()
  if (!line) return []
  const pieces: InlinePiece[] = []
  let at = 0
  while (at < line.length) {
    const code = line.indexOf('`', at)
    // The formula search stops at the code span, if there is one.
    const limit = code < 0 ? line.length : code
    const segment = line.slice(at, limit)
    let cursor = 0
    for (;;) {
      const found = formulaAt(segment, cursor)
      if (!found) {
        if (segment.slice(cursor)) pieces.push({ kind: 'text', text: segment.slice(cursor) })
        break
      }
      if (found.at > cursor) pieces.push({ kind: 'text', text: segment.slice(cursor, found.at) })
      pieces.push({ kind: 'math', tex: found.tex.trim() })
      cursor = found.end
    }
    if (code < 0) break
    const close = line.indexOf('`', code + 1)
    if (close < 0) {
      pieces.push({ kind: 'text', text: line.slice(code) })
      break
    }
    // The span's words, with its backticks off: a title is read, not parsed.
    pieces.push({ kind: 'text', text: line.slice(code + 1, close) })
    at = close + 1
  }
  return cutPieces(pieces, max)
}

/** Keeps the line to `max` characters, counting a formula as its own source. */
function cutPieces(pieces: InlinePiece[], max: number): InlinePiece[] {
  const size = (piece: InlinePiece) => (piece.kind === 'text' ? piece.text.length : piece.tex.length + 2)
  const out: InlinePiece[] = []
  let used = 0
  for (const piece of pieces) {
    const length = size(piece)
    if (used + length <= max) {
      out.push(piece)
      used += length
      continue
    }
    const room = max - used
    if (piece.kind === 'text' && room > 1) {
      out.push({ kind: 'text', text: `${piece.text.slice(0, room - 1).trimEnd()}…` })
    } else {
      const last = out[out.length - 1]
      if (last?.kind === 'text' && !last.text.endsWith('…'))
        out[out.length - 1] = { kind: 'text', text: `${last.text.trimEnd()}…` }
      else if (!out.length) out.push({ kind: 'text', text: '…' })
    }
    return out
  }
  return out
}

/**
 * The markdown a line keeps once the marks that only mean something in a
 * paragraph are gone: emphasis, headings, quotes, list bullets, links. Formula
 * delimiters survive: `inlinePieces` reads them.
 */
export function stripInlineMarkdown(source: string, max = INLINE_MAX): string {
  return source
    .replace(/\r\n?/g, '\n')
    .split('\n')[0]
    .replace(/^[ \t]*>+[ \t]?/, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/, '')
    .replace(/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/, '')
    .replace(/^[ \t]*\[[ xX]\][ \t]+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/(^|[\s([{'"“‘])_([^_\n]+)_($|[\s)\]}>.,;:!?'"”’])/g, '$1$2$3')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** One piece of a reader's own message: words as typed, or a formula to draw. */
export type MessagePiece =
  | { kind: 'text'; text: string }
  /** `display` is a block formula: centred on its own line, not in the sentence. */
  | { kind: 'math'; tex: string; display: boolean }

/**
 * Splits a reader's message into what they typed and the formulas in it.
 *
 * A message is not markdown: `*` and `_` are the reader's own characters, and a
 * single newline is a line break they meant. Only formulas are lifted out —
 * `$…$` inside a sentence, `$$…$$` or `\[…\]` on lines of their own — and
 * every other character stays exactly as typed.
 *
 * The same guards as `inlinePieces` apply, so a pair of prices is not read as
 * math, and a line that opens a formula and never closes it stays as typed.
 */
export function messagePieces(source: string): MessagePiece[] {
  const out: MessagePiece[] = []
  let text = ''
  const flush = () => {
    if (text) out.push({ kind: 'text', text })
    text = ''
  }
  // A block formula already stands on a line of its own, so the newline that
  // carried its `$$` marker is not also a line break: without this, every
  // block formula would sit inside a blank line.
  let skipBreak = false
  for (let at = 0; at < source.length; at += 1) {
    if (source[at] === '\\') {
      const rest = source.slice(at)
      const escaped = ESCAPED_DISPLAY.exec(rest) ?? ESCAPED_INLINE.exec(rest)
      if (escaped) {
        // `\[…\]` alone on its lines is a block, exactly as `$$…$$` is.
        const lineStart = source.lastIndexOf('\n', at - 1) + 1
        const after = at + escaped[0].length
        const display =
          escaped[0].startsWith('\\[') &&
          !source.slice(lineStart, at).trim() &&
          !source.slice(after, source.indexOf('\n', after) < 0 ? source.length : source.indexOf('\n', after)).trim()
        if (display && text.endsWith('\n')) text = text.slice(0, -1)
        flush()
        out.push({ kind: 'math', tex: escaped[1].trim(), display })
        at += escaped[0].length - 1
        skipBreak = display
        continue
      }
      text += source[at]
      at += 1
      if (at < source.length) text += source[at]
      continue
    }
    if (source[at] !== '$') {
      if (skipBreak && source[at] === '\n') {
        skipBreak = false
        continue
      }
      skipBreak = false
      text += source[at]
      continue
    }
    // A block formula stands on lines of its own: nothing but spaces before the
    // opening `$$`, and nothing but spaces after the closing one. An inline
    // `$$x$$` inside a sentence stays inline, because its line has words.
    const lineStart = source.lastIndexOf('\n', at - 1) + 1
    const alone = !source.slice(lineStart, at).trim()
    if (alone) {
      const block = /^\$\$([\s\S]+?)\$\$(?=[ \t]*(?:\n|$))/.exec(source.slice(at))
      if (block) {
        if (text.endsWith('\n')) text = text.slice(0, -1)
        flush()
        out.push({ kind: 'math', tex: block[1].trim(), display: true })
        at += block[0].length - 1
        skipBreak = true
        continue
      }
    }
    const rest = source.slice(at)
    const doubled = /^\$\$([\s\S]+?)\$\$/.exec(rest)
    if (doubled) {
      flush()
      out.push({ kind: 'math', tex: doubled[1].trim(), display: false })
      at += doubled[0].length - 1
      continue
    }
    const close = closingDollar(source, at + 1)
    if (close > at + 1) {
      const tex = source.slice(at + 1, close)
      if (looksLikeMath(tex) && !tex.includes('\n')) {
        flush()
        out.push({ kind: 'math', tex: tex.trim(), display: false })
        at = close
        continue
      }
    }
    text += source[at]
  }
  flush()
  return out
}

/** The line as plain text: what a hover name, an aria-label or a search reads. *//** The line as plain text: what a hover name, an aria-label or a search reads. */
export function inlinePlain(source: string, max = INLINE_MAX): string {
  const line = stripInlineMarkdown(source, max)
  return inlinePieces(line, max)
    .map((piece) => (piece.kind === 'text' ? piece.text : piece.tex))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}
