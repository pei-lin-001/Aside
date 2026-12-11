/**
 * Landing a planned rewrite in the editor as suggestions.
 *
 * `planRewrite` speaks in steps — a range and the nodes that should replace it —
 * because that is what pasting the model's reply into the selection would do.
 * The editor must never paste: every step becomes a *proposal*, one suggestion
 * id per step, so the reader's decision stays theirs.
 *
 * Two shapes reach this module:
 *
 * - **Inline steps** (the usual one): a run of words swapped inside one
 *   paragraph. These are the same shape `suggestReplacement` handles, only with
 *   nodes instead of a string, so a formula or a citation inside the new wording
 *   survives.
 * - **Block steps**: the model turned a paragraph into a list, or the selection
 *   lined up with whole blocks. The suggestion machinery only knows text marks,
 *   so the old blocks are struck through and the new ones are inserted after
 *   them, marked as an insertion. Accepting therefore leaves an empty block where
 *   a replaced one was; that is the trade for never losing text, and it only
 *   shows up when a rewrite changes a block's type.
 *
 * Steps arrive sorted back to front, so applying them in order keeps the
 * earlier positions valid.
 */
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'
import { newId } from '../../../shared/writing/schema/schema.ts'
import type { SuggestionStep } from '../../../shared/writing/rewrite/index.ts'
import { isolatedStep } from './editor/history.ts'
import { suggestionMark, type SuggestionOptions } from './editor/commands.ts'

export interface Landing {
  transaction: Transaction
  /** How many proposals were written; zero means the reply changed nothing. */
  count: number
}

/**
 * The range a reply should be planned against.
 *
 * The prompt asks for the selected passage, and usually that is what comes back.
 * A model that answers with the whole paragraph instead — it happens, and the
 * passage is often the first line of one — returns text that covers the part of
 * the block the reader did not select. Planning only the passage then splices
 * the paragraph into itself and leaves the original tail standing, so accepting
 * would double the sentence.
 *
 * The two readings are told apart by how much of the block was selected and by
 * what the reply resembles. A selection covering most of the block means the
 * block; a sentence picked out of a paragraph keeps its passage-only meaning,
 * because expanding it would strike text the reader never selected. Within that
 * first rule, the reply must still look like the block rather than like the
 * passage alone — the failure that produced "…现有方法。现有方法。" was a
 * 95%-selection whose whole-paragraph answer was planned against the selection,
 * splicing the paragraph into itself.
 */
export function planRange(
  doc: PMNode,
  range: { from: number; to: number },
  blocks: readonly PMNode[]
): { from: number; to: number } {
  // One text block against one text block. A list, a table or a second
  // paragraph means the reply is about more than a passage, and the selection's
  // own meaning (paste the answer there) is the honest one.
  if (blocks.length !== 1) return range
  const block = blocks[0]
  if (!block.isTextblock) return range
  const from = Math.min(range.from, range.to)
  const to = Math.max(range.from, range.to)
  let $from
  let $to
  try {
    $from = doc.resolve(from)
    $to = doc.resolve(to)
  } catch {
    return range
  }
  if (!$from.parent.isTextblock || !$from.sameParent($to)) return range
  const host = $from.parent
  if (host.type !== block.type) return range
  const hostFrom = $from.start()
  const hostTo = $from.end()
  // Already the whole block, or nothing to compare.
  if (from <= hostFrom && to >= hostTo) return range
  const passage = doc.textBetween(from, to, '\n')
  if (!passage.trim()) return range
  const reply = block.textContent
  const onBlock = resemblance(reply, host.textContent)
  const onPassage = resemblance(reply, passage)
  if (onBlock < 0.6) return range
  // The block's words after the selection, untouched. When the reply already
  // writes them, it rewrote past the selection: splicing it in would leave those
  // words twice, which is exactly the "…现有方法。现有方法。" the walkthrough
  // read after 全部接受 with only the last line unselected.
  const tail = host.textContent.slice(to - hostFrom).replace(/\s+/g, '')
  const flat = reply.replace(/\s+/g, '')
  if (tail.length >= 4 && flat.includes(tail)) return { from: hostFrom, to: hostTo }
  // Once the selection *is* most of the block the two readings are
  // indistinguishable by likeness: a whole-paragraph answer written over 95% of
  // a paragraph resembles both about equally. Expanding is the safe reading
  // there, because splicing such an answer into the selection is what produced
  // "…现有方法。现有方法。" — every word the reply repeated came twice.
  const share = passage.trim().length / Math.max(1, host.textContent.trim().length)
  if (share >= 0.9) return { from: hostFrom, to: hostTo }
  // Otherwise the reply has to look clearly more like the block than like the
  // passage: an answer that only rewrote the selected sentence matches the
  // passage better, because the block carries words the reply never mentions.
  if (onBlock < onPassage + 0.15) return range
  return { from: hostFrom, to: hostTo }
}

/** Dice coefficient over character pairs, whitespace ignored. */
function resemblance(a: string, b: string): number {
  const left = pairs(a)
  const right = pairs(b)
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const pair of left) if (right.has(pair)) shared += 1
  return (2 * shared) / (left.size + right.size)
}

function pairs(text: string): Set<string> {
  const clean = text.replace(/\s+/g, '')
  const out = new Set<string>()
  for (let index = 0; index + 1 < clean.length; index += 1) out.add(clean.slice(index, index + 2))
  return out
}

/**
 * Turns the steps into one transaction of suggestions.
 *
 * A transaction is always returned, but when nothing landed it carries no steps
 * and the caller must not dispatch it: an empty step would seal the history for
 * a change that did not happen.
 */
export function landSteps(state: EditorState, steps: readonly SuggestionStep[], options: SuggestionOptions): Landing {
  let tr = state.tr
  let count = 0
  // Back to front, whatever order the caller handed them in: an insertion at a
  // later position would otherwise shift the positions of the earlier steps.
  const ordered = [...steps].sort((a, b) => b.from - a.from || b.to - a.to)
  for (const step of ordered) {
    const from = clamp(step.from, 1, tr.doc.content.size)
    const to = clamp(step.to, from, tr.doc.content.size)
    const id = newId('sg')
    const insert = step.insert
    const inText = insertsText(insert)

    if (!inText) {
      // A structural change: strike the old blocks and put the new ones right
      // after them, so rejecting restores the page exactly.
      tr = tr.removeMark(from, to, state.schema.marks.suggestion_insert)
      if (to > from) tr = tr.addMark(from, to, suggestionMark(state.schema, 'delete', options, id))
      if (insert.length) {
        const at = blockBoundary(tr.doc, to) ? to : endOfHost(tr.doc, to)
        if (at === null) continue
        const size = insert.reduce((sum, node) => sum + node.nodeSize, 0)
        tr = tr.insert(at, insert)
        tr = tr.addMark(at, at + size, suggestionMark(state.schema, 'insert', options, id))
        count += 1
      } else if (to > from) {
        count += 1
      }
      continue
    }

    // Inline: the new words go in front of the old ones, both marked with one
    // id, which is how `suggestReplacement` reads on screen too.
    tr = tr.removeMark(from, to, state.schema.marks.suggestion_insert)
    if (insert.length) {
      const size = insert.reduce((sum, node) => sum + node.nodeSize, 0)
      tr = tr.insert(from, insert)
      tr = tr.addMark(from, from + size, suggestionMark(state.schema, 'insert', options, id))
      if (to > from) tr = tr.addMark(from + size, to + size, suggestionMark(state.schema, 'delete', options, id))
    } else if (to > from) {
      tr = tr.addMark(from, to, suggestionMark(state.schema, 'delete', options, id))
    } else {
      continue
    }
    count += 1
  }
  return { transaction: isolatedStep(tr), count }
}

/** Whether a step's insert is inline content (or nothing at all). */
function insertsText(insert: readonly PMNode[]): boolean {
  return insert.every((node) => node.isInline)
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}

/** True when a position sits between two top-level blocks. */
function blockBoundary(doc: PMNode, position: number): boolean {
  let seen = 0
  let boundary = false
  doc.forEach((block) => {
    if (seen === position || seen + block.nodeSize === position) boundary = true
    seen += block.nodeSize
  })
  return boundary
}

/** The end of the top-level block holding `position`, for a block insert. */
function endOfHost(doc: PMNode, position: number): number | null {
  let found: number | null = null
  doc.forEach((block, offset) => {
    if (found !== null) return
    const start = offset
    const end = offset + block.nodeSize
    if (position > start && position <= end) found = end
  })
  return found
}
