/**
 * Suggestion mode: turning ordinary edits into reviewable marks.
 *
 * This is a *plugin*, not a keymap, on purpose:
 *
 * - typing through an IME (Chinese, Japanese) never produces a `keydown` that
 *   carries the text — the composition result arrives as an `input` event, and
 *   ProseMirror applies it as a normal `insertText` transaction (with the
 *   exception of the composition itself, which `composition.ts` handles);
 * - paste and drop arrive as `replace` transactions;
 * - an autocomplete or a programmatic edit arrives directly through
 *   `dispatch`.
 *
 * Watching *transactions* catches all four. The plugin inspects the steps of
 * each transaction while recording is on and returns one extra transaction that
 * tags the inserted ranges. Because it runs in `appendTransaction`, the normal
 * editing behaviour is untouched: the browser's undo grouping, the selection and
 * the IME's own state all behave exactly as usual.
 *
 * Deletions are rewritten *before* they run, in `suggestTransaction`, which the
 * editor's `dispatchTransaction` calls: a transaction that would delete text is
 * turned into one that keeps the text and strikes it instead. That is the only
 * place deletions are handled, so the paths that never reach a keymap — ⌘X, a
 * dragged selection, a selection that crosses a paragraph boundary — are covered
 * as well. Backspace/Delete still go through `commands.extendDeletion`, which
 * only adds marks; `suggestTransaction` leaves those transactions alone.
 *
 * Programmatic edits that *replace* a range (`commands.suggestReplacement`, a
 * model run) tag both sides themselves and set `suggestionSynthetic`; they are
 * left untouched here too.
 */
import type { Attrs, Fragment, Mark, MarkType, Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { isHistoryTransaction } from 'prosemirror-history'
import { AddMarkStep, RemoveMarkStep, ReplaceStep, type Step } from 'prosemirror-transform'
import { newId } from '../../../../shared/writing/schema/schema.ts'
import type { SuggestionOptions } from './commands.ts'
import { compositionKey, isComposing } from './composition.ts'

export interface RecordingState {
  on: boolean
  suggestion: SuggestionOptions
  /**
   * The suggestion a further keystroke at `openEnd` should extend, so a typed
   * sentence is one accept/reject decision instead of one per character.
   */
  openId: string | null
  openEnd: number | null
}

export const recordingKey = new PluginKey<RecordingState>('recording')

export interface RecordingOptions {
  on: boolean
  author: string
  time: string
}

export function recordingPlugin(initial: RecordingOptions): Plugin<RecordingState> {
  return new Plugin<RecordingState>({
    key: recordingKey,
    state: {
      init: (): RecordingState => ({
        on: initial.on,
        suggestion: { author: initial.author, time: initial.time },
        openId: null,
        openEnd: null
      }),
      apply(tr, previous): RecordingState {
        const meta = tr.getMeta(recordingKey) as Partial<RecordingState> | undefined
        if (!meta) return previous
        // A click elsewhere ends the current suggestion's typing run.
        if (meta.on === false) return { ...previous, ...meta, openId: null, openEnd: null }
        return { ...previous, ...meta }
      }
    },
    appendTransaction(transactions, _oldState, newState) {
      const record = recordingKey.getState(newState)
      // An input method owns the document until its composition ends: the
      // provisional strings it shows are not edits, and tagging them would
      // leave one suggestion per keystroke. `composition.ts` turns the finished
      // composition into a single suggestion instead.
      if (isComposing(newState)) return null
      // Only react to edits. A selection-only transaction has no steps, and a
      // transaction the plugin itself produced must not be tagged again.
      //
      // Undo and redo are edits too, but they are not the reader writing: the
      // text they put back already carries the marks it had (a struck run, an
      // inserted half), and tagging it again would give the restored words a
      // fresh suggestion id on top of their own. ⌘Z after an accept would then
      // land on a document that is *not* the one the reader was looking at a
      // moment before, which is the half-settled state undo has to avoid.
      const edits = transactions.filter(
        (tr) => tr.docChanged && !tr.getMeta('suggestionSynthetic') && !isHistoryTransaction(tr)
      )
      if (!edits.length) return null

      const markType = newState.schema.marks.suggestion_insert
      const deleteType = newState.schema.marks.suggestion_delete
      const entries = recordedEdits(edits, _oldState.doc)
      if (!entries.length) return null

      // Outside 建议模式 nothing is recorded, but the same rule still holds: a
      // word typed inside a struck run is not part of that deletion, and leaving
      // the mark on it would sweep the reader's own word away on 全部接受. Only
      // that mark is taken off — nothing is tagged, so the page stays untracked
      // as it was.
      if (!record?.on) return inheritedDeletions(newState, entries, deleteType)

      // Continue the open suggestion when the new text starts exactly where the
      // last run ended (the caret is still at the end of it); otherwise start a
      // new one.
      const first = entries[0]
      const continueOpen = record.openId !== null && record.openEnd !== null && first.from === record.openEnd
      const id = continueOpen ? (record.openId as string) : newId('sg')
      const attrs = { id, author: record.suggestion.author, time: record.suggestion.time }

      const tr = newState.tr
      // Apply from the end so earlier ranges keep their positions. One entry is
      // one side of a decision: the new words, and — when the reader wrote over
      // something — the words they wrote over, struck through.
      const replaced = entries.some((entry) => entry.restore !== undefined)
      // Where the reader's own words end, which is where their next word belongs.
      // Putting a struck original back at that position inserts it *at* the
      // caret, and the transaction's own selection mapping then carries the
      // caret past the words it just struck through.
      const wroteTo = newState.selection.head
      let caret: number | null = null
      let last: { id: string; to: number } | null = null
      for (const entry of [...entries].reverse()) {
        // Words typed *inside* a struck run are not part of that deletion. They
        // are the other half of the same decision — so they join its id, and
        // lose the delete mark they inherited from their neighbours — which is
        // what makes 接受 keep them and 拒绝 take them away along with restoring
        // the struck words.
        const landed = newState.doc.nodeAt(entry.from)
        const inherited = landed?.marks.find((candidate) => candidate.type === deleteType) ?? null
        const entryAttrs = inherited
          ? {
              id: String(inherited.attrs.id),
              author: String(inherited.attrs.author ?? attrs.author),
              time: String(inherited.attrs.time ?? attrs.time)
            }
          : attrs
        if (inherited) tr.removeMark(entry.from, entry.to, deleteType)
        tr.addMark(entry.from, entry.to, markType.create(entryAttrs))
        last = { id: entryAttrs.id, to: entry.to }
        if (!entry.restore) continue
        // The original belongs to the document, not to the undo stack of a
        // keystroke nobody chose: rejecting this suggestion is the only way it
        // should ever disappear, which is what "Word keeps the struck words"
        // means. It goes where the new text ends, so the page reads
        // 「new words, then the old ones struck」.
        const at = entry.restore.at
        // Content put back earlier in this loop sits to the right of `at`, so
        // the remembered caret has not moved; content put back later sits to
        // the left of it, so the caret moves with the words.
        if (caret !== null && at < caret) caret += entry.restore.content.size
        tr.insert(at, entry.restore.content)
        tr.addMark(at, at + entry.restore.content.size, deleteType.create(entryAttrs))
        // The caret goes back in front of the struck words: the reader's next
        // word continues their own sentence instead of landing after the old
        // one and starting a second suggestion. A pasted run arrives with its
        // own head at the end of the new words, so the same rule leaves the
        // caret there rather than across the paste and the words it replaced.
        if (entry.to === wroteTo) caret = at
      }
      if (caret !== null && tr.doc.resolve(caret).parent.inlineContent) {
        tr.setSelection(TextSelection.create(tr.doc, caret))
      }
      // Tagging a typed run must not become an undo step of its own, so it is
      // kept out of the history. Putting struck words back is the opposite: it
      // is part of the edit the reader made, and staying out of the history
      // would leave those words behind after ⌘Z undid the typing.
      if (!replaced) tr.setMeta('addToHistory', false)
      // `openId` travels with the transaction, but `openEnd` must be the
      // position the caret holds *after* this transaction runs, because that is
      // where the reader's next word will land. `addMark` does not change
      // positions, so the range's own `to` is that position — except when a
      // struck original was put back in front of the caret, and the caret was
      // placed again where it belongs.
      tr.setMeta(recordingKey, {
        openId: (last ?? { id }).id,
        openEnd: caret ?? (last ?? entries[entries.length - 1]).to
      })
      // A plugin's appended transaction triggers `appendTransaction` again for
      // the *new* state; the meta above is how that second pass knows the tag
      // is already applied and stops.
      tr.setMeta('suggestionSynthetic', true)
      return tr
    }
  })
}

// ---------------------------------------------------------------------------
// The dispatch-level rewrite: a deletion becomes a strike
// ---------------------------------------------------------------------------

export interface SuggestTransactionOptions {
  author: string
  time: string
}

/**
 * Rewrites `tr` so that the text it would delete stays on the page, struck
 * through, and anything it inserts lands in front of what it replaces.
 *
 * This is the one entry point for deletions: the editor's `dispatchTransaction`
 * calls it before applying anything, which is why ⌘X, a dragged selection and a
 * selection that crosses a paragraph boundary are covered — none of them reaches
 * a keymap. A transaction that deletes nothing is returned unchanged, so typing
 * keeps going through `appendTransaction` (which maintains `openId`) and the
 * mark-only transactions of `commands.extendDeletion` are not touched twice.
 *
 * `tr.doc` is what the reader would have got without recording: the tests and
 * the review commands use it as the "what 接受 produces" reference.
 */
export function suggestTransaction(
  state: EditorState,
  tr: Transaction,
  options: SuggestTransactionOptions
): Transaction {
  if (!tr.docChanged) return tr
  const record = recordingKey.getState(state)
  if (!record?.on) return tr
  // Transactions that already decided their own marks: the model's rewrites,
  // an applied suggestion, a finished composition.
  if (tr.getMeta('suggestionSynthetic')) return tr
  // A composition owns the document until it ends (`composition.ts` diffs the
  // block and records the whole run as one suggestion).
  if (tr.getMeta(compositionKey) || isComposing(state)) return tr
  // Undo and redo are not the reader writing (see `appendTransaction`).
  if (isHistoryTransaction(tr)) return tr
  // A transaction that only adds/removes suggestion marks already knows what it
  // is doing: `extendDeletion`, `markDeleted`, `rewriteLanding.ts`.
  if (appliesSuggestionMarks(tr)) return tr
  const deleteType = state.schema.marks.suggestion_delete
  const insertType = state.schema.marks.suggestion_insert
  const joinType = state.schema.marks.suggestion_join
  if (!deleteType || !insertType) return tr
  // Nothing is rewritten unless this transaction really takes text away — with
  // one exception: words typed *inside* a struck run belong to that run's
  // suggestion, and joining it here is what keeps one decision one decision.
  // Everything else that only inserts is `appendTransaction`'s job.
  const deletions = deletingSteps(tr)
  if (!deletions.length && !insertsIntoDeletion(tr, state.schema.marks.suggestion_delete)) return tr

  const out = state.tr
  // Carry the original transaction's own bookkeeping over before anything is
  // added: its meta (`uiEvent` for a paste or a cut/drop, `addToHistory:false`,
  // `closeHistory`, other plugins' keys), whether it scrolled into view, the
  // stored marks it set, and its time. Without them a paste no longer scrolls to
  // the caret, a change meant to stay out of the history goes in, and a plugin
  // watching `uiEvent` cannot tell what the reader did.
  //
  // 改自 prosemirror-suggest-changes/src/withSuggestChanges.ts:162-175（MIT）。
  // The copy is then written over by our own `recordingKey` and
  // `suggestionSynthetic` at the end of this function.
  // `meta` is part of the transaction at runtime but typed private, so the whole
  // object is copied through a cast (the reference does the same, and its own
  // `@ts-expect-error` says as much).
  const metaOf = (target: Transaction): Record<string, unknown> =>
    (target as unknown as { meta: Record<string, unknown> }).meta
  Object.assign(metaOf(out), { ...metaOf(tr) })
  if (tr.time) out.setTime(tr.time)
  if (tr.scrolledIntoView) out.scrollIntoView()
  const base = { id: newId('sg'), author: options.author, time: options.time }
  let caret: number | null = null
  let open: string = base.id

  for (let index = 0; index < tr.steps.length; index += 1) {
    const step = tr.steps[index]
    const previous = tr.steps.slice(0, index)
    if (!(step instanceof ReplaceStep)) {
      // Structural steps (a wrapper, a split) are carried over, mapped onto the
      // document this rewrite is building.
      const rebased = rebaseStep(step, previous, out.steps)
      if (rebased) out.step(rebased)
      continue
    }
    const at = (pos: number) => rebasePos(pos, previous, out.steps)
    let from = at(step.from)
    let to = at(step.to)

    // 1. Text that is *the reader's own pending insertion* goes for real: it is
    //    not part of the document yet, so there is nothing to review.
    for (const range of ownInsertions(out.doc, from, to, insertType, options.author).reverse()) {
      out.delete(range.from, range.to)
    }
    from = at(step.from)
    to = at(step.to)

    // 2. What is left is struck, not removed. The mark joins a neighbouring
    //    deletion when it abuts one, so pressing a delete twice in a row is one
    //    decision (and the run that was already there takes the new id).
    let attrs: Attrs = base
    if (to > from) {
      const left = adjacentDeletion(out.doc, from, -1, deleteType)
      const right = adjacentDeletion(out.doc, to, 1, deleteType)
      attrs = (left ?? right)?.attrs ?? base
      // A block cannot carry an inline mark (and striking a figure's caption
      // would leave the picture behind), so whole blocks get the mark on the
      // node itself. The words of the range — the paragraphs it crosses, the
      // text around a struck figure — are still struck inline, one id for the
      // whole action.
      const blocks = coveredBlocks(out.doc, from, to)
      for (const block of blocks) out.addNodeMark(block.from, deleteType.create(attrs))
      // A deletion that crosses a paragraph boundary also deletes the
      // paragraph mark: every block it spans except the last gets a join mark,
      // so accepting the decision merges them the way Word does.
      for (const at of joinPositions(out.doc, from, to)) {
        if (out.doc.nodeAt(at)?.marks.some((mark) => mark.type === joinType)) continue
        out.addNodeMark(at, joinType.create(attrs))
      }
      let cursor = from
      for (const block of blocks) {
        if (block.from > cursor) out.addMark(cursor, block.from, deleteType.create(attrs))
        cursor = block.to
      }
      if (cursor < to) out.addMark(cursor, to, deleteType.create(attrs))
      // Two runs of different ids that now touch are one decision: the one on
      // the left keeps its id, the one on the right is re-marked with it.
      if (right && String(right.attrs.id) !== String(attrs.id) && !blocks.length) {
        out.removeMark(right.from, right.to, deleteType)
        out.addMark(right.from, right.to, deleteType.create(attrs))
      }
      open = String(attrs.id)
    }

    // 3. New text goes in front of the struck original — the order the review
    //    list reads as 「新句，然后被划掉的旧句」 — with the same id, so one
    //    accept or reject settles the whole action.
    const inline = step.slice.content.firstChild?.isInline === true
    if (step.slice.content.size > 0 && inline) {
      // Typing inside a struck run is the other half of that same decision: the
      // new words join its id instead of starting a second suggestion.
      if (to === from) {
        const touching =
          adjacentDeletion(out.doc, from, -1, deleteType) ?? adjacentDeletion(out.doc, from, 1, deleteType)
        if (touching) attrs = touching.attrs
      }
      out.replace(from, from, step.slice)
      const step2 = out.steps[out.steps.length - 1]
      const insertedTo = step2 ? step2.getMap().map(from) : from
      if (insertedTo > from) {
        out.addMark(from, insertedTo, insertType.create(attrs))
        caret = insertedTo
        open = String(attrs.id)
      }
    } else if (step.slice.content.size > 0) {
      // A block insertion (a pasted figure, the empty paragraph an Enter at a
      // block's start puts above it) is carried over as it is; the blocks it
      // puts in get the insertion mark on the node, so one accept or reject
      // settles them with the rest of the action.
      out.replace(from, from, step.slice)
      const moved = out.steps[out.steps.length - 1]
      const insertedTo = moved ? moved.getMap().map(from) : from
      for (const block of coveredBlocks(out.doc, from, insertedTo)) {
        out.addNodeMark(block.from, insertType.create(attrs))
      }
    }
  }

  if (caret !== null) {
    // The reader's next word continues their own sentence, in front of what
    // they just replaced.
    if (out.doc.resolve(caret).parent.inlineContent) {
      out.setSelection(TextSelection.create(out.doc, caret))
    }
  } else {
    // A deletion only: the caret stays where the key left it.
    const mapped = tr.selection.map(tr.docs[0], tr.mapping.invert()).map(out.doc, out.mapping)
    out.setSelection(mapped)
  }
  // Stored marks last: setting a selection clears the marks flag, so doing it
  // any earlier would lose the marks the reader's next word should carry.
  if (tr.storedMarksSet) out.setStoredMarks(tr.storedMarks)
  // The plugin must not tag this transaction again, and the next keystroke
  // belongs to the same suggestion.
  out.setMeta(recordingKey, { openId: open, openEnd: out.selection.head })
  return out.setMeta('suggestionSynthetic', true)
}

/**
 * Every step of `tr` that takes content out.
 *
 * What comes out may be inline (a character, a word) or a whole block (a
 * figure, a table block, a formula, a page break). Both are recorded — the
 * block with a node mark, the text with an inline one — since this round
 * (prosemirror-suggest-changes/src/replaceStep.ts:209-235, MIT).
 */
function deletingSteps(tr: Transaction): ReplaceStep[] {
  return tr.steps.filter((step): step is ReplaceStep => step instanceof ReplaceStep && step.to > step.from)
}

/**
 * The positions of the blocks whose boundary `from`–`to` deletes.
 *
 * Every block in the range but the last one: for two paragraphs that is the
 * first, for three it is the first two. A range inside a single block has none,
 * because no paragraph mark goes with it.
 *
 * 照 prosemirror-suggest-changes/src/replaceStep.ts:122-208（MIT）：它在跨块的
 * 删除上给前一块加块边界标记。
 */
function joinPositions(doc: PMNode, from: number, to: number): number[] {
  if (to <= from) return []
  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  // A paragraph mark only goes when the deletion *starts* in one block and
  // *ends* in another. Removing a figure or a table takes the block itself, not
  // the boundary between two blocks of text, and merging the paragraphs around
  // the hole is not what the reader asked for.
  if (!$from.parent.isTextblock || !$to.parent.isTextblock || $from.parent === $to.parent) return []
  const range = $from.blockRange($to)
  if (!range || range.end <= range.start) return []
  // The block the range ends in keeps its paragraph mark; the boundary *into*
  // it is the one deleted here.
  const ending = $to.before($to.depth)
  const blocks: number[] = []
  // Only a textblock has a paragraph mark. A figure or a formula standing
  // between the two lines is taken by the deletion as a block; it has no
  // boundary to join, and a pilcrow drawn after it would mark something that
  // was never deleted.
  let at = range.start
  for (let index = range.startIndex; index < range.parent.childCount; index += 1) {
    if (at >= ending) break
    const child = range.parent.child(index)
    if (child.isTextblock) blocks.push(at)
    at += child.nodeSize
  }
  return blocks
}

/**
 * The whole blocks inside `from`–`to`, which get a node mark instead of an
 * inline one.
 *
 * Only blocks the range covers *entirely*: a range that ends inside a paragraph
 * strikes that paragraph's words, it does not delete the paragraph.
 */
function coveredBlocks(doc: PMNode, from: number, to: number): Array<{ from: number; to: number }> {
  const blocks: Array<{ from: number; to: number }> = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) return false
    if (!node.isBlock) return true
    const covered = pos >= from && pos + node.nodeSize <= to
    // A leaf block (a formula, a page break, the table of contents) has no text
    // to strike, so the block itself carries the mark. It also has nothing to
    // descend into. Only blocks in the `block` group count: the picture inside
    // a figure is a leaf too, but it is not the thing the reader selected — the
    // figure is, and it is the node the mark has to describe.
    if (node.isLeaf) {
      if (covered && node.type.spec.group === 'block') blocks.push({ from: pos, to: pos + node.nodeSize })
      return false
    }
    if (!covered) return true
    blocks.push({ from: pos, to: pos + node.nodeSize })
    return false
  })
  return blocks
}

/** True when an insertion of this transaction lands inside a struck run. */
function insertsIntoDeletion(tr: Transaction, deleteType: MarkType): boolean {
  return tr.steps.some((step, index) => {
    if (!(step instanceof ReplaceStep) || step.slice.size === 0) return false
    if (step.slice.content.firstChild?.isInline !== true) return false
    const side = tr.docs[index]
    const before = adjacentDeletion(side, step.from, -1, deleteType)
    const after = adjacentDeletion(side, step.from, 1, deleteType)
    return Boolean(before || after)
  })
}

/**
 * Ranges inside `from`–`to` that carry the author's own pending insertion.
 *
 * Deleting what the reader just inserted is not a deletion: the words were never
 * part of the document, and striking them through would leave the author with a
 * suggestion that inserts and deletes the same text.
 */
function ownInsertions(
  doc: PMNode,
  from: number,
  to: number,
  insertType: MarkType,
  author: string
): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = []
  if (to <= from) return ranges
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return true
    const mark = node.marks.find((candidate) => candidate.type === insertType)
    if (!mark || String(mark.attrs.author) !== author) return true
    ranges.push({ from: Math.max(pos, from), to: Math.min(pos + node.nodeSize, to) })
    return true
  })
  return ranges
}

/** The struck run touching `pos` on one side, if any. */
function adjacentDeletion(
  doc: PMNode,
  pos: number,
  side: -1 | 1,
  deleteType: MarkType
): { from: number; to: number; attrs: Attrs } | null {
  let found: { from: number; to: number; attrs: Attrs } | null = null
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  const node = side < 0 ? $pos.nodeBefore : $pos.nodeAfter
  if (!node?.isText) return null
  const mark: Mark | undefined = node.marks.find((candidate) => candidate.type === deleteType)
  if (!mark) return null
  const start = side < 0 ? $pos.pos - node.nodeSize : $pos.pos
  found = { from: start, to: start + node.nodeSize, attrs: mark.attrs }
  return found
}

/** True when a step of `tr` already adds or removes a suggestion mark. */
function appliesSuggestionMarks(tr: Transaction): boolean {
  return tr.steps.some((step) => {
    if (!(step instanceof AddMarkStep) && !(step instanceof RemoveMarkStep)) return false
    return step.mark.type.name.startsWith('suggestion_')
  })
}

/**
 * A position in one step's document, moved onto a transaction built from
 * different steps.
 *
 * 改自 prosemirror-suggest-changes/src/rebasePos.ts（MIT）。
 * `back` are the original steps already seen (in the order they ran) and `forth`
 * the steps the rewritten transaction has so far: undoing the first puts the
 * position back in the base document, replaying the second carries it into the
 * rewritten one.
 */
function rebasePos(pos: number, back: Step[], forth: Step[]): number {
  const reset = back
    .slice()
    .reverse()
    .reduce((acc, step) => step.getMap().invert().map(acc), pos)
  return forth.reduce((acc, step) => step.getMap().map(acc), reset)
}

/**
 * A step carried onto a document built from other steps.
 *
 * 改自 prosemirror-suggest-changes/src/withSuggestChanges.ts（MIT），`getStepHandler`
 * 的默认分支。
 */
function rebaseStep(step: Step, back: Step[], forth: Step[]): Step | null {
  const reset = back
    .slice()
    .reverse()
    .reduce<Step | null>((acc, previous) => acc?.map(previous.getMap().invert()) ?? null, step)
  if (!reset) return null
  return forth.reduce<Step | null>((acc, applied) => acc?.map(applied.getMap()) ?? null, reset)
}

/** What one step wrote, and what it wrote over. */
interface RecordedEdit {
  /** The inserted text, in the document the transaction produced. */
  from: number
  to: number
  /** The struck original put back at the end of the new text. */
  restore?: { at: number; content: Fragment }
}

/**
 * Takes the inherited `suggestion_delete` off text typed inside a struck run,
 * with nothing tagged in its place: the words are the reader's, not the
 * deletion's, and 接受 must not take them away (audit doc#3).
 */
function inheritedDeletions(
  state: EditorState,
  entries: readonly RecordedEdit[],
  deleteType: MarkType
): Transaction | null {
  const tr = state.tr
  for (const entry of [...entries].reverse()) {
    const landed = state.doc.nodeAt(entry.from)
    if (!landed?.marks.some((mark) => mark.type === deleteType)) continue
    tr.removeMark(entry.from, entry.to, deleteType)
  }
  if (!tr.steps.length) return null
  tr.setMeta('suggestionSynthetic', true)
  return tr
}

/**
 * What each step inserted, in the document the transaction produced, plus what
 * it deleted when that can be put back.
 *
 * A step records positions in the document *before* it ran. The inserted text of
 * a `ReplaceStep` occupies `[from, from + slice.size)` in the document *after*
 * it, so the pair is mapped through the later steps: `from` with `assoc: -1`
 * lands before the new words and `from + size` with `+1` after them.
 *
 * Mapping `step.from` twice (with `-1` and `+1`) is what this used to do, and it
 * only works for a step that deleted nothing: when the step also deleted, both
 * associations land on the start of the new text, the range collapses to
 * nothing, and typing over a selection left no suggestion at all (audit doc#1).
 */
function recordedEdits(transactions: Transaction[], before: PMNode): RecordedEdit[] {
  const out: RecordedEdit[] = []
  let doc = before
  for (const tr of transactions) {
    tr.steps.forEach((step: Step, index: number) => {
      const rest = tr.mapping.slice(index + 1)
      if (step instanceof ReplaceStep) {
        if (!step.slice || step.slice.size === 0) return
        const from = rest.map(step.from, -1)
        const to = rest.map(step.from + step.slice.size, 1)
        if (to <= from) return
        const content = struckOriginal(doc, step)
        out.push(content ? { from, to, restore: { at: to, content } } : { from, to })
        return
      }
      // A structural replacement (wrapping a block, replacing around a node)
      // inserts content too; the range is the content it put in.
      if (step.constructor.name === 'ReplaceAroundStep') {
        const mapping = tr.mapping.slice(index)
        const gap = (step as unknown as { gapFrom: number; gapTo: number })
        const from = mapping.map(gap.gapFrom, -1)
        const to = mapping.map(gap.gapTo, 1)
        if (to > from) out.push({ from, to })
      }
    })
    doc = tr.doc
  }
  return out.sort((a, b) => a.from - b.from)
}

/**
 * The words a step took out, when they can be put back exactly as they were.
 *
 * Only a deletion inside one text block is reconstructible: the deleted content
 * is then inline, and a fragment of it is a valid insertion. A deletion that
 * crosses a block boundary (select-all, a paragraph join) has no inline shape,
 * so it is left as it is rather than turned into a suggestion that would not
 * round-trip.
 */
function struckOriginal(doc: PMNode, step: ReplaceStep): Fragment | null {
  if (step.to <= step.from) return null
  let $from
  let $to
  try {
    $from = doc.resolve(step.from)
    $to = doc.resolve(step.to)
  } catch {
    return null
  }
  if (!$from.parent.isTextblock || !$from.sameParent($to)) return null
  const content = doc.slice(step.from, step.to).content
  if (!content.size) return null
  let inline = true
  content.forEach((node) => {
    if (!node.isInline) inline = false
  })
  return inline ? content : null
}

/**
 * Marks every pending insertion from a model run as a *new* suggestion.
 *
 * `appendTransaction` already handles typing; this is for the other direction:
 * the model's answer is written into the document normally, then this tags it
 * so the author reviews it. Used by the "apply as suggestion" button and by the
 * `suggestReplacement` entry point.
 */
export function tagAsInsertion(
  state: EditorState,
  from: number,
  to: number,
  options: SuggestionOptions,
  id = newId('sg')
): Transaction {
  const mark: MarkType = state.schema.marks.suggestion_insert
  return state.tr
    .addMark(from, to, mark.create({ id, author: options.author, time: options.time }))
    .setMeta('suggestionSynthetic', true)
}

/** Paragraphs that contain a suggestion, for the review sidebar. */
export function paragraphsWithSuggestions(doc: PMNode): number[] {
  const positions: number[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let has = false
    node.forEach((child) => {
      if (child.marks?.some((mark) => mark.type.name.startsWith('suggestion_'))) has = true
    })
    if (has) positions.push(pos)
    return true
  })
  return positions
}
