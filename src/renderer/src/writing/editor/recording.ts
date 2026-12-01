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
import type { MarkType, Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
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
      if (!record?.on) return null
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
      const ranges = insertedRanges(edits)
      if (!ranges.length) return null

      // Continue the open suggestion when the new text starts exactly where the
      // last run ended (the caret is still at the end of it); otherwise start a
      // new one.
      const first = ranges[0]
      const continueOpen = record.openId !== null && record.openEnd !== null && first.from === record.openEnd
      const id = continueOpen ? (record.openId as string) : newId('sg')
      const mark = markType.create({ id, author: record.suggestion.author, time: record.suggestion.time })

      const tr = newState.tr
      // Apply from the end so earlier ranges keep their positions.
      for (const range of [...ranges].reverse()) tr.addMark(range.from, range.to, mark)
      tr.setMeta('addToHistory', false)
      // `openId` travels with the transaction, but `openEnd` must be the
      // position *after* this transaction runs — and `addMark` does not change
      // positions, so the value is the range's own `to`. It is recomputed from
      // the state that will hold it rather than from `newState`, because the
      // plugin runs before its own appended transaction is applied.
      tr.setMeta(recordingKey, { openId: id, openEnd: ranges[ranges.length - 1].to })
      // A plugin's appended transaction triggers `appendTransaction` again for
      // the *new* state; the meta above is how that second pass knows the tag
      // is already applied and stops.
      tr.setMeta('suggestionSynthetic', true)
      return tr
    }
  })
}

/**
 * The final positions of text inserted by these transactions.
 *
 * A step records positions in the document *before* it ran, so each range is
 * mapped through that step's own map and every later one. `assoc: -1` lands
 * before the inserted text and `+1` after it, which is why one `map` call per
 * association is enough.
 */
function insertedRanges(transactions: Transaction[]): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = []
  for (const tr of transactions) {
    tr.steps.forEach((step: Step, index: number) => {
      if (step instanceof ReplaceStep) {
        if (!step.slice || step.slice.size === 0) return
        const mapping = tr.mapping.slice(index)
        const from = mapping.map(step.from, -1)
        const to = mapping.map(step.from, 1)
        if (to > from) out.push({ from, to })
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
  }
  return out.sort((a, b) => a.from - b.from)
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
