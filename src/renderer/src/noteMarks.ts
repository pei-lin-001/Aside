/**
 * The reader's own marks: a highlighter wash and a text ink.
 *
 * A mark is stored as portable HTML — `<mark data-c="yellow">…</mark>` and
 * `<span data-c="red">…</span>` — so a note exported to another editor keeps
 * its colours. The colour is a preset name, never a value: the two theme
 * blocks in styles.css decide what each name paints. `==text==` (the form
 * models write) means the yellow highlighter.
 *
 * Everything here is pure and offsets are UTF-16 code units into the note's
 * source, so the live preview, the editor and the tests share one reading.
 */

/** Where a mark sits in the note's source. */
export interface NoteRange {
  from: number
  to: number
}

export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const
export const INK_COLORS = ['red', 'orange', 'green', 'blue', 'purple', 'gray'] as const

export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number]
export type InkColor = (typeof INK_COLORS)[number]
export type MarkKind = 'highlight' | 'ink'
export type MarkColor = HighlightColor | InkColor

/** The two default colours, and the two a hand-edited tag may name. */
export const DEFAULT_HIGHLIGHT: HighlightColor = 'yellow'
export const DEFAULT_INK: InkColor = 'red'

export const isHighlightColor = (value: unknown): value is HighlightColor =>
  HIGHLIGHT_COLORS.includes(value as HighlightColor)

export const isInkColor = (value: unknown): value is InkColor =>
  INK_COLORS.includes(value as InkColor)

/** The class the editor paints a mark with; styles.css owns the colours. */
export const markClass = (kind: MarkKind, color: MarkColor): string =>
  kind === 'highlight' ? `cm-note-hl-${color}` : `cm-note-fg-${color}`

/**
 * One applied mark: the readable text inside (`from`–`to`) and the characters
 * that wrap it. `open`/`close` are what the live preview hides while the
 * caret is away: a tag, or the two `==` of the short form.
 */
export interface NoteMark extends NoteRange {
  kind: MarkKind
  color: MarkColor
  /** True for `==text==`; the live preview treats its delimiters as marks. */
  short: boolean
  open: NoteRange
  close: NoteRange
}

const clamp = (value: number, limit: number): number =>
  Math.min(Math.max(Math.trunc(value), 0), limit)

interface TagToken {
  from: number
  to: number
  closing: boolean
  tag: string
  color: string | null
}

const TAG = /<(\/?)(mark|span)\b([^>]*)>/g
const DATA_C = /\bdata-c="([a-z]+)"/i

/**
 * Every `<mark data-c>` / `<span data-c>` pair, matched by nesting so a mark
 * inside a mark closes the right one. A tag without a known `data-c` is not a
 * mark (the reader may have written plain HTML).
 */
function htmlMarks(text: string): NoteMark[] {
  const found: NoteMark[] = []
  const open: (TagToken & { color: string; kind: MarkKind; innerFrom: number })[] = []
  for (const match of text.matchAll(TAG)) {
    const from = match.index ?? 0
    const to = from + match[0].length
    const tag = match[2]
    const closing = match[1] === '/'
    const color = DATA_C.exec(match[3] ?? '')?.[1] ?? null
    if (closing) {
      // Close the nearest open tag of the same name, not any outer one.
      for (let index = open.length - 1; index >= 0; index--) {
        if (open[index].tag !== tag) continue
        const start = open[index]
        open.length = index
        if (start.color && start.innerFrom < from) {
          found.push({
            from: start.innerFrom,
            to: from,
            kind: start.kind,
            color: start.color as MarkColor,
            short: false,
            open: { from: start.from, to: start.to },
            close: { from, to }
          })
        }
        break
      }
      continue
    }
    if (!color) continue
    const kind: MarkKind = tag === 'mark' ? 'highlight' : 'ink'
    const known = kind === 'highlight' ? isHighlightColor(color) : isInkColor(color)
    if (!known) continue
    if (open.some((entry) => entry.tag === tag)) continue
    open.push({ from, to, closing, tag, color, kind, innerFrom: to })
  }
  return found.sort((a, b) => a.from - b.from || a.to - b.to)
}

/**
 * The short highlight form: `==text==` on one line. Only pairs that actually
 * enclose a word count; an `==` in a code span or inside an HTML mark is left
 * to whoever wrote it (the live preview excludes code itself).
 */
function shortMarks(text: string, excluded: readonly NoteRange[]): NoteMark[] {
  const found: NoteMark[] = []
  let at = 0
  while (at < text.length) {
    const openAt = text.indexOf('==', at)
    if (openAt < 0) break
    const lineEnd = text.indexOf('\n', openAt)
    const limit = lineEnd < 0 ? text.length : lineEnd
    const closeAt = text.indexOf('==', openAt + 2)
    if (closeAt < 0 || closeAt >= limit) {
      at = openAt + 2
      continue
    }
    const innerFrom = openAt + 2
    const overlapsHtml = excluded.some((range) => openAt < range.to && range.from < closeAt + 2)
    if (innerFrom < closeAt && !overlapsHtml) {
      found.push({
        from: innerFrom,
        to: closeAt,
        kind: 'highlight',
        color: DEFAULT_HIGHLIGHT,
        short: true,
        open: { from: openAt, to: innerFrom },
        close: { from: closeAt, to: closeAt + 2 }
      })
      at = closeAt + 2
    } else at = openAt + 2
  }
  return found
}

/**
 * Every mark in a note, in document order. `excluded` keeps the short form out
 * of code spans and fences, where `==` is an operator rather than a marker.
 */
export function findMarks(text: string, excluded: readonly NoteRange[] = []): NoteMark[] {
  const html = htmlMarks(text)
  const inside = (at: number) =>
    excluded.some((range) => at >= range.from && at < range.to) ||
    html.some((mark) => at >= mark.open.from && at < mark.close.to)
  // Match the short form first, then drop pairs whose opening sits in code.
  const short = shortMarks(text, [...excluded, ...html.map((mark) => ({ from: mark.open.from, to: mark.close.to }))])
  const kept = short.filter((mark) => !inside(mark.open.from))
  return [...html, ...kept].sort((a, b) => a.from - b.from || a.to - b.to)
}

/** The tag that opens a mark in the stored form. */
export function openTag(kind: MarkKind, color: MarkColor): string {
  return kind === 'highlight' ? `<mark data-c="${color}">` : `<span data-c="${color}">`
}

export const closeTag = (kind: MarkKind): string => (kind === 'highlight' ? '</mark>' : '</span>')

export interface MarkEdit {
  text: string
  /** The selection after the edit, in the new text. */
  from: number
  to: number
}

interface Wrap {
  from: number
  to: number
  open: string
  close: string
}

/**
 * Applies or lifts a mark on a selection.
 *
 * Pressing the same mark twice takes it away — that is the one toggle the
 * format bar offers. A selection inside a mark of another colour recolours
 * that mark instead of nesting a second one, and a selection spanning a blank
 * line is wrapped paragraph by paragraph: standalone HTML tags cannot cross a
 * paragraph break.
 */
export function applyMark(
  text: string,
  selection: NoteRange,
  kind: MarkKind,
  color: MarkColor
): MarkEdit {
  const from = clamp(selection.from, text.length)
  const to = clamp(selection.to, text.length)
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  if (end <= start) return { text, from: start, to: end }

  const marks = findMarks(text)
  // A selection that touches a mark at all acts on it: the words it overlaps,
  // tags included, are what the reader pointed at. Splitting one mark into a
  // recoloured part and a kept part would nest two tags around the same words,
  // which an inline HTML tag cannot express, so the whole mark takes the colour
  // — or loses it. The innermost mark wins, and a selection spanning several
  // marks of the same colour lifts all of them.
  const hits = marks.filter((mark) => start < mark.close.to && mark.open.from < end)
  const hit = hits.sort((a, b) => a.to - a.from - (b.to - b.from))[0] ?? null
  if (hits.length > 1 && hits.every((mark) => mark.kind === kind && mark.color === color)) {
    let next = text
    for (let index = hits.length - 1; index >= 0; index--) {
      const mark = hits[index]
      next = `${next.slice(0, mark.open.from)}${next.slice(mark.open.to, mark.close.from)}${next.slice(mark.close.to)}`
    }
    return { text: next, from: start, to: end }
  }

  if (hit) {
    const inner = text.slice(hit.from, hit.to)
    const before = text.slice(0, hit.open.from)
    const after = text.slice(hit.close.to)
    if (hit.kind === kind && hit.color === color) {
      // Lift it: drop both delimiters, keep the reader's place inside.
      const lead = hit.from - hit.open.from
      const low = Math.max(start, hit.from)
      const high = Math.min(end, hit.to)
      return {
        text: `${before}${inner}${after}`,
        from: low - lead,
        to: Math.max(low - lead, high - lead)
      }
    }
    // Recolour in place: the two delimiters change, the words do not.
    const open = openTag(kind, color)
    const close = closeTag(kind)
    const markFrom = hit.open.from
    const markTo = markFrom + open.length + inner.length + close.length
    if (start <= hit.open.from && hit.close.to <= end)
      return { text: `${before}${open}${inner}${close}${after}`, from: markFrom, to: markTo }
    const low = Math.min(Math.max(start, hit.from) - hit.from, inner.length)
    const high = Math.min(Math.max(end, hit.from) - hit.from, inner.length)
    return {
      text: `${before}${open}${inner}${close}${after}`,
      from: markFrom + open.length + low,
      to: markFrom + open.length + Math.max(low, high)
    }
  }

  // A blank line ends a paragraph, and an inline tag cannot span one.
  const wraps: Wrap[] = []
  const chunks: NoteRange[] = []
  let chunkFrom = start
  for (let at = start; at < end; at++) {
    if (text[at] !== '\n') continue
    let next = at + 1
    while (next < end && (text[next] === ' ' || text[next] === '\t')) next++
    if (next < end && text[next] === '\n') {
      chunks.push({ from: chunkFrom, to: at })
      chunkFrom = next
    }
  }
  chunks.push({ from: chunkFrom, to: end })

  const open = openTag(kind, color)
  const close = closeTag(kind)
  for (const chunk of chunks) {
    // Keep the whitespace outside the tag so a highlighted line does not grow.
    let low = chunk.from
    let high = chunk.to
    while (low < high && /\s/.test(text[low])) low++
    while (high > low && /\s/.test(text[high - 1])) high--
    if (high > low) {
      wraps.push({ from: low, to: high, open, close })
      chunk.from = low
      chunk.to = high
    }
  }
  if (!wraps.length) return { text, from: start, to: end }

  let next = text
  for (let index = wraps.length - 1; index >= 0; index--) {
    const wrap = wraps[index]
    next = `${next.slice(0, wrap.from)}${wrap.open}${next.slice(wrap.from, wrap.to)}${wrap.close}${next.slice(wrap.to)}`
  }
  const first = wraps[0]
  const last = wraps[wraps.length - 1]
  const shiftLast = wraps
    .slice(1)
    .reduce((total, wrap) => total + wrap.open.length + wrap.close.length, 0)
  return {
    text: next,
    from: first.from + open.length,
    to: last.to + open.length + shiftLast
  }
}

/** The colour already applied to a selection, if any: what the bar shows as on. */
export function markAt(text: string, selection: NoteRange): NoteMark | null {
  const start = Math.min(selection.from, selection.to)
  return (
    findMarks(text)
      .filter((mark) => mark.from <= start && start < mark.to)
      .sort((a, b) => a.to - a.from - (b.to - b.from))[0] ?? null
  )
}
