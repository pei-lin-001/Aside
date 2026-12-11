/**
 * The word count, without a DOM.
 *
 * The rules themselves — CJK by character, Latin and digits by word, formulas
 * counted once and pictures not at all — live in
 * `src/shared/writing/wordCount.ts`, because the list column and the history
 * panel show the same number from JSON and must agree with this one. This file
 * adds the two things only the editor needs: a count of a selection, and the
 * label the status line shows.
 *
 * The functions are pure so `tests/writingTextFind.test.mjs` can pin the rules
 * without an editor, and cheap enough to re-run on a 50-page manuscript 300 ms
 * after the hand stops (see `wordCount.ts`).
 */
import type { Node as PMNode } from 'prosemirror-model'

import { countDocumentWords, countTextWords } from '../../../../../shared/writing/wordCount.ts'

/** How many words a piece of text holds. */
export { countTextWords as countText }

/** The node types that are a word rather than words: an inline or display formula. */
const FORMULA = new Set(['math_inline', 'math_display'])

/**
 * How many words the range `[from, to)` of `doc` holds.
 *
 * Text nodes are cut at the range's own edges, so a selection that stops in the
 * middle of a sentence counts only the half it covers. A formula inside the
 * range counts once; one that merely touches the edge does not.
 *
 * The whole document is the one range that goes through `countDocumentWords`:
 * that walk joins text split by a mark back into one word, and a selection of
 * everything must not read differently from the total it is shown against.
 */
export function countRange(doc: PMNode, from: number, to: number): number {
  const start = Math.max(0, Math.min(from, to))
  const end = Math.min(doc.content.size, Math.max(from, to))
  if (start >= end) return 0
  if (start === 0 && end === doc.content.size) return countWords(doc)
  let words = 0
  doc.nodesBetween(start, end, (node, pos) => {
    if (node.isText) {
      const begin = Math.max(start, pos) - pos
      const stop = Math.min(end, pos + node.nodeSize) - pos
      words += countTextWords(node.text?.slice(begin, stop) ?? '')
      return false
    }
    if (FORMULA.has(node.type.name) && pos >= start && pos + node.nodeSize <= end) words += 1
    return true
  })
  return words
}

/** How many words the whole manuscript holds. */
export function countWords(doc: PMNode): number {
  return countDocumentWords(doc.toJSON())
}

/** Thousands, so a five-digit count is one glance instead of five digits. */
function format(number: number): string {
  return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/**
 * The label the status line shows: `N 字`, or `M / N 字` while a selection holds
 * words.
 *
 * A selection with nothing countable — a picture, or a node selection around one
 * — reads as the whole document. `0 / N` is a fraction the reader cannot act
 * on: the number they came for is the total, and a zero in front of it only
 * makes them check what they selected.
 *
 * `selected` is `null` for a caret; a count of `0` from a real selection means
 * the same thing here.
 */
export function countLabel(total: number, selected: number | null = null): string {
  return selected ? `${format(selected)} / ${format(total)} 字` : `${format(total)} 字`
}
