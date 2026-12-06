/**
 * 审计 doc#3：在一条「删除」修订里再打字，接受删除不能把新字一起删掉。
 *
 * 规则（Word）：被划掉的文字里打进去的字是新的插入，不属于那条删除——
 * 接受删除后新字保留，拒绝后被划的字还原且新字撤掉。修法在录制端
 * （`recording.ts`）：新字不再继承 `suggestion_delete`，而是带着那条删除的 id
 * 作为它的「插入」那一半。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import {
  markDeleted,
  pendingSuggestions,
  resolveSuggestions
} from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import { compositionPlugin } from '../../src/renderer/src/writing/editor/composition.ts'
import { recordingKey, recordingPlugin } from '../../src/renderer/src/writing/editor/recording.ts'
import { undo } from '../../src/renderer/src/writing/editor/keymap.ts'

const SUGGESTION = { author: '模型', time: '2026-12-01T09:00:00Z' }
const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

function editorState(value) {
  return EditorState.create({
    doc: docOf([para(value)]),
    plugins: [
      compositionPlugin(),
      history(),
      suggestionHistoryPlugin(),
      recordingPlugin({ on: false, author: SUGGESTION.author, time: SUGGESTION.time })
    ]
  })
}

const transact = (state, tr) => state.applyTransaction(tr).state

/** Recording on, caret at `pos`, one run of `text` struck through. */
function struckDocument(value, from, to, pos) {
  let state = editorState(value)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
  state = transact(
    state,
    state.tr.setMeta(recordingKey, { on: true, suggestion: SUGGESTION, openId: null, openEnd: null })
  )
  state = transact(state, markDeleted(state, from, to, SUGGESTION))
  assert.equal(pendingSuggestions(state.doc)[0].deleted, value.slice(from - 1, to - 1), '前置：那一段被划掉了')
  return state
}

/** The marks on one text node, as `name#id` strings. */
function marksOf(state, text) {
  let out = []
  state.doc.descendants((child) => {
    if (!child.isText || child.text !== text) return true
    out = child.marks.map((mark) => `${mark.type.name}#${String(mark.attrs.id)}`)
    return true
  })
  return out
}

test('前置：被划的文字里打字，新字不能带着删除标记', () => {
  const state = struckDocument('一二三四五六。', 1, 5, 3)
  const typed = transact(state, state.tr.insertText('补', 3))
  const marks = marksOf(typed, '补')
  assert.equal(
    marks.some((mark) => mark.startsWith('suggestion_delete')),
    false,
    `新字带着删除标记：${marks.join(',')}`
  )
  assert.equal(marks.filter((mark) => mark.startsWith('suggestion_insert')).length, 1, '新字是一条插入')
})

test('接受那条删除：新字保留，被划的字被删', () => {
  let state = struckDocument('一二三四五六。', 1, 5, 3)
  state = transact(state, state.tr.insertText('补', 3))
  const id = pendingSuggestions(state.doc)[0].id
  state = transact(state, resolveSuggestions(state, [id], 'accept'))
  // 补 sits inside the struck run, so after the strike goes it stays.
  assert.equal(state.doc.textContent.includes('补'), true, '读者自己写的字留下来了')
  assert.deepEqual(pendingSuggestions(state.doc), [])
  assert.ok(!state.doc.textContent.includes('一二三四'), '被划的字删掉了')
})

test('拒绝那条删除：被划的字还原，新字也撤掉', () => {
  let state = struckDocument('一二三四五六。', 1, 5, 3)
  state = transact(state, state.tr.insertText('补', 3))
  const id = pendingSuggestions(state.doc)[0].id
  state = transact(state, resolveSuggestions(state, [id], 'reject'))
  assert.equal(state.doc.textContent, '一二三四五六。', '拒绝之后回到划掉之前的样子，没有多余的字')
  assert.deepEqual(pendingSuggestions(state.doc), [])
})

test('撤销一次：回到「划掉、还没打字」的那一步', () => {
  let state = struckDocument('一二三四五六。', 1, 5, 3)
  state = transact(state, state.tr.insertText('补', 3))
  let applied = null
  const handled = undo(state, (tr) => {
    applied = tr
  })
  assert.ok(handled)
  state = transact(state, applied)
  assert.deepEqual(pendingSuggestions(state.doc).map((item) => item.deleted), ['一二三四'], '删除还在，新字没了')
  assert.equal(state.doc.textContent, '一二三四五六。')
})

test('在划掉的字中间连着打字：仍然是一条建议，不会一条删除一条插入', () => {
  // 位置 1 是划掉区间的边界（`suggestion_delete` 不是 inclusive），在边界上打
  // 的字属于新的插入，本来就不该并进那条删除；中间的两个字才会。
  let state = struckDocument('一二三四五六。', 1, 5, 3)
  state = transact(state, state.tr.insertText('甲', 3))
  state = transact(state, state.tr.insertText('乙', 4))
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `应当只有一条建议，实际 ${found.length}`)
  assert.equal(found[0].deleted, '一二三四')
  assert.equal(found[0].inserted, '甲乙')
})

test('建议模式关着时在被划的字里打字：接受也不会带走读者的字', () => {
  // The audit reproduced doc#3 with recording *off* (a page with pending
  // suggestions the reader went on editing): the typed word inherited the
  // delete mark and 接受 swept it away. Nothing is tagged outside 建议模式, but
  // the mark the word never asked for is not left on it either.
  let state = editorState('一二三四五六。')
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)))
  state = transact(state, markDeleted(state, 1, 5, SUGGESTION))
  const id = pendingSuggestions(state.doc)[0].id
  assert.equal(recordingKey.getState(state)?.on, false, '前置：建议模式是关的')
  state = transact(state, state.tr.insertText('补', 3))
  assert.deepEqual(pendingSuggestions(state.doc).map((item) => item.inserted), [''], '关着时不记建议')
  state = transact(state, resolveSuggestions(state, [id], 'accept'))
  assert.equal(state.doc.textContent, '补五六。', '读者自己写的字留下来了')
})
