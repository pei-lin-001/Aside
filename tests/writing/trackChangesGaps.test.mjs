/**
 * 修订模式漏记：哪些删除走不到 `extendDeletion`，于是字真的没了。
 *
 * 我们的修订只有两个入口：`recording.ts` 的 `appendTransaction`（只给插入打标记，
 * 纯删除的 step 被 `step.slice.size === 0` 直接跳过）和 keymap 拦下的
 * Backspace/Delete（`commands.extendDeletion`）。凡是既不走这两个键、又只由
 * 「一个 slice 为空的 ReplaceStep」表达的删除，修订开着也会把字删掉、不留划线。
 *
 * 每条用例都从用户真实的那条路进来（ProseMirror 视图 dispatch 的事务形状、
 * 工具栏命令、输入法合成），断言同一件事：修订开着时，被删的东西仍然在文档里、
 * 带着 suggestion_delete。现在会失败的标 `todo`，让全量单测保持绿。
 *
 * 参考（读了实现和测试）：
 * - ~/Dev/aside-refs/handlewithcarecollective_prosemirror-suggest-changes/src/withSuggestChanges.ts
 *   —— 在 dispatch 里改写每个事务的每一个 step；
 * - 同仓库 src/replaceStep.ts —— 删除改成 addMark(deletion)、跨块补块边界标记、
 *   整块删除用 nodeMark；
 * - ~/Dev/aside-refs/Atypon-OpenSource_manuscripts-track-changes-plugin/src/tracking/steps-trackers/trackReplaceStep.ts
 *   —— 把 step 反转成「删除的逆操作」，节点删除走 dataTracked 属性。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { Fragment, Slice } from 'prosemirror-model'
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { deleteTableCommand, pendingSuggestions } from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import {
  beginComposition,
  compositionPlugin,
  finishComposition
} from '../../src/renderer/src/writing/editor/composition.ts'
import { recordingKey, recordingPlugin, suggestTransaction } from '../../src/renderer/src/writing/editor/recording.ts'
import { manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { figureAt } from '../../src/renderer/src/writing/editor/image/figure.ts'

const SUGGESTION = { author: '模型', time: '2026-12-01T09:00:00Z' }

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value, marks = null) => schema.text(value, marks ?? undefined)
const para = (...content) => node('paragraph', null, content)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

function editorState(children) {
  return EditorState.create({
    doc: docOf(children),
    plugins: [
      compositionPlugin(),
      history(),
      suggestionHistoryPlugin(),
      recordingPlugin({ on: false, author: SUGGESTION.author, time: SUGGESTION.time })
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

const selected = (state, from, to) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))

/** Dispatches `tr` the way the editor's `dispatchTransaction` does. */
const dispatch = (state, tr) => transact(state, suggestTransaction(state, tr, SUGGESTION))

/** The document's text as it reads on the page, struck-through runs included. */
const pageText = (state) => state.doc.textContent

/** What the review side sees: how much is struck through, and how much is new. */
function marked(state) {
  const found = pendingSuggestions(state.doc)
  return {
    deleted: found.map((entry) => entry.deleted).join(''),
    inserted: found.map((entry) => entry.inserted).join('')
  }
}

/** The one suggestion the page should hold, or a readable failure. */
function only(state) {
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `应当只有一条建议，实际 ${found.length}`)
  return found[0]
}

const struckTexts = (state) => {
  const struck = []
  state.doc.descendants((child) => {
    if (child.isText && child.marks.some((mark) => mark.type.name === 'suggestion_delete')) {
      struck.push(child.text)
    }
    return true
  })
  return struck
}

/** Presses a key on the real keymap handler, with recording on. */
function pressKey(state, key, composing = false) {
  const binding = manuscriptKeymap(schema, {
    isRecording: () => true,
    suggestion: () => SUGGESTION
  })
  let applied = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state, dispatch: (tr) => (applied = tr), composing },
    { key, preventDefault() {} }
  )
  return { handled, state: handled && applied ? transact(state, applied) : state }
}

// ---------------------------------------------------------------------------
// 1. ⌘X 剪切（同一个事务也是「剪切」菜单行的 execCommand('cut') 路径）
// ---------------------------------------------------------------------------

// prosemirror-view 的 cut 处理（node_modules/prosemirror-view/src/input.ts:761）
// 发出的就是这个事务：deleteSelection + uiEvent 'cut'，没有 meta 能让我们认出它。
test('⌘X 剪切：被剪走的字留在页上并标删除', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  state = selected(state, 2, 4)
  state = dispatch(state, state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'))

  assert.equal(pageText(state), '一二三四', '剪走的「二三」还在页上')
  assert.equal(only(state).deleted, '二三')
  assert.equal(only(state).inserted, '')
})

// ---------------------------------------------------------------------------
// 2. 拖动选中的文字挪位置（drop，移动而不是复制）
// ---------------------------------------------------------------------------

// prosemirror-view 的 handleDrop（input.ts:902-928）：move 时先 deleteSelection，
// 再把同一个 slice 插到落点，最后一个事务、uiEvent 'drop'。
test('拖动挪位：原处的字标删除、落点的字标插入', () => {
  let state = recording(editorState([para(text('一二三四五六'))]))
  const moved = new Slice(Fragment.from(schema.text('二三')), 0, 0)
  // 选中「二三」，拖到段尾（原文位置 6）松开。
  const ready = selected(state, 2, 4)
  let tr = ready.tr.deleteSelection()
  const drop = tr.mapping.map(6)
  tr = tr.replaceRange(drop, drop, moved)
  state = dispatch(ready, tr.setSelection(TextSelection.create(tr.doc, drop + 2)).setMeta('uiEvent', 'drop'))

  assert.ok(pageText(state).includes('二三'), '被挪走的「二三」还留在原处')
  assert.equal(marked(state).deleted, '二三', '原处划掉')
  assert.equal(marked(state).inserted, '二三', '落点标为插入')
})

// ---------------------------------------------------------------------------
// 3. 选区跨段落：打字 / 粘贴
// ---------------------------------------------------------------------------

test('选区跨过段落边界后直接打字：两侧都被记下', () => {
  let state = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  // 从第一段第 3 个字到第二段第 1 个字：删掉「三」、段界、「四」。
  const ready = selected(state, 3, 7)
  state = dispatch(ready, ready.tr.insertText('甲', 3, 7))

  assert.ok(pageText(state).includes('三'), '第一段被删的字留在页上')
  assert.ok(pageText(state).includes('四'), '第二段被删的字留在页上')
  assert.equal(only(state).deleted, '三四')
  assert.equal(only(state).inserted, '甲')
})

test('选区跨过段落边界后粘贴：两侧都被记下', () => {
  let state = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const ready = selected(state, 3, 7)
  const pasted = new Slice(Fragment.from(schema.text('甲乙')), 0, 0)
  state = dispatch(ready, ready.tr.replaceRange(3, 7, pasted))

  assert.ok(pageText(state).includes('三') && pageText(state).includes('四'), '被覆盖的字留在页上')
  assert.equal(only(state).deleted, '三四')
  assert.equal(only(state).inserted, '甲乙')
})

// ---------------------------------------------------------------------------
// 3b. 表格里在段首换行前先删选区（keymap.ts 的 splitBeforeBlock）
// ---------------------------------------------------------------------------

test('表格里在段首换行：被删的选区留在页上并标删除', () => {
  const cell = (value) => node('table_cell', null, [para(text(value))])
  const tableBlock = node('table_block', null, [
    node('table_caption', null, [text('表一')]),
    node('table', null, [node('table_row', null, [cell('甲乙丙')])])
  ])
  let state = recording(editorState([tableBlock]))
  let caret = -1
  state.doc.descendants((child, pos) => {
    if (caret < 0 && child.isTextblock && child.textContent === '甲乙丙') caret = pos + 1
    return true
  })
  // `splitBeforeBlock` 只在选区从块首开始时才先删选区。
  state = selected(state, caret, caret + 1)
  const binding = manuscriptKeymap(schema, { isRecording: () => true, suggestion: () => SUGGESTION })
  let applied = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state, dispatch: (tr) => (applied = tr), composing: false },
    { key: 'Enter', preventDefault() {} }
  )
  assert.equal(handled, true, 'keymap 接管了 Enter')
  state = dispatch(state, applied)

  assert.equal(pageText(state), '表一甲乙丙', '被选中的「甲」留在页上')
  assert.deepEqual(struckTexts(state), ['甲'])
  assert.equal(only(state).deleted, '甲')
})

// ---------------------------------------------------------------------------
// 4. 整块删除：图、表、公式
// ---------------------------------------------------------------------------

const picture = () =>
  node('figure', null, [
    node('image', { src: 'a.png', alt: '图', width: 40, height: 20 }),
    node('figure_caption', null, [text('图一')])
  ])

// 图片的「删除图」菜单行：image/actions.ts:68 的 deleteFigure 就是这一句。
test('删除整张图（菜单 删除图）：图留在页上并标删除', { todo: '漏记：整块 tr.delete 不留任何标记' }, () => {
  let state = recording(editorState([picture(), para(text('正文'))]))
  const range = figureAt(state.doc, 1)
  assert.ok(range, '前置：找到了图的范围')
  state = transact(state, state.tr.delete(range.from, range.to).scrollIntoView())

  assert.equal(state.doc.childCount, 2, '段落之外还有一张图')
  assert.equal(state.doc.child(0).type.name, 'figure', '图还在文档里')
  assert.equal(only(state).deleted, '图一')
})

// 表格的工具栏命令：commands.ts:916 deleteTableBlock 直接 tr.delete 整个块。
test('删除整个表格（工具栏 删除表格）：表留在页上并标删除', { todo: '漏记：整块 tr.delete 不留任何标记' }, () => {
  const cell = (value) => node('table_cell', null, [para(text(value))])
  const tableBlock = node('table_block', null, [
    node('table_caption', null, [text('表一')]),
    node('table', null, [node('table_row', null, [cell('甲'), cell('乙')])])
  ])
  let state = recording(editorState([tableBlock, para(text('正文'))]))
  // 光标放进表格第一格（表格里第一个段落的第一字符之后）。
  let caret = -1
  state.doc.descendants((child, pos) => {
    if (caret < 0 && child.isTextblock && child.textContent === '甲') caret = pos + 1
    return true
  })
  assert.ok(caret > 0, '前置：找到了表格里的段落')
  state = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(caret))))
  let applied = null
  assert.equal(deleteTableCommand(state, (tr) => (applied = tr)), true, '前置：命令接管了这次删除')
  state = transact(state, applied)

  assert.equal(state.doc.childCount, 2, '段落之外还有一个表格块')
  assert.equal(state.doc.child(0).type.name, 'table_block', '表还在文档里')
  assert.equal(only(state).deleted, '表一甲乙')
})

// 选中整个公式块（NodeSelection）后按 Delete：keymap 把 non-empty 选区交给
// extendDeletion → markDeleted，而 mark 只能落在行内内容上，原子块没有可标的字。
test('选中整个公式块按 Delete：公式块整块记成删除', { todo: '漏记：mark 标不到原子块，键位什么也没删' }, () => {
  let state = recording(editorState([para(text('前')), node('math_display', { latex: 'x^2' }), para(text('后'))]))
  const at = state.doc.child(0).nodeSize
  state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, at)))
  const pressed = pressKey(state, 'Delete')
  state = pressed.state

  // 原子块没有可加 mark 的字，整块删除只能靠节点级标记表达；无论走哪条路，
  // 评审侧都必须看得到这件事。
  assert.equal(pendingSuggestions(state.doc).length, 1, '整块删除要能被评审侧看到')
})

// ---------------------------------------------------------------------------
// 5. 输入法替换选区（已留痕，作为对照）
// ---------------------------------------------------------------------------

test('输入法替换选区：原字留在页上并标删除，是一次建议', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  state = selected(state, 2, 4)
  state = transact(state, beginComposition(state))
  // 输入法用一个替换事务把选区的字换掉。
  state = transact(state, state.tr.insertText('甲乙', 2, 4).setMeta('uiEvent', 'input'))
  state = transact(state, finishComposition(state, SUGGESTION))

  assert.ok(pageText(state).includes('二三'), '被输入法替换掉的字还在页上')
  assert.deepEqual(struckTexts(state), ['二三'])
  assert.equal(only(state).deleted, '二三')
  assert.equal(only(state).inserted, '甲乙')
})

test('Backspace 一个字（对照，已留痕）：字留在页上并标删除', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
  const pressed = pressKey(state, 'Backspace')
  assert.equal(pressed.handled, true, 'keymap 接管了 Backspace')
  state = pressed.state

  assert.equal(pageText(state), '一二三四')
  assert.equal(only(state).deleted, '二')
})
