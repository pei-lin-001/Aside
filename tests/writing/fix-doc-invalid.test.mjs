/**
 * 审计 doc#4：打不开「存不进去的文稿」这条路。
 *
 * `status === 'invalid'` 的文稿（schema 不合法）以前会被建成可编辑的页面，而
 * `saveManuscript` 对它是每次保存都抛错——读者在这页上打的字永远写不进磁盘。
 * 现在它以只读打开：能看到内容和问题清单，但键入、粘贴、工具条命令都改不了文档。
 *
 * 状态级：不建窗口、不要 DOM。`readOnlyPlugin` 的 `filterTransaction` 就是编辑器
 * 挂到 state 上的那一个，`editableFor` 就是 ManuscriptView 传给编辑器的那个判断。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { editableFor, readOnlyPlugin } from '../../src/renderer/src/writing/editor/api.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

function stateOf(readOnly) {
  return EditorState.create({
    doc: docOf([para('读者的正文')]),
    plugins: readOnly ? [readOnlyPlugin()] : []
  })
}

test('只有 invalid 是只读的，其余状态不变', () => {
  assert.equal(editableFor('invalid'), false, '存不进去的文稿不给编辑')
  assert.equal(editableFor('ready'), true, '正常文稿照旧可编辑')
  assert.equal(editableFor('missing'), true, '没有编辑器的状态不受影响')
  assert.equal(editableFor('version'), true)
})

test('前置：同一个插入在不带只读插件的 state 上会落地', () => {
  const state = stateOf(false)
  const after = state.applyTransaction(state.tr.insertText('X', 1)).state
  assert.equal(after.doc.textContent, 'X读者的正文')
})

test('只读页面：一次会改文档的事务被挡掉，文档逐字不变', () => {
  const state = stateOf(true)
  const result = state.applyTransaction(state.tr.insertText('X', 1))
  assert.equal(result.transactions.length, 0, '事务没有被应用')
  assert.deepEqual(result.state.doc.toJSON(), state.doc.toJSON(), '文档没有变化')
})

test('只读页面：工具条那条路径（dispatch 一个会改文档的命令）同样被挡掉', () => {
  const state = stateOf(true)
  // What a bar button does: dispatch a transaction that changes the document.
  const tr = state.tr.delete(1, 3)
  const result = state.applyTransaction(tr)
  assert.equal(result.transactions.length, 0)
  assert.equal(result.state.doc.textContent, '读者的正文')
})

test('只读页面：移动光标、选中文字仍然可以（只是改不了文档）', () => {
  const state = stateOf(true)
  const moved = state.applyTransaction(
    state.tr.setSelection(TextSelection.create(state.doc, 3))
  )
  assert.equal(moved.transactions.length, 1, '选区事务照常应用')
  assert.equal(moved.state.selection.from, 3)
})
