/**
 * 审计 doc#1：修订模式下「选中一段直接打字/粘贴」必须留下修订。
 *
 * 规则（Word）：录制开着时，用新文字替换一段旧文字 = 「原句标删除（留在页上，
 * 划掉）+ 新句标插入」，接受得新句，拒绝还原原句，一次 ⌘Z 回到替换之前。
 *
 * 修之前这里是空的：`recording.ts` 用 `map(step.from,-1)…map(step.from,+1)` 取
 * 插入范围，只要这一步同时删了东西，两个关联都落在替换区起点，范围塌成空区间。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { Slice } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'

import { Fragment } from 'prosemirror-model'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import {
  pendingSuggestions,
  resolveSuggestions
} from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import { compositionPlugin } from '../../src/renderer/src/writing/editor/composition.ts'
import { recordingKey, recordingPlugin, suggestTransaction } from '../../src/renderer/src/writing/editor/recording.ts'
import { redo, undo } from '../../src/renderer/src/writing/editor/keymap.ts'

const SUGGESTION = { author: '模型', time: '2026-12-01T09:00:00Z' }

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value, marks = null) => schema.text(value, marks ?? undefined)
const para = (...content) => node('paragraph', null, content)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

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

const transact = (state, tr) => state.applyTransaction(tr).state

function recording(state) {
  return transact(
    state,
    state.tr.setMeta(recordingKey, { on: true, suggestion: SUGGESTION, openId: null, openEnd: null })
  )
}

/** Selects [from, to) and returns the state. */
function selected(state, from, to) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))
}

/** One keystroke of ⌘Z / ⌘⇧Z, through the command the keymap binds. */
function press(state, command) {
  let applied = null
  const handled = command(state, (tr) => {
    applied = tr
  })
  assert.ok(handled && applied, 'the key had a step to take')
  return transact(state, applied)
}

/** Type over a selection, the way the browser hands it to the editor. */
function typeOver(state, replacement, from, to) {
  const ready = selected(state, from, to)
  return transact(ready, ready.tr.insertText(replacement, from, to))
}

const only = (state) => {
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `前置：应当只有一条建议，实际 ${found.length}`)
  return found[0]
}

// ---------------------------------------------------------------------------
// 六种形状
// ---------------------------------------------------------------------------

test('形状一：光标处纯插入仍然记成一条插入建议', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  state = transact(selected(state, 3, 3), state.tr.insertText('补', 3, 3))
  const suggestion = only(state)
  assert.equal(suggestion.inserted, '补')
  assert.equal(suggestion.deleted, '')
})

test('形状二：选中一段直接打字 → 原句标删除、新句标插入', () => {
  let state = recording(editorState([para(text('原来的这句话要被改写。'))]))
  state = typeOver(state, '新的', 1, 7)
  const suggestion = only(state)
  assert.equal(suggestion.deleted, '原来的这句话', '原句留在页上并标了删除')
  assert.equal(suggestion.inserted, '新的')
  assert.equal(state.doc.textContent, '新的原来的这句话要被改写。', '新句在前，被划掉的原句在后')
})

test('形状三：选中后粘贴（inline 片段）同样两侧成对', () => {
  let state = recording(editorState([para(text('一二三四五六七八'))]))
  const from = 2
  const to = 6
  const ready = selected(state, from, to)
  // A paste is a ReplaceStep carrying a slice, not `insertText`.
  const paste = ready.tr.replaceRange(from, to, new Slice(Fragment.from(schema.text('甲乙')), 0, 0))
  state = transact(ready, paste)
  const suggestion = only(state)
  assert.equal(suggestion.deleted, '二三四五')
  assert.equal(suggestion.inserted, '甲乙')
})

test('形状四：选区跨过格式标记，被划的字带着原格式回来', () => {
  const bold = schema.marks.strong.create()
  let state = recording(editorState([para(text('前半'), text('加粗', [bold]), text('后半'))]))
  // The selection covers 半加粗后 (positions 2..6).
  state = typeOver(state, '改', 2, 6)
  const suggestion = only(state)
  assert.equal(suggestion.deleted, '半加粗后')
  assert.equal(suggestion.inserted, '改')
  // The struck words come back with the bold run still bold.
  const struckBold = []
  state.doc.descendants((child) => {
    if (!child.isText) return true
    if (!child.marks.some((mark) => mark.type.name === 'suggestion_delete')) return true
    struckBold.push(`${child.text}${child.marks.some((mark) => mark.type.name === 'strong') ? '(b)' : ''}`)
    return true
  })
  assert.deepEqual(struckBold, ['半', '加粗(b)', '后'], '被划的字保留了原来的加粗')
})

test('形状五：纯删除（没有插入）→ 划线留在页上，一条建议', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  // A deletion from anywhere but the keymap — a menu command, ⌘X, a programmatic
  // edit — goes through `suggestTransaction` at dispatch (see
  // `tests/writing/fixTrackDeletions.test.mjs`). The words stay on the page,
  // struck through, and it is one suggestion with nothing inserted.
  state = transact(state, suggestTransaction(state, state.tr.delete(2, 4), SUGGESTION))
  assert.equal(state.doc.textContent, '一二三四', 'nothing left the page')
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, 'one decision, not an empty mark or a crash')
  assert.equal(found[0].deleted, '二三')
  assert.equal(found[0].inserted, '')
})

test('形状六：一次动作里替换加相邻插入，两条都成对且位置正确', () => {
  let state = recording(editorState([para(text('一二三四五六'))]))
  const ready = selected(state, 1, 3)
  // One transaction, two steps: replace 一 二 with 「甲」, then add 「乙」 later.
  let tr = ready.tr.insertText('甲', 1, 3)
  tr = tr.insertText('乙', 5)
  state = transact(ready, tr)
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, '同一个动作的两步属于同一条建议')
  assert.equal(found[0].deleted, '一二')
  assert.equal(found[0].inserted, '甲乙')
})

// ---------------------------------------------------------------------------
// 光标停在新字末尾，不是划掉的原文之后
// ---------------------------------------------------------------------------

test('选中一段直接打字，接着打字：光标停在新字末尾，字续在同一条建议里', () => {
  let state = recording(editorState([para(text('原来的这句话要被改写。'))]))
  state = typeOver(state, '新', 1, 7)
  assert.equal(state.doc.textContent, '新原来的这句话要被改写。', '前置：新字在前，划掉的原句在后')
  assert.equal(state.selection.from, 2, '光标应当停在新字末尾、划掉的原文之前')

  // 浏览器把下一个字按当前光标插进来。
  state = transact(state, state.tr.insertText('的'))
  assert.equal(state.doc.textContent, '新的原来的这句话要被改写。', '新字接在新字后面，不是接在划掉的原文后面')
  const suggestion = only(state)
  assert.equal(suggestion.inserted, '新的', '接着打的字延续同一条建议')
  assert.equal(suggestion.deleted, '原来的这句话')
})

test('选中后粘贴，接着打字：字接在粘贴内容后面，仍是同一条建议', () => {
  let state = recording(editorState([para(text('一二三四五六七八'))]))
  const ready = selected(state, 2, 6)
  const pasted = ready.tr.replaceRange(2, 6, new Slice(Fragment.from(schema.text('甲乙丙')), 0, 0))
  state = transact(ready, pasted)
  assert.equal(state.selection.from, 5, '光标应当停在粘贴的内容之后、划掉的原文之前')

  state = transact(state, state.tr.insertText('丁'))
  assert.equal(state.doc.textContent, '一甲乙丙丁二三四五六七八', '字接在粘贴的内容后面')
  const suggestion = only(state)
  assert.equal(suggestion.inserted, '甲乙丙丁')
  assert.equal(suggestion.deleted, '二三四五')
})

// ---------------------------------------------------------------------------
// 接受 / 拒绝 / 撤销
// ---------------------------------------------------------------------------

test('全部接受：得新句，被划的原句消失', () => {
  let state = recording(editorState([para(text('原来的这句话要被改写。'))]))
  state = typeOver(state, '新的', 1, 7)
  const id = only(state).id
  state = transact(state, resolveSuggestions(state, [id], 'accept'))
  assert.equal(state.doc.textContent, '新的要被改写。')
  assert.deepEqual(pendingSuggestions(state.doc), [])
})

test('全部拒绝：原句还原，新句撤掉', () => {
  let state = recording(editorState([para(text('原来的这句话要被改写。'))]))
  state = typeOver(state, '新的', 1, 7)
  const id = only(state).id
  state = transact(state, resolveSuggestions(state, [id], 'reject'))
  assert.equal(state.doc.textContent, '原来的这句话要被改写。')
  assert.deepEqual(pendingSuggestions(state.doc), [])
})

test('撤销一次：回到替换之前的文档，不留划掉的残字', () => {
  const before = recording(editorState([para(text('原来的这句话要被改写。'))]))
  let state = typeOver(before, '新的', 1, 7)
  assert.equal(only(state).deleted, '原来的这句话', '前置：替换已经成了一条建议')
  state = press(state, undo)
  assert.equal(state.doc.textContent, '原来的这句话要被改写。')
  assert.deepEqual(pendingSuggestions(state.doc), [], '没有残留的建议标记')
  assert.deepEqual(state.doc.toJSON(), before.doc.toJSON(), '文档与替换之前逐字相同')
  // And ⌘⇧Z puts the suggestion back as it was.
  state = press(state, redo)
  assert.equal(only(state).deleted, '原来的这句话')
})
