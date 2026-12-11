/**
 * 整块删除的修订：图、表、公式块留在页上并标成删除。
 *
 * 块的修正是**节点级标记**（照 prosemirror-suggest-changes 的 addNodeMark 与
 * 它的 schema 写法，MIT）：复用的还是 `suggestion_delete` / `suggestion_insert`
 * 两个 mark，只是挂在块节点上。文字照旧挂行内 mark，同一个事务共用一个 id。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { NodeSelection } from 'prosemirror-state'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { migrateDocument, migrateDocJson } from '../../src/shared/writing/schema/json.ts'
import { buildPlan } from '../../src/main/writing/export/plan.ts'
import {
  deleteTableCommand,
  extendDeletion,
  pendingSuggestions,
  resolveSuggestions
} from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import { compositionPlugin } from '../../src/renderer/src/writing/editor/composition.ts'
import { recordingKey, recordingPlugin, suggestTransaction } from '../../src/renderer/src/writing/editor/recording.ts'
import { undo } from '../../src/renderer/src/writing/editor/keymap.ts'

const SUGGESTION = { author: '模型', time: '2026-12-01T09:00:00Z' }

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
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
const recording = (state) =>
  transact(state, state.tr.setMeta(recordingKey, { on: true, suggestion: SUGGESTION, openId: null, openEnd: null }))
const dispatch = (state, tr) => transact(state, suggestTransaction(state, tr, SUGGESTION))

const picture = () =>
  node('figure', null, [
    node('image', { src: 'a.png', alt: '图', width: 40, height: 20 }),
    node('figure_caption', null, [text('图一')])
  ])
const tableBlock = () =>
  node('table_block', null, [
    node('table_caption', null, [text('表一')]),
    node('table', null, [node('table_row', null, [node('table_cell', null, [para(text('甲'))])])])
  ])
const formula = () => node('math_display', { latex: 'x^2' })

const only = (state) => {
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `应当只有一条建议，实际 ${found.length}`)
  return found[0]
}
const decided = (state, decision) => {
  const found = only(state)
  return transact(state, resolveSuggestions(state, [found.id], decision))
}
const kinds = (state) => state.doc.content.content.map((child) => child.type.name)

/** Presses Delete on a node selection — the call keymap.ts makes for an atom. */
function pressDeleteOnAtom(state, pos) {
  const ready = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, pos)))
  const tr = extendDeletion(ready, SUGGESTION, 'forward')
  assert.ok(tr, 'Delete 被接管了')
  return transact(ready, tr)
}

// ---------------------------------------------------------------------------
// 每种块：接受、拒绝
// ---------------------------------------------------------------------------

for (const [name, block, gone] of [
  ['图', picture(), 'paragraph'],
  ['表', tableBlock(), 'paragraph'],
  ['公式块', formula(), 'paragraph']
]) {
  test(`删${name}：接受后块消失，文档仍合法`, () => {
    let state = recording(editorState([block, para(text('正文'))]))
    state = pressDeleteOnAtom(state, 0)
    assert.equal(state.doc.childCount, 2, `前置：${name}还在页上`)
    assert.equal(only(state).deleted.startsWith('['), true, '审阅侧读到块的名字')

    state = decided(state, 'accept')
    assert.deepEqual(kinds(state), [gone], `接受后${name}没了`)
    assert.deepEqual(pendingSuggestions(state.doc), [])
    // The document the schema wants: one textblock, and it can be written out.
    assert.doesNotThrow(() => state.doc.toJSON())
  })

  test(`删${name}：拒绝后块原样回来`, () => {
    const before = recording(editorState([block, para(text('正文'))]))
    let state = pressDeleteOnAtom(before, 0)
    assert.equal(only(state).deleted.startsWith('['), true)
    state = decided(state, 'reject')
    assert.deepEqual(state.doc.toJSON(), before.doc.toJSON(), '与操作前逐字相同')
    assert.deepEqual(pendingSuggestions(state.doc), [])
  })
}

// ---------------------------------------------------------------------------
// 入口：菜单/工具栏的整块 tr.delete 与 NodeSelection 的 Delete
// ---------------------------------------------------------------------------

test('菜单删图（tr.delete 整块）：图留在页上，节点上带删除标记', () => {
  let state = recording(editorState([picture(), para(text('正文'))]))
  state = dispatch(state, state.tr.delete(0, state.doc.child(0).nodeSize))
  assert.equal(state.doc.childCount, 2, '图还在')
  const figure = state.doc.child(0)
  assert.deepEqual(figure.marks.map((mark) => mark.type.name), ['suggestion_delete'], '标记在节点上')
  assert.equal(only(state).deleted, '[图] 图一')
})

test('工具栏删表（deleteTableCommand）：表留在页上，节点上带删除标记', () => {
  let state = recording(editorState([tableBlock(), para(text('正文'))]))
  let caret = -1
  state.doc.descendants((child, pos) => {
    if (caret < 0 && child.isTextblock && child.textContent === '甲') caret = pos + 1
    return true
  })
  state = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(caret))))
  let applied = null
  assert.equal(deleteTableCommand(state, (tr) => (applied = tr)), true)
  state = dispatch(state, applied)
  assert.equal(state.doc.child(0).type.name, 'table_block', '表还在')
  assert.deepEqual(state.doc.child(0).marks.map((mark) => mark.type.name), ['suggestion_delete'])
  assert.equal(only(state).deleted, '[表] 表一')
})

// ---------------------------------------------------------------------------
// 同一个事务里的文字与块共用一个 id
// ---------------------------------------------------------------------------

test('一个事务里删一个图加一段文字：同一条建议、一个 id', () => {
  let state = recording(editorState([picture(), para(text('一二三四'))]))
  // 从图的位置一直删到第二段中间：图整块 + 「一二」。
  state = dispatch(state, state.tr.delete(0, state.doc.child(0).nodeSize + 3))
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, '一条建议')
  assert.ok(found[0].deleted.includes('图一'), `被删的文字也在里面：${found[0].deleted}`)
  assert.ok(found[0].deleted.includes('一二'))
  const ids = new Set()
  state.doc.descendants((child) => {
    for (const mark of child.marks) if (mark.type.name === 'suggestion_delete') ids.add(String(mark.attrs.id))
    return true
  })
  assert.equal(ids.size, 1, '块与文字共用一个 id')
})

// ---------------------------------------------------------------------------
// 叶子块（公式、分页、目录）也在被整段删除的范围内
// ---------------------------------------------------------------------------

test('一段跨过公式块的删除：公式块留在页上并标删除，接受后消失、文字都在', () => {
  const make = () => recording(editorState([para(text('一二')), formula(), para(text('三四'))]))
  const before = make()
  // 从第一段末尾删到第二段里面：中间的公式块被整个覆盖。
  const from = 3
  const to = 7
  const plainDoc = before.apply(before.tr.delete(from, to)).doc
  let state = dispatch(before, before.tr.delete(from, to))

  assert.equal(state.doc.child(1).type.name, 'math_display', '公式块还在页上')
  assert.deepEqual(state.doc.child(1).marks.map((mark) => mark.type.name), ['suggestion_delete'], '标记在节点上')
  assert.ok(only(state).deleted.includes('[公式]'), `审阅侧读到公式块的名字：${only(state).deleted}`)
  const joins = []
  state.doc.forEach((child) => {
    if (child.marks.some((mark) => mark.type.name === 'suggestion_join')) joins.push(child.type.name)
  })
  assert.deepEqual(joins, ['paragraph'], '段落标记上有一个 join，公式块上没有')

  state = transact(state, resolveSuggestions(state, [only(state).id], 'accept'))
  assert.deepEqual(kinds(state), ['paragraph'], '接受后公式块没了')
  assert.equal(state.doc.textContent, plainDoc.textContent, '文字与不修订时相同')
})

test('跨过目录的整块删除：目录留在页上并标删除', () => {
  let state = recording(editorState([node('title', null, [text('题目')]), node('toc'), para(text('正文'))]))
  state = dispatch(state, state.tr.delete(4, 5))
  assert.equal(state.doc.child(1).type.name, 'toc', '目录还在')
  assert.deepEqual(state.doc.child(1).marks.map((mark) => mark.type.name), ['suggestion_delete'])
  assert.equal(only(state).deleted, '[目录]')

  state = transact(state, resolveSuggestions(state, [only(state).id], 'accept'))
  assert.deepEqual(kinds(state), ['title', 'paragraph'], '接受后目录没了')
})

test('跨过页分隔的删除：分页留在页上并标删除，接受后两段并成一段', () => {
  const make = () =>
    recording(
      editorState([
        node('title', null, [text('题目')]),
        para(text('一二')),
        node('page_break'),
        para(text('三四'))
      ])
    )
  const before = make()
  // 从第一段末尾到第二段第一个字之后：分页被整个覆盖，两段各删掉一点。
  const from = 8
  const to = 12
  const plainDoc = before.apply(before.tr.delete(from, to)).doc
  let state = dispatch(before, before.tr.delete(from, to))

  assert.equal(state.doc.child(2).type.name, 'page_break', '分页还在页上')
  assert.deepEqual(state.doc.child(2).marks.map((mark) => mark.type.name), ['suggestion_delete'])
  assert.ok(only(state).deleted.includes('[分页]'), `审阅侧读到分页的名字：${only(state).deleted}`)

  state = transact(state, resolveSuggestions(state, [only(state).id], 'accept'))
  assert.equal(state.doc.textContent, plainDoc.textContent, '接受后文字与不修订时相同')
  assert.equal(
    state.doc.content.content.some((child) => child.type.name === 'page_break'),
    false,
    '分页没了'
  )
  assert.equal(
    state.doc.content.content.filter((child) => child.type.name === 'paragraph').length,
    1,
    '两段并成一段'
  )
})

test('建议模式开着时接受：决定不会被当成新的删除再记一遍', () => {
  let state = recording(editorState([picture(), para(text('正文'))]))
  state = pressDeleteOnAtom(state, 0)
  const pending = only(state)
  // 走编辑器真正的 dispatch：记录插件看到这次事务时不能再改写它。
  state = transact(state, suggestTransaction(state, resolveSuggestions(state, [pending.id], 'accept'), SUGGESTION))
  assert.deepEqual(kinds(state), ['paragraph'], '接受后图真的没了')
  assert.deepEqual(pendingSuggestions(state.doc), [])
})

test('导出计划：待定的整块删除不进非 Word 格式，Word 的待审阅计划里还在', () => {
  let state = recording(editorState([picture(), para(text('正文'))]))
  state = dispatch(state, state.tr.delete(0, state.doc.child(0).nodeSize))

  const accepted = buildPlan(state.doc, [])
  assert.deepEqual(
    accepted.blocks.map((block) => block.kind),
    ['paragraph'],
    '没决定的图不能进「全部接受」的导出'
  )
  const kept = buildPlan(state.doc, [], { keepSuggestions: true })
  assert.deepEqual(kept.blocks.map((block) => block.kind), ['figure', 'paragraph'], 'Word 的待审阅计划里图还在')
})

// ---------------------------------------------------------------------------
// 撤销、保存、空容器
// ---------------------------------------------------------------------------

test('⌘Z 一次回到操作前', () => {
  const before = recording(editorState([picture(), para(text('正文'))]))
  let state = pressDeleteOnAtom(before, 0)
  assert.equal(only(state).deleted, '[图] 图一', '前置：已经记下')
  let applied = null
  assert.ok(undo(state, (tr) => (applied = tr)))
  state = transact(state, applied)
  assert.deepEqual(state.doc.toJSON(), before.doc.toJSON(), '一次 ⌘Z 回到删图之前')
})

test('保存后读回逐字相同（节点 marks 在 JSON 里）', () => {
  let state = recording(editorState([picture(), para(text('正文'))]))
  state = dispatch(state, state.tr.delete(0, state.doc.child(0).nodeSize))
  const json = state.doc.toJSON()
  const figure = json.content[0]
  assert.deepEqual(figure.marks?.map((mark) => mark.type), ['suggestion_delete'], 'JSON 里带着节点 marks')
  const back = migrateDocument(schema.nodeFromJSON(json), schema)
  assert.deepEqual(back.toJSON(), state.doc.toJSON(), '读回逐字相同')
})

test('容器里唯一一块被接受删除后，文档仍然合法', () => {
  // 一段引用里只有一句话：把它删掉并接受，引用不能留下空壳。
  let state = recording(editorState([node('blockquote', null, [para(text('引言'))])]))
  // 删掉引言里的两个字：引用里唯一的那一块被整个划掉。
  state = dispatch(state, state.tr.delete(2, 4))
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `应当只有一条建议，实际 ${found.length}`)
  state = transact(state, resolveSuggestions(state, [found.id], 'accept'))
  assert.doesNotThrow(() => migrateDocJson(state.doc.toJSON()), '文档仍能写出')
  assert.equal(state.doc.child(0).type.name, 'blockquote', '引用还在')
  assert.equal(state.doc.child(0).childCount, 1, '引用里补回了默认块')
  assert.equal(state.doc.child(0).child(0).type.name, 'paragraph', '补的是段落')
})

test('节点上的插入标记：接受去掉标记，拒绝删掉节点', () => {
  const inserted = schema.marks.suggestion_insert.create({
    id: 'sg1',
    author: SUGGESTION.author,
    time: SUGGESTION.time
  })
  const marked = node('figure', null, [
    node('image', { src: 'a.png', alt: '图', width: 40, height: 20 }),
    node('figure_caption', null, [text('图一')])
  ]).mark([inserted])
  const base = recording(editorState([marked, para(text('正文'))]))

  const rejected = transact(base, resolveSuggestions(base, ['sg1'], 'reject'))
  assert.deepEqual(kinds(rejected), ['paragraph'], '拒绝后插入的图没了')

  const accepted = transact(base, resolveSuggestions(base, ['sg1'], 'accept'))
  assert.deepEqual(kinds(accepted), ['figure', 'paragraph'], '接受后图留下')
  assert.deepEqual(accepted.doc.child(0).marks.map((mark) => mark.type.name), [], '插入标记去掉了')
})
