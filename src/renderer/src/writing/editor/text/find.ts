/**
 * Find and replace over the manuscript, without a DOM.
 *
 * The search runs over the *words*, not over the document tree: one text block
 * is turned into one string with a position for every character, so a query can
 * span a mark boundary (`关键词` half in `strong`, half not) and still map back
 * to the exact document range that has to be highlighted or replaced.
 *
 * What is deliberately not searched:
 *
 * - inline objects that are not text — a formula's LaTeX, a citation, a
 *   cross-reference. They take one placeholder character each so the positions
 *   stay aligned, and no match can run through them.
 * - across a block boundary. A query never joins two paragraphs, which is the
 *   rule Word and Pages follow; the paragraph under the match is the unit the
 *   decoration can paint.
 *
 * A footnote's body is a text block of its own, so its words are searchable
 * where they sit; the marker in the sentence is an object, like a formula.
 *
 * The unit test is `tests/writingTextFind.test.mjs`.
 */
import { newId } from '../../../../../shared/writing/schema/schema.ts'
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'

import { suggestionMark, type SuggestionOptions } from '../commands.ts'
import { isolatedStep } from '../history.ts'

/** A search hit, as a document range. */
export interface FindMatch {
  from: number
  to: number
}

/**
 * The one character that stands in for an inline object.
 *
 * A character no manuscript types, so a query made of words cannot accidentally
 * match across it; it keeps `text.length` and the positions array the same
 * length.
 */
const OBJECT = '\uFFFC'

/** Escapes the query so `.` or `(` is a character, not a pattern. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Every match of `query` in `doc`, in document order, case-insensitively. */
export function findMatches(doc: PMNode, query: string): FindMatch[] {
  if (!query) return []
  // `i` keeps the match's indices on the original string: lowercasing the text
  // first is shorter, but a lowercase can change a string's length.
  const pattern = new RegExp(literal(query), 'giu')
  const matches: FindMatch[] = []

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true

    let text = ''
    const positions: number[] = []
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        text += child.text
        for (let index = 0; index < child.text.length; index += 1) {
          positions.push(pos + 1 + offset + index)
        }
        return
      }
      // The whole inline object is one placeholder, whatever its content: a
      // footnote's body is visited by the descent below as its own text block.
      text += OBJECT
      positions.push(-1)
    })

    pattern.lastIndex = 0
    let hit = pattern.exec(text)
    while (hit) {
      const end = hit.index + hit[0].length
      const from = positions[hit.index]
      const to = positions[end - 1]
      // Non-overlapping, like every search box: the next attempt starts where
      // this match ended, not inside it.
      if (from >= 0 && to >= 0) matches.push({ from, to: to + 1 })
      if (end <= hit.index) break
      pattern.lastIndex = end
      hit = pattern.exec(text)
    }
    // Descend, so a footnote's paragraphs are searched where they are written.
    return true
  })

  return matches
}

/**
 * The first match at or after `anchor`, wrapping to the first.
 *
 * The caret (or the start of the selection the find bar opened on) is the place
 * the reader is reading; the search continues from there instead of from the
 * top of the page, which is what makes ⌘F on a word near the end of a paper feel
 * like it found that word.
 */
export function indexAtOrAfter(matches: readonly FindMatch[], anchor: number): number {
  if (!matches.length) return -1
  const found = matches.findIndex((match) => match.to > anchor)
  return found < 0 ? 0 : found
}

/** `index` stepped by `delta` and wrapped into `[0, length)`. */
export function stepIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return -1
  const start = index < 0 ? (delta >= 0 ? -1 : 0) : index
  return (((start + delta) % length) + length) % length
}

/**
 * One transaction that replaces every match, back to front.
 *
 * Back to front so the ranges stay valid while the text around them changes,
 * and one transaction so the whole replacement is one undo step — "全部替换"
 * must come back in a single ⌘Z, not one per occurrence.
 *
 * With `suggestion` set the replacement is a reviewer's mark instead of an edit:
 * the new words go in before the old, both halves share one id, and the old
 * sentence stays readable until the reader decides (the same shape
 * `suggestReplacement` in `../commands.ts` writes). One id per occurrence, so
 * each match is still its own accept/reject decision.
 */
export function replaceMatches(
  state: EditorState,
  matches: readonly FindMatch[],
  text: string,
  suggestion: SuggestionOptions | null
): Transaction | null {
  if (!matches.length) return null
  const ordered = [...matches].sort((a, b) => b.from - a.from)
  let tr = state.tr

  for (const match of ordered) {
    if (match.from < 0 || match.to < match.from || match.to > state.doc.content.size) continue
    if (!suggestion) {
      if (!text) {
        tr = tr.delete(match.from, match.to)
        continue
      }
      // The replacement keeps the marks of the first word it stands for: a
      // bold phrase stays bold when its words are replaced.
      const marks = state.doc.nodeAt(match.from)?.marks ?? []
      tr = tr.replaceWith(match.from, match.to, state.schema.text(text, marks))
      continue
    }

    const id = newId('sg')
    // Text can never be both inserted and deleted by the same suggestion.
    tr = tr.removeMark(match.from, match.to, state.schema.marks.suggestion_insert)
    if (!text) {
      tr = tr.addMark(match.from, match.to, suggestionMark(state.schema, 'delete', suggestion, id))
      continue
    }
    tr = tr.insertText(text, match.from)
    tr = tr.addMark(match.from, match.from + text.length, suggestionMark(state.schema, 'insert', suggestion, id))
    tr = tr.addMark(
      match.from + text.length,
      match.to + text.length,
      suggestionMark(state.schema, 'delete', suggestion, id)
    )
  }

  if (!tr.docChanged) return null
  // The recording plugin must not tag the inserted halves again with fresh ids:
  // this transaction already decided which suggestion each one belongs to.
  tr = tr.setMeta('suggestionSynthetic', true)
  return isolatedStep(tr)
}
