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

import type { Session, Thread } from '../../shared/types'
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

/** `session.threads` → document hash → the marks for that pair. */
const markerCache = new WeakMap<object, Map<string, DocMark[]>>()

/**
 * Every aside on this document, resolved against the text as it is now.
 *
 * Both the marks in the text and the list in the margin read this one answer,
 * so they cannot disagree about where an aside sits or whether it moved. The
 * work is kept per `session.threads` and per hash: the same document resolved
 * twice hands back the same array, and a re-read only resolves the new text.
 */
export function docMarkers(session: Session, doc: { text: string; hash: string }): DocMark[] {
  let byHash = markerCache.get(session.threads)
  if (!byHash) {
    byHash = new Map()
    markerCache.set(session.threads, byHash)
  }
  const cached = byHash.get(doc.hash)
  if (cached) return cached

  const marks: DocMark[] = []
  for (const thread of asidesForDoc(session)) {
    // A branch inside an aside points into an answer, which sits beside the
    // passage, so it shares the nearest doc anchor above it.
    const locator = docAnchorOf(session, thread.id)
    if (!locator) continue
    const resolved = resolveAnchor(locator, doc)
    marks.push(resolved.range ? { thread, state: resolved.state, range: resolved.range } : { thread, state: resolved.state })
  }
  byHash.set(doc.hash, marks)
  return marks
}
