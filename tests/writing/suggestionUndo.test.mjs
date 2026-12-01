/**
 * How many undo steps a suggestion decision costs.
 *
 * The complaint this file pins down: accepting a suggestion used to take several
 * ⌘Z presses, and the states in between were half-settled documents nobody
 * asked for. Two separate causes, both about `prosemirror-history` grouping
 * rather than about the commands being wrong:
 *
 * 1. The proposal and the decision are two transactions at the same place. With
 *    no pause between them (the reader clicks 接受 as soon as it appears, or the
 *    shell dispatches `suggest()` and settles it) the history plugin's 500 ms
 *    "same event" rule merges them, so one ⌘Z jumps from accepted straight past
 *    the pending suggestion to the original text.
 * 2. "Accept all" resolved each id in its own transaction, so it left one event
 *    per suggestion and undoing it walked through half-accepted documents.
 *
 * The tests drive the same plugin stack the view runs (`history`, the sealing
 * plugin, the recording plugin) and the same commands the bar, the bubble and
 * `editor.suggest()` call. ⌘Z is `undo` from the editor's own keymap, which is
 * the function `'Mod-z'` is bound to.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history, redoDepth, undoDepth } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import {
  extendDeletion,
  markDeleted,
  pendingSuggestions,
  resolveSuggestion,
  resolveSuggestions,
  suggestReplacement
} from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import { compositionPlugin } from '../../src/renderer/src/writing/editor/composition.ts'
import { redo, undo } from '../../src/renderer/src/writing/editor/keymap.ts'
import { recordingKey, recordingPlugin } from '../../src/renderer/src/writing/editor/recording.ts'

const SUGGESTION = { author: '模型', time: '2026-12-01T09:00:00Z' }

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

/** The editor's plugin stack, without the ones that only draw. */
function editorState(children, recording = false) {
  return EditorState.create({
    doc: docOf(children),
    plugins: [
      compositionPlugin(),
      history(),
      suggestionHistoryPlugin(),
      recordingPlugin({ on: recording, author: SUGGESTION.author, time: SUGGESTION.time })
    ]
  })
}

function careted(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** Turns the recording plugin on, the way the bar's 建议模式 button does. */
function startRecording(state) {
  return transact(
    state,
    state.tr.setMeta(recordingKey, { on: true, suggestion: SUGGESTION, openId: null, openEnd: null })
  )
}

/** What the view does with a dispatched transaction: apply it, then every appended one. */
const transact = (state, tr) => state.applyTransaction(tr).state

/** One press of ⌘Z (`undo`) or ⌘⇧Z (`redo`) — the commands the keymap binds them to. */
function press(state, command) {
  let applied = null
  const handled = command(state, (transaction) => {
    applied = transaction
  })
  assert.ok(handled && applied, 'the key had a step to take')
  return transact(state, applied)
}

/** A proposal the reader is about to decide on, and the state it is pending in. */
function pendingReplacement() {
  let state = careted(editorState([para('这句话需要润色。')]), 2)
  state = transact(state, suggestReplacement(state, { from: 1, to: 5, text: '这一段', ...SUGGESTION }))
  return { state, id: pendingSuggestions(state.doc)[0].id }
}

test('accepting a suggestion is one undo step: ⌘Z is the pending document again, ⌘⇧Z the accepted one', () => {
  const { state, id } = pendingReplacement()
  // No pause between the proposal arriving and the click: only the transaction
  // markers can keep the two events apart.
  const accepted = transact(state, resolveSuggestion(state, id, 'accept'))
  assert.equal(accepted.doc.textContent, '这一段要润色。')
  assert.equal(undoDepth(accepted), undoDepth(state) + 1, 'the accept is an event of its own')

  const undone = press(accepted, undo)
  assert.deepEqual(undone.doc.toJSON(), state.doc.toJSON(), 'the pending document, marks and all')
  assert.deepEqual(
    pendingSuggestions(undone.doc).map((item) => [item.id, item.deleted, item.inserted]),
    [[id, '这句话需', '这一段']]
  )

  const redone = press(undone, redo)
  assert.deepEqual(redone.doc.toJSON(), accepted.doc.toJSON(), 'one ⌘⇧Z is the accepted document')
  assert.equal(redoDepth(redone), 0)
})

test('rejecting a suggestion is one undo step, and ⌘⇧Z is the rejected document', () => {
  const { state, id } = pendingReplacement()
  const rejected = transact(state, resolveSuggestion(state, id, 'reject'))
  assert.equal(rejected.doc.textContent, '这句话需要润色。')
  assert.equal(pendingSuggestions(rejected.doc).length, 0)
  assert.equal(undoDepth(rejected), undoDepth(state) + 1, 'the reject is an event of its own')

  const undone = press(rejected, undo)
  assert.deepEqual(undone.doc.toJSON(), state.doc.toJSON(), 'the pending document is back')

  const redone = press(undone, redo)
  assert.deepEqual(redone.doc.toJSON(), rejected.doc.toJSON())
})

test('accepting all three suggestions is one undo step', () => {
  let state = careted(editorState([para('甲乙丙丁戊己')]), 2)
  state = transact(state, markDeleted(state, 1, 2, SUGGESTION))
  state = transact(state, markDeleted(state, 3, 4, SUGGESTION))
  state = transact(state, markDeleted(state, 5, 6, SUGGESTION))
  const pending = state
  const ids = pendingSuggestions(pending.doc).map((item) => item.id)
  assert.equal(ids.length, 3)

  const accepted = transact(pending, resolveSuggestions(pending, ids, 'accept'))
  assert.equal(accepted.doc.textContent, '乙丁己')
  assert.equal(undoDepth(accepted), undoDepth(pending) + 1, 'the batch is one event, not one per suggestion')

  const undone = press(accepted, undo)
  assert.deepEqual(undone.doc.toJSON(), pending.doc.toJSON(), 'all three come back at once')
  assert.deepEqual(
    pendingSuggestions(undone.doc).map((item) => item.id),
    ids
  )
})

test('rejecting all three suggestions is one undo step', () => {
  let state = careted(editorState([para('甲乙丙丁戊己')]), 2)
  state = transact(state, markDeleted(state, 1, 2, SUGGESTION))
  state = transact(state, markDeleted(state, 3, 4, SUGGESTION))
  state = transact(state, markDeleted(state, 5, 6, SUGGESTION))
  const pending = state
  const ids = pendingSuggestions(pending.doc).map((item) => item.id)

  const rejected = transact(pending, resolveSuggestions(pending, ids, 'reject'))
  assert.equal(rejected.doc.textContent, '甲乙丙丁戊己')
  assert.equal(pendingSuggestions(rejected.doc).length, 0)
  assert.equal(undoDepth(rejected), undoDepth(pending) + 1)

  const undone = press(rejected, undo)
  assert.deepEqual(undone.doc.toJSON(), pending.doc.toJSON())
})

test('suggest() is one undo step, and it does not merge with the typing just before it', () => {
  let state = careted(editorState([para('开场。')]), 4)
  // The reader types, then the model proposes a rewrite in the same instant:
  // same tick, touching range — the reason the typing and the proposal used to
  // share one undo event.
  state = transact(state, state.tr.insertText('第一句', 4))
  const typed = state
  state = transact(state, suggestReplacement(state, { from: 1, to: 4, text: '开头。', ...SUGGESTION }))
  const proposed = state
  assert.equal(pendingSuggestions(proposed.doc).length, 1)
  assert.equal(undoDepth(proposed), undoDepth(typed) + 1, 'the suggestion is an event of its own')

  const undone = press(proposed, undo)
  assert.deepEqual(undone.doc.toJSON(), typed.doc.toJSON(), 'the whole suggestion goes, the typing stays')
  assert.equal(pendingSuggestions(undone.doc).length, 0)

  const redone = press(undone, redo)
  assert.deepEqual(redone.doc.toJSON(), proposed.doc.toJSON(), 'one ⌘⇧Z is the whole suggestion again')
})

test('typing after an accept is its own step: ⌘Z takes the typing, the second ⌘Z takes the accept', () => {
  const { state, id } = pendingReplacement()
  const accepted = transact(state, resolveSuggestion(state, id, 'accept'))
  // No pause: the reader settles the suggestion and writes the next word in the
  // same breath, which is exactly when the two used to merge.
  const typed = transact(accepted, accepted.tr.insertText('随后', 1))
  assert.equal(undoDepth(typed), undoDepth(accepted) + 1, 'the typing does not join the accept')

  const backToAccepted = press(typed, undo)
  assert.deepEqual(backToAccepted.doc.toJSON(), accepted.doc.toJSON(), 'only the typing goes')

  const backToPending = press(backToAccepted, undo)
  assert.deepEqual(backToPending.doc.toJSON(), state.doc.toJSON(), 'the next ⌘Z is the accept itself')
  assert.equal(pendingSuggestions(backToPending.doc).length, 1)
})

test('undone text comes back with the marks it had, not as a new suggestion', () => {
  // Pressing Backspace in suggestion mode is a delete that never deletes: the
  // character is struck through. Accepting it removes the character for real.
  // ⌘Z must therefore put the *struck* character back — the pending document —
  // and not hand it to the recording plugin as freshly typed text, which would
  // tag it with a second suggestion id and leave a document the reader never
  // saw: the words back with two competing marks on them.
  let state = careted(editorState([para('这句话')]), 4)
  state = startRecording(state)
  state = transact(state, extendDeletion(state, SUGGESTION, 'back'))
  const pending = state
  const id = pendingSuggestions(pending.doc)[0].id
  assert.equal(pendingSuggestions(pending.doc)[0].deleted, '话')

  const accepted = transact(pending, resolveSuggestion(pending, id, 'accept'))
  assert.equal(accepted.doc.textContent, '这句')

  const undone = press(accepted, undo)
  assert.deepEqual(undone.doc.toJSON(), pending.doc.toJSON(), 'the struck character and its one id, exactly')
  assert.deepEqual(
    pendingSuggestions(undone.doc).map((item) => [item.id, item.deleted]),
    [[id, '话']]
  )
})

test('a settled suggestion that is not found leaves the history alone', () => {
  const { state } = pendingReplacement()
  const id = pendingSuggestions(state.doc)[0].id
  const accepted = transact(state, resolveSuggestion(state, id, 'accept'))
  // Nothing carries this id any more (a second click on a stale card): the
  // transaction must not seal an event for a decision that did not happen.
  const noop = resolveSuggestion(accepted, id, 'accept')
  assert.equal(noop.steps.length, 0)
  const after = transact(accepted, noop)
  assert.equal(undoDepth(after), undoDepth(accepted))
  const undone = press(after, undo)
  assert.deepEqual(undone.doc.toJSON(), state.doc.toJSON())
})
