/**
 * Input-method (IME) composition while suggestions are being recorded.
 *
 * A Chinese or Japanese input method does not type through the keymap. It
 * shows a candidate window, and while that window is open the browser keeps
 * replacing a provisional string in the document — `n`, `ni`, `nihao`, `你好` —
 * each of which arrives as an ordinary replacement transaction. Recording those
 * one by one would give one suggestion per keystroke and mark text that never
 * survives the next update.
 *
 * The rule this plugin implements: **composing is not editing**. While a
 * composition is open the recording plugin stays out of the way, and when the
 * composition ends the whole run becomes one suggestion — including any text
 * the composition *deleted* from the document, which is re-inserted struck
 * through so the author can still reject it.
 *
 * Deletion is the subtle part. Text removed by the input method is gone from the
 * ProseMirror document by the time the composition ends, and ProseMirror cannot
 * tell us what it was. So the surrounding textblock's text is snapshotted when
 * the composition *starts*, and the two texts are diffed when it ends (common
 * prefix, then common suffix). What the diff says was removed is put back with
 * `suggestion_delete`, which is exactly the promise a reviewer needs: nothing
 * disappears without a way to bring it back.
 */
import type { ResolvedPos } from 'prosemirror-model'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { newId } from '../../../../shared/writing/schema/schema.ts'
import { suggestionMark } from './commands.ts'

export interface CompositionState {
  /** The input method owns the document; recording and the keymap must not. */
  composing: boolean
  /** Where the composition started, before any of its text arrived. */
  blockPos: number | null
  /** The textblock's text at that moment. */
  blockText: string | null
}

export const compositionKey = new PluginKey<CompositionState>('composition')

export function compositionPlugin(): Plugin<CompositionState> {
  return new Plugin<CompositionState>({
    key: compositionKey,
    state: {
      init: (): CompositionState => ({ composing: false, blockPos: null, blockText: null }),
      apply(tr, previous): CompositionState {
        const meta = tr.getMeta(compositionKey) as Partial<CompositionState> | undefined
        if (!meta) return previous
        return { ...previous, ...meta }
      }
    }
  })
}

export function isComposing(state: EditorState): boolean {
  return compositionKey.getState(state)?.composing ?? false
}

/** The transaction the view dispatches on `compositionstart`. */
export function beginComposition(state: EditorState): Transaction {
  const block = textblockAt(state.selection.$from)
  return state.tr.setMeta(compositionKey, {
    composing: true,
    blockPos: block?.pos ?? null,
    blockText: block?.text ?? null
  } as Partial<CompositionState>)
}

export interface CompositionResult {
  /** Absolute position of the replaced range. */
  from: number
  /** Text the composition removed from the document, in its old place. */
  removed: string
  /** Text the composition added. */
  inserted: string
}

/**
 * The end of a composition, as a diff of the enclosing textblock.
 *
 * Returns null when nothing about the block's text changed (a cancelled
 * composition, or one whose only effect was provisional text that never reached
 * the document) — the caller then just clears the flag.
 */
export function diffComposition(before: { pos: number; text: string }, after: { pos: number; text: string }): CompositionResult | null {
  if (before.text === after.text) return null
  const limit = Math.min(before.text.length, after.text.length)
  let prefix = 0
  while (prefix < limit && before.text[prefix] === after.text[prefix]) prefix += 1
  let suffix = 0
  // The suffix must not overlap the prefix: `ab`→`a` would otherwise count `b`
  // as both removed and kept.
  while (
    suffix < limit - prefix &&
    before.text[before.text.length - 1 - suffix] === after.text[after.text.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const removed = before.text.slice(prefix, before.text.length - suffix)
  const inserted = after.text.slice(prefix, after.text.length - suffix)
  if (!removed && !inserted) return null
  // The block may have moved (a preceding block was edited), so the position is
  // taken from the *after* block; the prefix is the same in both texts.
  return { from: after.pos + prefix, removed, inserted }
}

/**
 * Turns a finished composition into one suggestion.
 *
 * Order inside the suggestion is "what goes" then "what comes": the removed
 * text is inserted struck through at the point of the change, and the new text
 * that the input method already put there is marked as inserted. Both halves
 * share one id, so a single accept or reject settles the whole composition.
 */
export function applyCompositionResult(
  state: EditorState,
  result: CompositionResult,
  options: { author: string; time: string },
  id = newId('sg')
): Transaction {
  const tr = state.tr
  let cursor = result.from
  if (result.removed) {
    tr.insertText(result.removed, cursor)
    tr.addMark(cursor, cursor + result.removed.length, suggestionMark(state.schema, 'delete', options, id))
    cursor += result.removed.length
  }
  if (result.inserted) {
    tr.addMark(cursor, cursor + result.inserted.length, suggestionMark(state.schema, 'insert', options, id))
  }
  tr.setMeta('addToHistory', true)
  // The recording plugin must not tag this transaction again: the composition's
  // two halves already share one id, and a second pass would give the struck
  // text a *new* id — two suggestions where the author made one.
  tr.setMeta('suggestionSynthetic', true)
  return tr.setMeta(compositionKey, { composing: false, blockPos: null, blockText: null })
}

/**
 * The transaction a finished composition dispatches — the one entry point the
 * view uses, so `compositionend`, a window blur and the tests all take the same
 * path.
 *
 * `options` is null when suggestion recording is off: the composition still ends
 * (the flag must be cleared) but nothing is marked. An empty textblock is a
 * perfectly ordinary place to start typing, so there is no "no text to diff"
 * case here — the diff of '' and '你好' is simply an insertion.
 */
export function finishComposition(
  state: EditorState,
  options: { author: string; time: string } | null
): Transaction {
  const current = compositionKey.getState(state)
  if (!current?.composing) return state.tr
  if (!options || current.blockPos === null) return endComposition(state)
  const after = textblockAt(state.selection.$from)
  if (!after) return endComposition(state)
  const result = diffComposition({ pos: current.blockPos, text: current.blockText ?? '' }, after)
  if (!result) return endComposition(state)
  return applyCompositionResult(state, result, options)
}

/** Ends a composition that changed nothing, clearing the flag. */
export function endComposition(state: EditorState): Transaction {
  return state.tr.setMeta(compositionKey, { composing: false, blockPos: null, blockText: null })
}

/**
 * The textblock holding `$pos`, with the position of its first character.
 *
 * Captions and code blocks are textblocks too, and an input method inside them
 * deserves the same treatment; this does not care which.
 */
export function textblockAt($pos: ResolvedPos): { pos: number; text: string } | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.isTextblock) return { pos: $pos.before(depth) + 1, text: node.textContent }
  }
  return null
}
