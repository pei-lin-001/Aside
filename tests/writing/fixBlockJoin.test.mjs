/**
 * 跨段删除：被删的段落标记（`suggestion_join`）接受后把两段并成一段。
 *
 * 形状照 prosemirror-suggest-changes 的 `blockBoundarySuggestion`（MIT）：块边界
 * 用节点标记表达，挂在两段里的**前一段**上，同一事务共用一个 id。接受时先删划线
 * 的字、再 join；拒绝时只去掉标记。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'
import { Fragment, Slice } from 'prosemirror-model'
import { strFromU8, unzipSync } from 'fflate'
import { join } from 'node:path'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { migrateDocument } from '../../src/shared/writing/schema/json.ts'
import { buildPlan, runsText } from '../../src/main/writing/export/plan.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import {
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
const selected = (state, from, to) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))

const only = (state) => {
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1, `应当只有一条建议，实际 ${found.length}`)
  return found[0]
}
const decided = (state, decision) => transact(state, resolveSuggestions(state, [only(state).id], decision))
const joinMarks = (state) => {
  const found = []
  state.doc.descendants((child, pos) => {
    const mark = child.marks.find((candidate) => candidate.type.name === 'suggestion_join')
    if (mark) found.push({ pos, id: String(mark.attrs.id) })
    return true
  })
  return found
}
const idsOnPage = (state) => {
  const ids = new Set()
  state.doc.descendants((child) => {
    for (const mark of child.marks) {
      if (String(mark.type.name).startsWith('suggestion_')) ids.add(String(mark.attrs.id))
    }
    return true
  })
  return ids
}

function pressUndo(state) {
  let applied = null
  assert.ok(undo(state, (tr) => (applied = tr)) && applied, '⌘Z 有可撤销的一步')
  return transact(state, applied)
}

// ---------------------------------------------------------------------------
// 两段、三段的跨段删除
// ---------------------------------------------------------------------------

test('两段之间删除：前一段挂 join，接受后并成一段', () => {
  const plain = (() => {
    const base = editorState([para(text('一二三')), para(text('四五六'))])
    return base.apply(base.tr.delete(3, 7)).doc
  })()

  let state = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  state = dispatch(state, state.tr.delete(3, 7))
  const joins = joinMarks(state)
  assert.equal(joins.length, 1, '一个段落标记')
  assert.ok(state.doc.childCount === 2, '前置：两段都还在')
  assert.deepEqual(idsOnPage(state).size, 1, '文字与段落标记共用一个 id')

  state = decided(state, 'accept')
  assert.equal(state.doc.childCount, 1, '两段并成一段')
  assert.deepEqual(state.doc.textContent, plain.textContent, '接受 = 不修订时直接删的结果')
  assert.deepEqual(joinMarks(state), [], '标记随文字一起走')
})

test('两段之间删除：拒绝后逐字回到原文，join 标记也去掉', () => {
  const before = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  let state = dispatch(before, before.tr.delete(3, 7))
  assert.equal(joinMarks(state).length, 1)
  state = decided(state, 'reject')
  assert.deepEqual(state.doc.toJSON(), before.doc.toJSON(), '与操作前逐字相同')
  assert.deepEqual(pendingSuggestions(state.doc), [])
})

test('跨三段删除：前两段各挂一个 join，接受后并成一段', () => {
  let state = recording(editorState([para(text('一一')), para(text('二二')), para(text('三三'))]))
  // 从第一段末尾到第三段第一个字：删掉两个段落标记。
  const from = 3
  const to = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize + 2
  state = dispatch(state, state.tr.delete(from, to))
  assert.ok(state.doc.childCount === 3, '前置：三段都还在')
  assert.equal(joinMarks(state).length, 2, '两个段落标记')

  const plain = editorState([para(text('一一')), para(text('二二')), para(text('三三'))])
  const plainDoc = plain.apply(plain.tr.delete(from, to)).doc

  state = decided(state, 'accept')
  assert.equal(state.doc.childCount, 1, '三段并成一段')
  assert.equal(state.doc.textContent, plainDoc.textContent, '接受 = 不修订时直接删的结果')
})

test('跨三段删除：拒绝后三段各在各处', () => {
  const before = recording(editorState([para(text('一一')), para(text('二二')), para(text('三三'))]))
  const to = before.doc.child(0).nodeSize + before.doc.child(1).nodeSize + 2
  let state = dispatch(before, before.tr.delete(3, to))
  state = decided(state, 'reject')
  assert.deepEqual(state.doc.toJSON(), before.doc.toJSON())
  assert.equal(state.doc.childCount, 3)
})

// ---------------------------------------------------------------------------
// 跨段打字 / 跨段粘贴
// ---------------------------------------------------------------------------

test('跨段打字：拒绝原文，接受 = 不修订时打这个字的结果，段落合并', () => {
  const make = () => recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const before = make()
  const ready = selected(before, 3, 7)
  const typing = ready.tr.insertText('甲', 3, 7)
  const plainText = typing.doc.textContent

  let state = dispatch(ready, typing)
  assert.equal(joinMarks(state).length, 1, '跨段替换也删掉了那个段落标记')
  assert.equal(only(state).inserted, '甲')
  assert.deepEqual(decided(state, 'reject').doc.toJSON(), before.doc.toJSON(), '拒绝 = 原文')

  const accepted = decided(state, 'accept')
  assert.equal(accepted.doc.childCount, 1, '接受后一段')
  assert.equal(accepted.doc.textContent, plainText, '接受 = 不修订时打这个字的结果')
})

test('跨段粘贴：接受后并成一段，文字与不修订时相同', () => {
  const make = () => recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const before = make()
  const ready = selected(before, 3, 7)
  const paste = ready.tr.replaceRange(3, 7, new Slice(Fragment.from(schema.text('甲乙')), 0, 0))
  const plainText = paste.doc.textContent

  let state = dispatch(ready, paste)
  assert.equal(only(state).inserted, '甲乙')
  assert.equal(joinMarks(state).length, 1)
  assert.deepEqual(decided(state, 'reject').doc.toJSON(), before.doc.toJSON(), '拒绝 = 原文')
  const accepted = decided(state, 'accept')
  assert.equal(accepted.doc.childCount, 1)
  assert.equal(accepted.doc.textContent, plainText)
})

test('建议模式开着时接受跨段删除：记录插件不改写决定，两段真的并起来', () => {
  const before = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  let state = dispatch(before, before.tr.delete(3, 7))
  const id = only(state).id
  state = transact(state, suggestTransaction(state, resolveSuggestions(state, [id], 'accept'), SUGGESTION))
  assert.equal(state.doc.childCount, 1, '两段并成一段')
  assert.equal(state.doc.textContent, before.apply(before.tr.delete(3, 7)).doc.textContent)
})

test('带标题的文档跨段打字：join 挂在段落上，不挂在标题或文字里', () => {
  // 标题把段落的绝对位置推后了：join 的位置必须是块的位置，而不是字的位置。
  let state = recording(
    editorState([
      node('title', null, [text('开题报告')]),
      para(text('正文第一段。')),
      para(text('正文第二段。'))
    ])
  )
  const from = 13
  const to = 16
  state = selected(state, from, to)
  state = dispatch(state, state.tr.insertText('甲', from, to))
  assert.deepEqual(
    state.doc.child(1).marks.map((mark) => mark.type.name),
    ['suggestion_join'],
    'join 在前一段的节点上'
  )
  assert.deepEqual(joinMarks(state), [{ pos: state.doc.child(0).nodeSize, id: only(state).id }])
  state = decided(state, 'accept')
  assert.equal(state.doc.childCount, 2, '标题之外只剩一段')
  assert.equal(state.doc.textContent, '开题报告正文第一段。甲文第二段。')
})

test('⌘Z 一次回到操作前：跨段删除', () => {
  const before = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  let state = dispatch(before, before.tr.delete(3, 7))
  assert.equal(joinMarks(state).length, 1, '前置：已记下段落标记')
  state = pressUndo(state)
  assert.deepEqual(state.doc.toJSON(), before.doc.toJSON(), '一次 ⌘Z 回到删之前')
})

// ---------------------------------------------------------------------------
// 保存、widget、join 不单独成条
// ---------------------------------------------------------------------------

test('保存后读回逐字相同（join 在 JSON 里）', () => {
  const base = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const state = dispatch(base, base.tr.delete(3, 7))
  const json = state.doc.toJSON()
  assert.ok(JSON.stringify(json).includes('suggestion_join'), 'JSON 里有 join')
  const back = migrateDocument(schema.nodeFromJSON(json), schema)
  assert.deepEqual(back.toJSON(), state.doc.toJSON(), '读回逐字相同')
})

test('join 不单独成条：一条建议就是那一次删除', () => {
  const base = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const state = dispatch(base, base.tr.delete(3, 7))
  const found = pendingSuggestions(state.doc)
  assert.equal(found.length, 1)
  assert.ok(found[0].deleted.includes('三四'), `被删的字都在里面：${found[0].deleted}`)
  assert.equal(joinMarks(state).length, 1)
})

test('导出计划：join 的文档不丢字，接受后的计划等于不修订时删掉的结果', () => {
  const base = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const state = dispatch(base, base.tr.delete(3, 7))
  const plain = base.apply(base.tr.delete(3, 7)).doc

  // 未决定的 Word 导出（keepSuggestions）带着两段的字与 HTML 里的 join 标记，
  // 标记不能把任何一段挤掉。
  const kept = buildPlan(state.doc, [], { keepSuggestions: true })
  assert.equal(runsText(kept.blocks.flatMap((block) => block.runs ?? [])), state.doc.textContent)

  // 其它格式是「全部接受」：与不修订时删掉同样的范围逐字相同。
  const accepted = buildPlan(state.doc, [])
  assert.equal(runsText(accepted.blocks.flatMap((block) => block.runs ?? [])), plain.textContent)
})

test('docx 导出：跨段删除待决定时两段的字都写进 document.xml', async () => {
  const base = recording(editorState([para(text('一二三')), para(text('四五六'))]))
  const state = dispatch(base, base.tr.delete(3, 7))
  const result = await buildDocx({
    doc: state.doc,
    references: [],
    assetsDir: join(import.meta.dirname, '..', 'fixtures', 'writing', 'assets'),
    baseName: 'join'
  })
  const xml = strFromU8(unzipSync(result.data)['word/document.xml'])
  // 未决定的删除在 Word 里是修订：run 会在删除的字两侧断开，字必须都写在文件里
  //（存活的是 w:t、被删的是 w:delText），不能被 join 吞掉。
  for (const value of ['一二', '三', '四', '五六']) {
    assert.ok(xml.includes(`>${value}<`), `「${value}」在 document.xml 里`)
  }
  assert.ok(/<w:del[ >]/.test(xml) && /<w:delText[ >]/.test(xml), '删除是 Word 修订')
})

// ---------------------------------------------------------------------------
// 翻自 prosemirror-suggest-changes 的用例
// ---------------------------------------------------------------------------

test('翻自 commands.test「should treat deletions across boundaries as a single deletion」', () => {
  // 两段里各有一半被删（参考实现用块边界标记 + 两侧删除标记），接受后并成一段。
  const before = recording(editorState([para(text('first paragraph')), para(text('second paragraph'))]))
  const from = 7
  const to = before.doc.child(0).nodeSize + 8
  let state = dispatch(before, before.tr.delete(from, to))
  const plainDoc = before.apply(before.tr.delete(from, to)).doc
  state = decided(state, 'accept')
  assert.equal(state.doc.childCount, 1)
  assert.equal(state.doc.textContent, plainDoc.textContent)
})

test('翻自 replaceStep「should handle replacements across blocks」：跨块替换两段各自划线并合并', () => {
  const before = recording(editorState([para(text('first paragraph')), para(text('second paragraph'))]))
  const from = 7
  const to = before.doc.child(0).nodeSize + 8
  const ready = before
  const replace = ready.tr.replaceRange(from, to, new Slice(Fragment.from(schema.text(' and only')), 0, 0))
  const plainDoc = replace.doc
  let state = dispatch(ready, replace)
  assert.equal(only(state).inserted, ' and only')
  assert.equal(joinMarks(state).length, 1)
  state = decided(state, 'accept')
  assert.equal(state.doc.childCount, 1, '两段并成一段')
  assert.equal(state.doc.textContent, plainDoc.textContent)
})

test('翻自 replaceStep「should mark deletions that only include block boundaries」：只删段落标记', () => {
  // 从第一段末尾删到第二段开头：只有段落标记，没有字。
  const before = recording(editorState([para(text('first paragraph')), para(text('second paragraph'))]))
  const at = before.doc.child(0).nodeSize
  let state = dispatch(before, before.tr.delete(at - 1, at + 1))
  assert.equal(joinMarks(state).length, 1, '一个段落标记')
  state = transact(state, resolveSuggestions(state, [joinMarks(state)[0].id], 'accept'))
  assert.equal(state.doc.childCount, 1, '接受后并成一段')
  assert.equal(state.doc.textContent, 'first paragraphsecond paragraph')
})

test('翻自 commands.test「should removed doubles spaces around deletions across boundaries」', () => {
  // 行内版本：两段之间的删除同样只留下 join，不在段落里留空格。
  const before = recording(editorState([para(text('first ')), para(text(' second'))]))
  const from = 6
  const to = before.doc.child(0).nodeSize + 1
  let state = dispatch(before, before.tr.delete(from, to))
  state = decided(state, 'accept')
  assert.equal(state.doc.childCount, 1)
  assert.equal(state.doc.textContent, 'first second')
})

test('翻自 commands.test「should apply a block deletion at the end of the doc without throwing」', () => {
  // 最后一段整块划线（这里的相邻段落边界上也有 join），接受后不留空段。
  const before = recording(editorState([para(text('first')), para(text('second'))]))
  let state = dispatch(before, before.tr.delete(7 - 1, before.doc.content.size - 0))
  const found = pendingSuggestions(state.doc)
  assert.ok(found.length >= 1)
  state = transact(state, resolveSuggestions(state, found.map((item) => item.id), 'accept'))
  assert.doesNotThrow(() => migrateDocument(schema.nodeFromJSON(state.doc.toJSON()), schema))
  assert.ok(state.doc.childCount >= 1, '文档里还有块')
})
