import type { DocLocator } from '../../shared/types'

/**
 * Anchors for asides in a document.
 *
 * A locator has to find itself with nothing but its own fields, so it carries
 * the passage it points at plus a little context on either side. Resolving is
 * a pure function of "locator + current text" and its result is never written
 * back: the same locator on the same text always answers the same, and one bad
 * heuristic must not become a stored one.
 *
 * Offsets are UTF-16 code units into the decoded, LF-normalised text. The text
 * is normalised by whoever measures it (the document reader), not here — this
 * module would rather count a `\r` than silently disagree with the offsets it
 * was handed.
 */

/** A passage longer than this is a section, not "this bit". */
export const SELECTION_MAX = 4000

/** Context kept on each side of a passage, to tell duplicates apart. */
export const CONTEXT_CHARS = 48

/**
 * The passage an aside stores, cut to `SELECTION_MAX`.
 *
 * `buildTextLocator` puts this exact string in `locator.text`; callers also
 * store it as `thread.quote`, so the quote shown in the margin and the text
 * searched for can never drift apart.
 */
export function clampSelection(text: string, start: number, end: number): string {
  const from = clampOffset(start, text.length)
  const to = clampOffset(end, text.length)
  if (to <= from) return ''
  return text.slice(from, Math.min(to, from + SELECTION_MAX))
}

/**
 * The locator for a selection. Line numbers are 1-based. An empty or
 * out-of-range selection becomes `whole`: a text locator with no text would
 * point at every offset at once, and would be dropped on the next load.
 */
export function buildTextLocator(input: {
  /** The whole document, already newline-normalised. */
  text: string
  start: number
  end: number
  docHash: string
}): DocLocator {
  const text = input.text
  const start = clampOffset(input.start, text.length)
  const end = clampOffset(input.end, text.length)
  if (end <= start) return { kind: 'whole' }

  const passage = clampSelection(text, start, end)
  const stop = start + passage.length
  return {
    kind: 'text',
    start,
    // `end` follows the cut rather than the original selection: the locator
    // describes the text it stores, and rule 3 compares exactly those two.
    end: stop,
    lineStart: lineAt(text, start),
    // The last selected code unit decides the last line: a selection that ends
    // just past a line's newline still covers no character of the next line.
    lineEnd: lineAt(text, stop - 1),
    text: passage,
    before: text.slice(Math.max(0, start - CONTEXT_CHARS), start),
    after: text.slice(stop, Math.min(text.length, stop + CONTEXT_CHARS)),
    docHash: input.docHash
  }
}

export type AnchorState = 'exact' | 'moved' | 'lost'

export interface ResolvedAnchor {
  state: AnchorState
  /** Where it is in the *current* text, for the mark; absent when lost. */
  range?: { start: number; end: number }
}

/**
 * Find a locator in the current text. The rules run in this order, because the
 * cheaper and more certain answer must win: an unchanged hash beats a matching
 * slice, which beats a search.
 *
 * A locator whose neighbourhood was rewritten but whose passage still occurs
 * is `moved`, not `lost`: the reader changed the sentences around it, not the
 * sentence they asked about. Only a passage that occurs nowhere is lost.
 *
 * Never throws: a locator from a newer build (`kind: 'page'`), a damaged file,
 * or a `null` all end as `lost`, and the aside stays readable without a mark.
 */
export function resolveAnchor(
  locator: DocLocator,
  doc: { text: string; hash: string }
): ResolvedAnchor {
  if (!locator || typeof locator !== 'object') return { state: 'lost' }
  // 1. Asking about the whole text has no position to check.
  if (locator.kind === 'whole') return { state: 'exact' }

  const position = positionOf(locator)
  if (!position) return { state: 'lost' }
  if (!doc || typeof doc.text !== 'string' || typeof doc.hash !== 'string') {
    return { state: 'lost' }
  }

  // 2. Same document: the offsets still mean what they meant when written.
  if (position.docHash === doc.hash) {
    return { state: 'exact', range: { start: position.start, end: position.end } }
  }

  // 3. Edited elsewhere only: the original slice is still the passage.
  if (doc.text.slice(position.start, position.end) === position.text) {
    return { state: 'exact', range: { start: position.start, end: position.end } }
  }

  // 4. The passage is somewhere; context narrows the duplicates down to the
  //    one the reader actually selected.
  const found = findAll(doc.text, position.text)
  if (found.length === 0) return { state: 'lost' }
  const narrowed = found.filter((at) => contextMatches(doc.text, at, position))

  // 5. Several plausible occurrences: the one closest to where it used to be.
  // 6. Every occurrence was rejected only because its 48 characters of context
  //    changed: the passage itself is still there, so mark the nearest copy.
  //    "Lost" is reserved for a passage that occurs nowhere at all (above).
  const pool = narrowed.length > 0 ? narrowed : found
  return movedTo(nearest(pool, position.start), position.text.length)
}

/**
 * The fields resolving reads; line numbers are for the UI, not for finding. A
 * locator with a `kind` this build does not know is not a position at all.
 */
type Position = Pick<
  Extract<DocLocator, { kind: 'text' }>,
  'start' | 'end' | 'text' | 'before' | 'after' | 'docHash'
>

function positionOf(locator: unknown): Position | undefined {
  if (!locator || typeof locator !== 'object') return undefined
  const value = locator as Partial<Position> & { kind?: unknown }
  if (value.kind !== 'text') return undefined
  const { start, end, text, before, after, docHash } = value
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) return undefined
  if (typeof end !== 'number' || !Number.isFinite(end) || end < start) return undefined
  if (typeof text !== 'string' || text === '') return undefined
  if (typeof before !== 'string' || typeof after !== 'string') return undefined
  if (typeof docHash !== 'string') return undefined
  return { start, end, text, before, after, docHash }
}

const clampOffset = (offset: number, length: number): number => {
  if (typeof offset !== 'number' || !Number.isFinite(offset)) return 0
  return Math.max(0, Math.min(Math.floor(offset), length))
}

/** 1-based line containing `offset`; only `\n` counts, the text is LF already. */
function lineAt(text: string, offset: number): number {
  let line = 1
  for (let at = 0; at < offset; at++) if (text.charCodeAt(at) === 10) line++
  return line
}

/**
 * Every occurrence, including overlapping ones: which one is right is decided
 * by context, not by scanning order.
 */
function findAll(haystack: string, needle: string): number[] {
  const found: number[] = []
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    found.push(at)
  }
  return found
}

/**
 * Context is compared with whitespace removed: a re-wrapped paragraph or a
 * changed indentation moves the text without changing the passage. The stored
 * context is also compared against a window twice its size, so whitespace
 * inserted next to the passage cannot push it out of range.
 */
function contextMatches(text: string, at: number, locator: Position): boolean {
  const before = locator.before
  if (before) {
    const from = Math.max(0, at - before.length * 2)
    if (!squash(text.slice(from, at)).endsWith(squash(before))) return false
  }
  const after = locator.after
  if (after) {
    const end = at + locator.text.length
    if (!squash(text.slice(end, end + after.length * 2)).startsWith(squash(after))) return false
  }
  return true
}

const squash = (value: string): string => value.replace(/\s+/g, '')

/** Ties keep the earlier occurrence, so the answer never depends on luck. */
function nearest(found: number[], start: number): number {
  let best = found[0]
  for (const at of found) if (Math.abs(at - start) < Math.abs(best - start)) best = at
  return best
}

const movedTo = (start: number, length: number): ResolvedAnchor => ({
  state: 'moved',
  range: { start, end: start + length }
})
