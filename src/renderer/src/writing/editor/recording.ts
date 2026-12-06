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
 * Deletions are *not* rewritten here. A transaction that removes text cannot put
 * it back, and reconstructing it from a step's `slice` is only reliable for
 * single-step deletes — so the keymap intercepts Backspace/Delete *before* they
 * reach the editor and marks the range instead (`commands.extendDeletion`).
 * Anything else that deletes is a model change and goes through
 * `commands.suggestReplacement`, which records both sides.
 */
import type { Fragment, MarkType, Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { isHistoryTransaction } from 'prosemirror-history'
import { ReplaceStep, type Step } from 'prosemirror-transform'
import { newId } from '../../../../shared/writing/schema/schema.ts'
import type { SuggestionOptions } from './commands.ts'
import { isComposing } from './composition.ts'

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
