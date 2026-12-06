/**
 * 修订开着时，删除文字内容的操作都留下划线，不再真删。
 *
 * 入口是 `recording.ts` 的 `suggestTransaction(state, tr, options)`：dispatch 层
 * 改写事务，照 prosemirror-suggest-changes（MIT）的 `withSuggestChanges` 与
 * `replaceStep.ts`。约定沿用我们已有的：插入的字在被划掉的原文**之前**，同一个
 * 事务里的删和插共享一个 id，跨段落的字符各自划线、段界保留。
 *
 * 每条路径都按「拒绝 → 与操作前逐字相同」「接受 → 得到不修订时的结果」验证；
 * 「不修订时的结果」直接取 `tr.doc`（原始事务自己算出的文档，不经过任何插件）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { Fragment, Slice } from 'prosemirror-model'
import { EditorState, PluginKey, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { pendingSuggestions, resolveSuggestions } from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import { compositionPlugin } from '../../src/renderer/src/writing/editor/composition.ts'
import { recordingKey, recordingPlugin, suggestTransaction } from '../../src/renderer/src/writing/editor/recording.ts'
import { manuscriptKeymap, undo } from '../../src/renderer/src/writing/editor/keymap.ts'

const SUGGESTION = { author: '模型', time: '2026-12-01T09:00:00Z' }

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value, marks = null) => schema.text(value, marks ?? undefined)
const para = (...content) => node('paragraph', null, content)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)
const mark = (type, id, attrs = {}) =>
  schema.marks[type].create({ id, author: SUGGESTION.author, time: SUGGESTION.time, ...attrs })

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

const insertedTexts = (state) => {
  const inserted = []
  state.doc.descendants((child) => {
    if (child.isText && child.marks.some((mark) => mark.type.name === 'suggestion_insert')) {
      inserted.push(child.text)
    }
    return true
  })
  return inserted
}

/** The suggestion ids on the page, in document order, one entry per run. */
const idsOnPage = (state) => {
  const ids = []
  state.doc.descendants((child) => {
    if (!child.isText) return true
    for (const mark of child.marks) {
      if (mark.type.name === 'suggestion_delete' || mark.type.name === 'suggestion_insert') {
        ids.push({ id: String(mark.attrs.id), kind: mark.type.name, text: child.text })
        return true
      }
    }
    return true
  })
  return ids
}

const only = (state) => {
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `应当只有一条建议，实际 ${found.length}`)
  return found[0]
}

const accepted = (state) => transact(state, resolveSuggestions(state, [only(state).id], 'accept'))
const rejected = (state) => transact(state, resolveSuggestions(state, [only(state).id], 'reject'))

/** One ⌘Z, through the command the keymap binds. */
function pressUndo(state) {
  let applied = null
  assert.ok(undo(state, (tr) => (applied = tr)) && applied, '⌘Z 有可撤销的一步')
  return transact(state, applied)
}

/** Presses Enter on the real keymap handler, with recording on. */
function pressEnter(state) {
  const binding = manuscriptKeymap(schema, { isRecording: () => true, suggestion: () => SUGGESTION })
  let applied = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state, dispatch: (tr) => (applied = tr), composing: false },
    { key: 'Enter', preventDefault() {} }
  )
  assert.equal(handled, true, 'keymap 接管了 Enter')
  return dispatch(state, applied)
}

// ---------------------------------------------------------------------------
// 五条路径：拒绝原样还原，接受得到「不修订时」的结果
// ---------------------------------------------------------------------------

test('⌘X 剪切：字留在页上并划线，接受才真的走', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  state = selected(state, 2, 4)
  const cut = state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut')
  const before = state.doc.toJSON()
  const plain = cut.doc.textContent
  state = dispatch(state, cut)

  assert.equal(state.doc.textContent, '一二三四', '被剪的字留在页上')
  assert.deepEqual(struckTexts(state), ['二三'])
  assert.deepEqual(insertedTexts(state), [], '剪切没有插入什么')
  assert.equal(only(state).deleted, '二三')
  assert.deepEqual(rejected(state).doc.toJSON(), before, '拒绝：与操作前逐字相同')
  assert.equal(accepted(state).doc.textContent, plain, '接受：与不修订时相同')
  assert.equal(plain, '一四')
})

test('拖动挪位：原处划线、落点插入，同一条建议', () => {
  let state = recording(editorState([para(text('一二三四五六'))]))
  const ready = selected(state, 2, 4)
  let move = ready.tr.deleteSelection()
  const drop = move.mapping.map(6)
  move = move.replaceRange(drop, drop, new Slice(Fragment.from(schema.text('二三')), 0, 0))
  const plain = move.doc.textContent
  state = dispatch(ready, move.setMeta('uiEvent', 'drop'))

  assert.equal(only(state).deleted, '二三', '原处「二三」被划掉')
  assert.equal(only(state).inserted, '二三', '落点是插入，同一条建议')
  assert.deepEqual(new Set(idsOnPage(state).map((entry) => entry.id)).size, 1, '一条建议一个 id')
  assert.equal(accepted(state).doc.textContent, plain, '接受：文字挪到了落点')
  assert.equal(rejected(state).doc.textContent, '一二三四五六', '拒绝：回到原处')
})

test('选区跨段落后打字：两段各自划线，段界保留', () => {
  let state = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const ready = selected(state, 3, 7)
  const typing = ready.tr.insertText('甲', 3, 7)
  const plain = typing.doc.textContent
  state = dispatch(ready, typing)

  assert.equal(state.doc.textContent, '一二甲三四五六', '两段被删的字都留在页上')
  assert.equal(state.doc.childCount, 2, '段落边界保留，没有合并')
  assert.deepEqual(struckTexts(state), ['三', '四'])
  assert.equal(only(state).deleted, '三四')
  assert.equal(only(state).inserted, '甲')
  assert.equal(accepted(state).doc.textContent, plain, '接受：与不修订时相同')
  assert.equal(rejected(state).doc.toJSON().content.length, 2, '拒绝：仍是两段')

})

test('选区跨段落后粘贴：两段各自划线', () => {
  let state = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const ready = selected(state, 3, 7)
  const paste = ready.tr.replaceRange(3, 7, new Slice(Fragment.from(schema.text('甲乙')), 0, 0))
  const plain = paste.doc.textContent
  state = dispatch(ready, paste)

  assert.deepEqual(struckTexts(state), ['三', '四'])
  assert.equal(only(state).inserted, '甲乙')
  assert.equal(state.doc.childCount, 2, '段落边界保留')
  assert.equal(accepted(state).doc.textContent, plain)
  assert.equal(rejected(state).doc.textContent, '一二三四五六')
})

test('表格里在段首换行前先删选区：字留在页上并划线', () => {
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
  // 选区从段首开始：`splitBeforeBlock` 只在这是才先删选区。
  state = selected(state, caret, caret + 1)
  state = pressEnter(state)

  assert.equal(state.doc.textContent, '表一甲乙丙', '被选中的「甲」留在页上')
  assert.deepEqual(struckTexts(state), ['甲'])
  assert.equal(only(state).deleted, '甲')
  const cell2 = []
  state.doc.descendants((child) => {
    if (child.isTextblock) cell2.push(child.textContent)
    return true
  })
  assert.equal(cell2.at(-1), '甲乙丙', '字没有被删')
})

test('改写后继承原事务的 meta、滚动、storedMarks 与 time', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  state = selected(state, 2, 4)
  const probe = new PluginKey('probe')
  const bold = schema.marks.strong.create()
  const time = 1_700_000_000_000
  // 一条「粘贴」形状的事务：视图在 dispatch 时就是带着这些信息进来的。
  const original = state.tr
    .deleteSelection()
    .setMeta('uiEvent', 'paste')
    .setMeta('addToHistory', false)
    .setMeta(probe, { hello: 'world' })
    .setTime(time)
    .setStoredMarks([bold])
    .scrollIntoView()
  const out = suggestTransaction(state, original, SUGGESTION)

  assert.notEqual(out, original, '前置：事务被改写了')
  assert.equal(out.doc.textContent, '一二三四', '前置：字被划线留下，没有真删')
  assert.equal(out.getMeta('uiEvent'), 'paste')
  assert.equal(out.getMeta('addToHistory'), false)
  assert.deepEqual(out.getMeta(probe), { hello: 'world' })
  assert.equal(out.scrolledIntoView, true, '仍然滚到光标处')
  assert.equal(out.storedMarksSet, true)
  assert.deepEqual(out.storedMarks, [bold])
  assert.equal(out.time, time, '原来的 time 还在')
  // 我们自己的两个 meta 盖在上面。
  assert.equal(out.getMeta('suggestionSynthetic'), true)
  const record = out.getMeta(recordingKey)
  assert.equal(typeof record.openId, 'string', 'openId 是这次改写给的 id')
  assert.equal(record.openEnd, out.selection.head, 'openEnd 是改写后的光标位置')
})

// ---------------------------------------------------------------------------
// 撤销与剪贴板
// ---------------------------------------------------------------------------

test('⌘Z 一次回到操作前：剪切、跨段打字都一样', () => {
  let state = recording(editorState([para(text('一二三四'))]))
  const before = state.doc.toJSON()
  state = selected(state, 2, 4)
  state = dispatch(state, state.tr.deleteSelection().setMeta('uiEvent', 'cut'))
  assert.deepEqual(struckTexts(state), ['二三'], '前置：已经划线')
  state = pressUndo(state)
  assert.deepEqual(state.doc.toJSON(), before, '⌘Z 回到剪切之前')

  let cross = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const crossBefore = cross.doc.toJSON()
  const ready = selected(cross, 3, 7)
  cross = dispatch(cross, ready.tr.insertText('甲', 3, 7))
  assert.equal(only(cross).inserted, '甲', '前置：跨段打字记成一条建议')
  cross = pressUndo(cross)
  assert.deepEqual(cross.doc.toJSON(), crossBefore, '⌘Z 回到打字之前')
})

test('剪切：剪贴板里就是被剪的字', () => {
  // prosemirror-view 的 `serializeForClipboard` 不是公开 API，并且要一个真实的
  // `EditorView` 与 DOM：`node` 里既拿不到它，也量不到剪贴板。这里断言的是它
  // 的输入——浏览器在执行 cut 的默认动作时复制的就是选区内容，而改写后这些字
  // 一个都没离开文档，所以「浏览器复制的」与「页上被划掉的」必须是同一段字。
  let state = recording(editorState([para(text('一二三四'))]))
  state = selected(state, 2, 4)
  const copied = state.doc.textBetween(2, 4)
  const cut = state.tr.deleteSelection().setMeta('uiEvent', 'cut')
  state = dispatch(state, cut)
  assert.equal(copied, '二三')
  assert.equal(struckTexts(state).join(''), copied, '剪贴板内容 = 页上被划掉的字')
})

// ---------------------------------------------------------------------------
// 从 prosemirror-suggest-changes/src/__tests__/replaceStep.test.ts 翻过来的用例
// ---------------------------------------------------------------------------

test('翻自 replaceStep「should wrap a deletion in a mark」：纯删除只划线', () => {
  let state = recording(editorState([para(text('initial '))]))
  state = dispatch(state, state.tr.delete(5, 9))
  assert.equal(state.doc.textContent, 'initial ')
  assert.equal(only(state).deleted, 'ial ')
  assert.equal(only(state).inserted, '')
})

test('翻自 replaceStep「should wrap a replacement in marks」：两侧同一个 id，插入在前', () => {
  let state = recording(editorState([para(text('initial '))]))
  state = dispatch(state, state.tr.insertText(' new', 5, 9))
  const found = only(state)
  assert.equal(found.deleted, 'ial ')
  assert.equal(found.inserted, ' new')
  assert.equal(state.doc.textContent, 'init newial ', '新字在被划掉的原文之前')
  assert.deepEqual(
    idsOnPage(state).map((entry) => entry.kind),
    ['suggestion_insert', 'suggestion_delete']
  )
})

test('翻自 replaceStep「should map positions through previous steps」：多步事务里位置不错', () => {
  let state = recording(editorState([para(text('abcdef'))]))
  let tr = state.tr.insertText('XY', 1)
  tr = tr.delete(6, 8) // 「de」——前面插了两个字符，位置已经后移
  state = dispatch(state, tr)
  assert.equal(only(state).deleted, 'de')
  assert.equal(only(state).inserted, 'XY')
  assert.deepEqual(struckTexts(state), ['de'])
})

test('翻自 replaceStep「should join deletions that become adjacent」：相邻删除并成一个 id', () => {
  const one = [mark('suggestion_delete', 'sg1')]
  const two = [mark('suggestion_delete', 'sg2')]
  let state = recording(editorState([para(text('in', one), text('it'), text('ial ', two))]))
  // 「it」的绝对位置：段内 1+2=3 到 5。
  state = dispatch(state, state.tr.delete(3, 5))
  const ids = new Set(idsOnPage(state).map((entry) => entry.id))
  assert.equal(ids.size, 1, `相邻删除应当是同一个 id，实际 ${[...ids].join(',')}`)
  assert.equal(only(state).deleted, 'initial ')
})

test('翻自 replaceStep「…same id」：在已划掉的范围里打字，插入沿用那段删除的 id', () => {
  const struck = [mark('suggestion_delete', 'sg1')]
  let state = recording(editorState([para(text('ab'), text('cd', struck), text('ef'))]))
  // 「c」的位置是 3：在划掉的「cd」里打字。
  state = dispatch(state, state.tr.insertText('X', 3))
  const inserted = idsOnPage(state).filter((entry) => entry.kind === 'suggestion_insert')
  assert.equal(inserted.length, 1)
  assert.equal(inserted[0].id, 'sg1', '插入拿到那段删除的 id')
  assert.equal(only(state).inserted, 'X')
  assert.deepEqual(struckTexts(state), ['cd'], '被划掉的字没被新字顶掉')
})

test('改自 replaceStep.ts:95：在自己还没处理的插入建议里删字，是真删', () => {
  const inserted = [mark('suggestion_insert', 'sg1')]
  let state = recording(editorState([para(text('ab'), text('新', inserted), text('cd'))]))
  state = dispatch(state, state.tr.delete(3, 4))
  assert.equal(state.doc.textContent, 'abcd', '自己刚插入的字被真删')
  assert.deepEqual(pendingSuggestions(state.doc), [], '不留空建议')
})

test('翻自 replaceStep「should handle replacements across blocks」：跨块删除两段各自划线', () => {
  let state = recording(editorState([para(text('first paragraph')), para(text('second paragraph'))]))
  // 从第一段末尾的删除点跨到第二段第一个字。
  const from = 8 // 「first p」之后
  const to = state.doc.child(0).nodeSize + 2
  state = dispatch(state, state.tr.delete(from, to))
  assert.equal(state.doc.childCount, 2, '两段没有合并')
  assert.equal(only(state).deleted, 'aragraphs')
  assert.deepEqual(struckTexts(state), ['aragraph', 's'])
})

test('只有标记的事务不改写：extendDeletion 的那条路不被记第二次', () => {
  let state = recording(editorState([para(text('abcd'))]))
  const before = state.doc.toJSON()
  const marks = state.tr.addMark(2, 3, mark('suggestion_delete', 'sg1'))
  const after = suggestTransaction(state, marks, SUGGESTION)
  assert.equal(after, marks, '原样返回')
  assert.deepEqual(state.doc.toJSON(), before)
})
