/**
 * The word count, without a DOM.
 *
 * The number a Chinese manuscript shows is not "characters": 汉字 count one
 * each, while a run of Latin letters is one word and so is a run of digits
 * (`2024` is one thing, not four). That is what Word and 飞书 show for mixed
 * Chinese/English prose, and it is why this is a tokenizer rather than
 * `text.length`.
 *
 * Two document facts decide the rest:
 *
 * - A formula is one word. Its LaTeX is the formula's source, not words on the
 *   page, so counting `E=mc^2` by its characters would be wrong twice.
 * - A picture contributes nothing of its own. Its caption is a text block like
 *   any other and is counted with the rest of the prose.
 *
 * The function is pure so `tests/writingTextFind.test.mjs` can pin the rules
 * without an editor, and cheap enough to re-run on a 50-page manuscript 300 ms
 * after the hand stops (see `wordCount.ts`).
 */
import type { Node as PMNode } from 'prosemirror-model'

/**
 * One CJK character, one Latin word, or one number.
 *
 * The order matters: a Latin run swallows the digits attached to it
 * (`GPT-4`, `mc2`), so a number is only a token of its own when it does not
 * start inside a word. `\p{L}` would fold Han into the Latin alternative, so the
 * three scripts are written out instead of relying on Unicode classes.
 */
const TOKEN =
  /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]|[A-Za-z\u00C0-\u024F][A-Za-z0-9\u00C0-\u024F'’.\-]*|\d+(?:[.,]\d+)*/gu

/** How many words `text` holds. */
export function countText(text: string): number {
  let words = 0
  for (const _ of text.matchAll(TOKEN)) words += 1
  return words
}

/** The node types that are a word rather than words: an inline or display formula. */
const FORMULA = new Set(['math_inline', 'math_display'])

/**
 * How many words the range `[from, to)` of `doc` holds.
 *
 * Text nodes are cut at the range's own edges, so a selection that stops in the
 * middle of a sentence counts only the half it covers. A formula inside the
 * range counts once; one that merely touches the edge does not.
 */
export function countRange(doc: PMNode, from: number, to: number): number {
  const start = Math.max(0, Math.min(from, to))
  const end = Math.min(doc.content.size, Math.max(from, to))
  if (start >= end) return 0
  let words = 0
  doc.nodesBetween(start, end, (node, pos) => {
    if (node.isText) {
      const begin = Math.max(start, pos) - pos
      const stop = Math.min(end, pos + node.nodeSize) - pos
      words += countText(node.text?.slice(begin, stop) ?? '')
      return false
    }
    if (FORMULA.has(node.type.name) && pos >= start && pos + node.nodeSize <= end) words += 1
    return true
  })
  return words
}

/** How many words the whole manuscript holds. */
export function countWords(doc: PMNode): number {
  return countRange(doc, 0, doc.content.size)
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
