/**
 * Where things are in a document's own text.
 *
 * The reader selects characters in rendered markdown; an aside stores offsets
 * in the file. Everything that turns one into the other, or marks a passage
 * back into the rendered view, is a pure function here so it can be tested
 * without a browser and shared by the view, the margin and the markdown pass.
 *
 * Offsets are UTF-16 code units into the decoded, LF-normalised text — the same
 * convention `anchor.ts` uses.
 */

import type { DocRef, Session, Thread } from '../../shared/types'
import { docKey } from '../../shared/docRef.ts'
import { resolveAnchor, type AnchorState } from './anchor.ts'
import { asidesForDoc, docAnchorOf } from './session.ts'

/** A range of the document's own text; `end` is exclusive. */
export interface SourceRange {
  start: number
  end: number
}

/**
 * A passage some asides point at, after overlapping ranges were merged. A click
 * focuses `newest`; `threadIds` is what the mark carries, oldest first.
 */
export interface AsideRange extends SourceRange {
  /** Every aside covering this range, oldest first — a click focuses the last. */
  threadIds: string[]
  newest: string
}

/** One aside, and where its passage sits in the current text. */
export interface DocMark {
  thread: Thread
  state: AnchorState
  /** Absent for a whole-document aside and for one whose passage is gone. */
  range?: SourceRange
}

/** A run of a rendered text node, with the aside range that covers it, if any. */
export interface TextPiece extends SourceRange {
  text: string
  range?: AsideRange
}

/** A line of a whole-file code view: its text and its offsets in the file. */
export interface SourceLine extends SourceRange {
  text: string
}

/**
 * One rendered run of text and the file range it stands for.
 *
 * For an exact span the range covers exactly `value`; a construct rendered
 * from syntax the reader does not see (inline code, a formula, a fence) carries
 * its whole construct instead, so its value is shorter than its range.
 */
export interface SourceSpan {
  value: string
  start: number
  end: number
}

/** One end of a selection: which span it is in, and how far into its text. */
export interface Boundary {
  index: number
  offset: number
}

/** A span whose range is its own text, so an offset inside it is a file offset. */
const exact = (span: SourceSpan): boolean => span.end - span.start === span.value.length

/** Where one end of a selection lands in the file; undefined when it is nowhere. */
function edgeOffset(
  spans: readonly SourceSpan[],
  boundary: Boundary,
  edge: 'start' | 'end'
): number | undefined {
  const index = Math.floor(boundary.index)
  const span = Number.isFinite(index) ? spans[index] : undefined
  if (!span) return undefined
  // A construct the reader pointed at is quoted whole: its syntax is what makes
  // the passage findable again (`resolveAnchor` searches the file's own text).
  if (!exact(span)) return edge === 'start' ? span.start : span.end
  const offset = Number.isFinite(boundary.offset) ? Math.floor(boundary.offset) : 0
  return span.start + Math.max(0, Math.min(offset, span.value.length))
}

/**
 * A selection in rendered text, as offsets in the file.
 *
 * Both ends move through their own span: inside an exact span the character
 * offset is kept, inside a snapshot one it snaps to the whole construct. The
 * two ends are ordered here, so a backwards drag resolves like a forwards one;
 * an empty selection has no range at all, exactly as `buildTextLocator` treats
 * one.
 */
export function resolveSelection(
  spans: readonly SourceSpan[],
  from: Boundary,
  to: Boundary
): SourceRange | null {
  const start = edgeOffset(spans, from, 'start')
  const end = edgeOffset(spans, to, 'end')
  if (start === undefined || end === undefined) return null
  const low = Math.max(0, Math.min(start, end))
  const high = Math.max(start, end)
  return high > low ? { start: low, end: high } : null
}

/**
 * The 1-based lines a range covers, for the margin's `L42` / `L42–45`.
 *
 * The last selected code unit decides the last line, the same rule
 * `buildTextLocator` uses: a selection that ends just past a newline covers no
 * character of the next line.
 */
export function linesOf(text: string, range: SourceRange): { start: number; end: number } {
  const line = (offset: number): number => {
    let at = 1
    const stop = Math.max(0, Math.min(offset, text.length))
    for (let index = 0; index < stop; index++) if (text.charCodeAt(index) === 10) at += 1
    return at
  }
  const start = line(range.start)
  const end = Math.max(start, line(Math.max(range.start, range.end - 1)))
  return { start, end }
}

/**
 * Splits a file into lines, keeping each line's offsets.
 *
 * `split('\n')` would lose them, and they are the whole point: a line span in
 * `SourceCode` carries its own range, so a selection inside it resolves exactly.
 * The empty line after a trailing newline is kept: an editor shows it, and it
 * keeps the line count aligned with what shiki tokenises.
 */
export function sourceLines(text: string): SourceLine[] {
  if (text === '') return []
  const lines: SourceLine[] = []
  let start = 0
  for (;;) {
    const at = text.indexOf('\n', start)
    if (at < 0) {
      lines.push({ text: text.slice(start), start, end: text.length })
      return lines
    }
    lines.push({ text: text.slice(start, at), start, end: at })
    start = at + 1
  }
}

/**
 * Merges the ranges of several asides so one passage carries one mark.
 *
 * Only overlapping ranges merge; two passages that merely touch stay apart, so
 * each still focuses its own aside. An aside whose passage is gone or is the
 * whole document has no range and contributes nothing.
 */
export function mergeRanges(marks: readonly DocMark[]): AsideRange[] {
  const entries = marks
    .filter((mark): mark is DocMark & { range: SourceRange } => !!mark.range && mark.range.end > mark.range.start)
    .sort((a, b) => a.range.start - b.range.start)

  const merged: AsideRange[] = []
  let group: { start: number; end: number; entries: typeof entries } | null = null

  const flush = () => {
    if (!group) return
    const ordered = [...group.entries].sort((a, b) => a.thread.createdAt - b.thread.createdAt)
    merged.push({
      start: group.start,
      end: group.end,
      threadIds: ordered.map((entry) => entry.thread.id),
      // The newest aside is what a click on the mark opens; ties keep the later
      // thread in creation order, which is also the order this list is in.
      newest: ordered[ordered.length - 1].thread.id
    })
    group = null
  }

  for (const entry of entries) {
    if (!group) {
      group = { start: entry.range.start, end: entry.range.end, entries: [entry] }
      continue
    }
    if (entry.range.start < group.end) {
      group.end = Math.max(group.end, entry.range.end)
      group.entries.push(entry)
      continue
    }
    flush()
    group = { start: entry.range.start, end: entry.range.end, entries: [entry] }
  }
  flush()
  return merged
}

/**
 * The `data-aside` value for a marked passage.
 *
 * Every aside covering it, oldest first; the newest aside is what a click
 * opens, so it is written last and read back from the end. The same string is
 * written by both renderers, so a mark in markdown and one in a code line
 * behave identically.
 */
export function asideIds(ranges: readonly AsideRange[]): string {
  const ids: string[] = []
  for (const range of ranges) {
    for (const id of range.threadIds) if (!ids.includes(id)) ids.push(id)
  }
  const newest = ranges[ranges.length - 1]?.newest
  if (newest && ids[ids.length - 1] !== newest) {
    const at = ids.indexOf(newest)
    if (at >= 0) ids.splice(at, 1)
    ids.push(newest)
  }
  return ids.join(' ')
}

/**
 * Cuts a text node into the pieces a mark needs to draw.
 *
 * `start` is the node's offset in the document, and `ranges` are merged and
 * ordered: a node that straddles several passages becomes plain and covered
 * runs in reading order, each covered run naming the range that covers it.
 */
export function splitByRanges(text: string, start: number, ranges: readonly AsideRange[]): TextPiece[] {
  const end = start + text.length
  const pieces: TextPiece[] = []
  let at = start
  for (const range of ranges) {
    if (range.end <= start) continue
    if (range.start >= end) break
    const from = Math.max(range.start, start)
    const to = Math.min(range.end, end)
    if (to <= from) continue
    if (from > at) pieces.push({ text: text.slice(at - start, from - start), start: at, end: from })
    pieces.push({ text: text.slice(from - start, to - start), start: from, end: to, range })
    at = to
  }
  if (at < end) pieces.push({ text: text.slice(at - start), start: at, end })
  return pieces
}

/** `session.threads` → docKey → document hash → the marks for that triple. */
const markerCache = new WeakMap<object, Map<string, Map<string, DocMark[]>>>()

/**
 * Every aside on this file, resolved against the text as it is now.
 *
 * The filter is the file, not the session: a conversation may have asked about
 * several files, and each one draws only its own marks. Both the marks in the
 * text and the list in the margin read this one answer, so they cannot
 * disagree about where an aside sits or whether it moved. The work is kept per
 * `session.threads`, per file and per hash: the same file resolved twice hands
 * back the same array, and a re-read only resolves the new text.
 */
export function docMarkers(
  session: Session,
  doc: DocRef,
  text: { text: string; hash: string }
): DocMark[] {
  let byDoc = markerCache.get(session.threads)
  if (!byDoc) {
    byDoc = new Map()
    markerCache.set(session.threads, byDoc)
  }
  const key = docKey(doc)
  let byHash = byDoc.get(key)
  if (!byHash) {
    byHash = new Map()
    byDoc.set(key, byHash)
  }
  const cached = byHash.get(text.hash)
  if (cached) return cached

  const marks: DocMark[] = []
  for (const thread of asidesForDoc(session, doc)) {
    // A branch inside an aside points into an answer, which sits beside the
    // passage, so it shares the nearest doc anchor above it.
    const anchor = docAnchorOf(session, thread.id)
    if (!anchor) continue
    const resolved = resolveAnchor(anchor.locator, text)
    marks.push(resolved.range ? { thread, state: resolved.state, range: resolved.range } : { thread, state: resolved.state })
  }
  byHash.set(text.hash, marks)
  return marks
}
