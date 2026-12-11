/**
 * Input-method composition, the case a keydown-based suggestion recorder gets
 * wrong.
 *
 * A Chinese input method never types through the keymap. It shows a candidate
 * window and rewrites a provisional string in the document — `n`, `ni`, `nihao`,
 * `你好` — each update arriving as an ordinary replace transaction. Recording
 * those one by one gives a suggestion per keystroke and marks text that the next
 * update throws away.
 *
 * The sequence below is the one a real IME produces, driven here as states and
 * transactions so it can be asserted on: compositionstart, several provisional
 * updates, compositionend. Nothing in this file needs a browser.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import {
  beginComposition,
  compositionPlugin,
  diffComposition,
  finishComposition,
  isComposing
} from '../../src/renderer/src/writing/editor/composition.ts'
import { manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { extendDeletion, pendingSuggestions, resolveSuggestion } from '../../src/renderer/src/writing/editor/commands.ts'
import { recordingPlugin } from '../../src/renderer/src/writing/editor/recording.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)

function docOf(children) {
  return node('doc', { lang: 'zh', headingNumbering: true }, children)
}

/** A state with the plugins the view runs, in the editor's order. */
function editorState(children, recording = true) {
  return EditorState.create({
    doc: docOf(children),
    plugins: [
      manuscriptKeymap(schema, {
        isRecording: () => recording,
        suggestion: () => ({ author: '模型', time: '2026-11-30T10:00:00Z' })
      }),
      compositionPlugin(),
      recordingPlugin({ on: recording, author: '模型', time: '2026-11-30T10:00:00Z' })
    ]
  })
}

function careted(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** The view's dispatch path: apply, then every appended transaction. */
function apply(state, tr) {
  return state.applyTransaction(tr).state
}

/**
 * One composition: begin, provisional updates, commit, end.
 *
 * `updates` are what the candidate window writes while it is open; the final
 * one is what the author actually chose. Each is applied as a replacement of the
 * previous, which is what the browser does.
 */
function compose(state, updates, recording = true) {
  state = apply(state, beginComposition(state))
  const from = state.selection.from
  // Each candidate update *replaces* the provisional string the previous one
  // left, which is what the browser does while the window is open.
  let provisional = 0
  for (const update of updates) {
    state = apply(state, state.tr.insertText(update, from, from + provisional))
    provisional = update.length
  }
  // The view ends the composition: the block's text is diffed against the
  // snapshot taken when it began.
  return finish(state, recording)
}

/** What the view's `compositionend` handler does: one transaction, one path. */
function finish(state, recording = true) {
  return apply(
    state,
    finishComposition(state, recording ? { author: '模型', time: '2026-11-30T10:00:00Z' } : null)
  )
}

// ---------------------------------------------------------------------------

test('a composition that only adds text becomes one suggestion', () => {
  let state = careted(editorState([node('paragraph')]), 1)
  state = compose(state, ['n', 'ni', 'nih', 'nihao', '你好'])

  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1, 'one suggestion, not one per candidate update')
  assert.equal(pending[0].inserted, '你好')
  assert.equal(pending[0].deleted, '', 'nothing was deleted')
  assert.equal(state.doc.textContent, '你好')
})

test('typing through the input method in the middle of a sentence keeps the sentence', () => {
  let state = careted(editorState([node('paragraph', null, [text('前后')])]), 2)
  state = compose(state, ['zh', 'zho', 'zhong', '中'])
  assert.equal(state.doc.textContent, '前中后')
  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].inserted, '中')
})

test('accepting a composed suggestion keeps the text; rejecting removes it', () => {
  const state = careted(editorState([node('paragraph')]), 1)
  const composed = compose(state, ['n', 'ni', '你'])
  const pending = pendingSuggestions(composed.doc)

  const accepted = composed.apply(resolveSuggestion(composed, pending[0].id, 'accept'))
  assert.equal(accepted.doc.textContent, '你')

  const rejected = composed.apply(resolveSuggestion(composed, pending[0].id, 'reject'))
  assert.equal(rejected.doc.textContent, '')
})

test('a composition is recorded with suggestion mode off too, and not at all with recording off', () => {
  // Recording off: the text still arrives, it is just not marked.
  let state = careted(editorState([node('paragraph')]), 1, false)
  state = compose(state, ['ni', '你'], false)
  assert.equal(state.doc.textContent, '你')
  assert.equal(pendingSuggestions(state.doc).length, 0)

  // The same composition with recording on is a suggestion.
  let recorded = careted(editorState([node('paragraph')]), 1, true)
  recorded = compose(recorded, ['ni', '你'], true)
  assert.equal(pendingSuggestions(recorded.doc).length, 1)
})

test('nothing is recorded while the composition is still open', () => {
  let state = careted(editorState([node('paragraph')]), 1)
  state = apply(state, beginComposition(state))
  assert.equal(isComposing(state), true)

  // The candidate window's provisional strings: an ordinary editor records
  // every one of these as a separate insertion.
  state = apply(state, state.tr.insertText('n'))
  state = apply(state, state.tr.insertText('ni'))
  state = apply(state, state.tr.insertText('你'))
  assert.equal(pendingSuggestions(state.doc).length, 0, 'composing is not editing')
})

test('text the input method deletes is put back as a struck-through deletion', () => {
  // A real sequence: the author types with an IME, then presses Backspace while
  // the candidate window is still open to fix a mistake — the IME takes that
  // Backspace, deletes a character already in the document, and commits.
  let state = careted(editorState([node('paragraph', null, [text('甲乙丙')])]), 4)
  // The first composition is settled, so only the second one is under test.
  state = compose(state, ['丁'])
  const first = pendingSuggestions(state.doc)[0]
  state = state.apply(resolveSuggestion(state, first.id, 'accept'))

  // Now a second composition that deletes what came before it: this is what the
  // IME does when a Backspace inside the composition reaches real text.
  state = careted(state, state.doc.content.size - 1)
  state = apply(state, beginComposition(state))
  // '甲乙丙丁' occupies positions 1–4; deleting 3–4 removes 丙.
  state = apply(state, state.tr.delete(3, 4))
  state = finish(state)

  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1, 'one suggestion for the whole composition')
  assert.equal(pending[0].deleted, '丙', 'the deleted character is recorded, not lost')
  assert.equal(pending[0].inserted, '', 'and nothing was added')

  // The document still contains the text, because a suggestion never destroys:
  // it is struck through instead.
  assert.equal(state.doc.textContent, '甲乙丙丁')

  // Rejecting a deletion means "keep it": the sentence is exactly as it was
  // before the composition touched it.
  const rejected = state.apply(resolveSuggestion(state, pending[0].id, 'reject'))
  assert.equal(rejected.doc.textContent, '甲乙丙丁')
})

test('a composition that both deletes and inserts is one suggestion with both halves', () => {
  let state = careted(editorState([node('paragraph', null, [text('甲乙')])]), 3)
  state = apply(state, beginComposition(state))
  // Replace 乙 with 丙 while the IME owns the keyboard.
  state = apply(state, state.tr.insertText('丙', 2, 3))
  state = finish(state)

  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].deleted, '乙')
  assert.equal(pending[0].inserted, '丙')
  // The old text is still in the document, so the author can still reject:
  // '甲' + the struck 乙 + the new 丙.
  assert.equal(state.doc.textContent, '甲乙丙')
  const rejected = state.apply(resolveSuggestion(state, pending[0].id, 'reject'))
  assert.equal(rejected.doc.textContent, '甲乙', 'the composition is undone whole')
})

test('the keymap leaves Backspace alone while the composition is open', () => {
  let state = careted(editorState([node('paragraph', null, [text('甲乙')])]), 3)
  state = apply(state, beginComposition(state))

  // `keymap`'s handler is called as `(view, event)`; the fake view carries the
  // same `composing` flag a real one does.
  const binding = manuscriptKeymap(schema, {
    isRecording: () => true,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state, dispatch: () => {}, composing: true },
    { key: 'Backspace', preventDefault() {} }
  )
  assert.equal(handled, false, 'the input method keeps its Backspace')
  assert.equal(pendingSuggestions(state.doc).length, 0)
})

test('Backspace is recorded again as soon as the composition ends', () => {
  let state = careted(editorState([node('paragraph', null, [text('甲乙')])]), 3)
  state = apply(state, beginComposition(state))
  state = finish(state)
  assert.equal(isComposing(state), false)

  const binding = manuscriptKeymap(schema, {
    isRecording: () => true,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  let dispatched = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    {
      state,
      dispatch: (tr) => {
        dispatched = tr
      },
      composing: false
    },
    { key: 'Backspace', preventDefault() {} }
  )
  assert.equal(handled, true)
  state = apply(state, dispatched)
  assert.equal(pendingSuggestions(state.doc)[0].deleted, '乙')
  assert.equal(state.doc.textContent, '甲乙', 'nothing left the document')
})

test('a cancelled composition leaves the document and the flag as they were', () => {
  let state = careted(editorState([node('paragraph', null, [text('甲')])]), 2)
  state = apply(state, beginComposition(state))
  state = finish(state)
  assert.equal(isComposing(state), false)
  assert.equal(state.doc.textContent, '甲')
  assert.equal(pendingSuggestions(state.doc).length, 0)
})

test('the diff finds the changed span, not the whole block', () => {
  // The pure function on its own: the interesting property is that a change in
  // the middle does not swallow the text on either side.
  assert.deepEqual(diffComposition({ pos: 1, text: '甲乙丙丁' }, { pos: 1, text: '甲乙戊丁' }), {
    from: 3,
    removed: '丙',
    inserted: '戊'
  })
  // A pure insertion at the end.
  assert.deepEqual(diffComposition({ pos: 1, text: '甲' }, { pos: 1, text: '甲乙' }), {
    from: 2,
    removed: '',
    inserted: '乙'
  })
  // A pure deletion of a prefix.
  assert.deepEqual(diffComposition({ pos: 1, text: '甲乙' }, { pos: 1, text: '乙' }), {
    from: 1,
    removed: '甲',
    inserted: ''
  })
  // Nothing changed at all: the caller clears the flag instead of marking.
  assert.equal(diffComposition({ pos: 1, text: '甲' }, { pos: 1, text: '甲' }), null)
})

test('ExtendDeletion still works for a real selection during composition', () => {
  // The input method owns Backspace, but a selection deleted by a paste-like
  // edit still has to be recorded once the composition ends; the command layer
  // does not care whether a composition ran.
  let state = careted(editorState([node('paragraph', null, [text('甲乙丙')])]), 1)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 3)))
  const transaction = extendDeletion(state, { author: '模型', time: 't' }, 'back')
  assert.ok(transaction)
  state = apply(state, transaction)
  assert.equal(state.doc.textContent, '甲乙丙')
  assert.equal(pendingSuggestions(state.doc)[0].deleted, '甲乙')
})
