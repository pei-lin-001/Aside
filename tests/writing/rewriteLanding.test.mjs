/**
 * Landing a rewrite: where the proposal lands, what "accept all" leaves, and how
 * much of it one ⌘Z takes back.
 *
 * The reader's report from the second walkthrough: after 全部接受 the paragraph
 * read "…现有方法。现有方法。", ⌘Z left the old and new wording interleaved, and
 * the chip still said 4 处建议 while 审阅 said none. The chain here is exactly
 * the one the view runs — `parseModelFragment` → `planRange` → `planRewrite` →
 * `landSteps` → `resolveSuggestions` — so each step is a real assertion.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { parseModelFragment, planRewrite } from '../../src/shared/writing/rewrite/index.ts'
import {
  pendingSuggestions,
  resolveSuggestion,
  resolveSuggestions
} from '../../src/renderer/src/writing/editor/commands.ts'
import { suggestionHistoryPlugin } from '../../src/renderer/src/writing/editor/history.ts'
import { undo } from '../../src/renderer/src/writing/editor/keymap.ts'
import { landSteps, planRange } from '../../src/renderer/src/writing/rewriteLanding.ts'

const OPTIONS = { author: '模型', time: '2026-12-02T09:00:00.000Z' }
const PARA = '本文提出了一种新的方法用于目标检测，实验在三个数据集上进行，结果优于现有方法。'
const REPLY = '本文提出了一种改进的方法用于目标检测，实验在四个数据集上完成，结果优于现有方法。'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)

function docOf(...children) {
  return node('doc', { lang: 'zh', headingNumbering: true }, children)
}

/** The walker's draft: title, a heading, the paragraph, and one more below it. */
function document() {
  return docOf(
    node('title', null, [text('开题报告')]),
    node('heading', { level: 1, id: 'h1', numbered: true }, [text('研究内容')]),
    node('paragraph', null, [text(PARA)]),
    node('paragraph', null, [text('第二段说明实验设置与评价指标。')])
  )
}

/** A document position inside child `index`, `offset` characters into it. */
function positionIn(doc, index, offset = 0) {
  let pos = 0
  for (let before = 0; before < index; before += 1) pos += doc.child(before).nodeSize
  return pos + 1 + offset
}

function stateAt(doc, from, to = from) {
  const base = EditorState.create({ doc, plugins: [history(), suggestionHistoryPlugin()] })
  return base.apply(base.tr.setSelection(TextSelection.create(doc, from, to)))
}

/** The view's chain: the model's reply, planned against a range, landed. */
function land(state, reply, from, to) {
  const parsed = parseModelFragment(reply, { doc: state.doc, references: [] })
  const range = planRange(state.doc, { from, to }, parsed.blocks)
  const steps = planRewrite(state.doc, range, parsed.blocks)
  const landing = landSteps(state, steps, OPTIONS)
  return { range, state: state.apply(landing.transaction), count: landing.count }
}

/** The proposal both other tests start from: the whole paragraph rewritten. */
function proposed(state, doc, reply = REPLY) {
  const from = positionIn(doc, 2)
  const to = positionIn(doc, 2, PARA.length)
  return land(state, reply, from, to)
}

test('a reply that rewrote the passage covers the whole paragraph it sits in', () => {
  const doc = document()
  const from = positionIn(doc, 2, Math.round(PARA.length * 0.02))
  const to = positionIn(doc, 2, Math.round(PARA.length * 0.97))
  const parsed = parseModelFragment(REPLY, { doc, references: [] })
  const range = planRange(doc, { from, to }, parsed.blocks)
  assert.deepEqual(range, {
    from: positionIn(doc, 2),
    to: positionIn(doc, 2, PARA.length)
  })
})

test('accept all leaves exactly the text accepting one by one leaves', () => {
  const doc = document()
  const state = stateAt(doc, positionIn(doc, 2), positionIn(doc, 2, PARA.length))
  const landed = proposed(state, doc)
  assert.ok(landed.count > 0, 'the reply did not land')

  const ids = pendingSuggestions(landed.state.doc).map((suggestion) => suggestion.id)
  assert.equal(ids.length, 3, 'the three changed runs did not become three suggestions')
  // A proposal changes nothing on its own: the three runs the reply rewrote are
  // still in the document, struck through rather than replaced.
  assert.deepEqual(
    pendingSuggestions(landed.state.doc).map((item) => item.deleted).sort(),
    ['三', '新', '进行'].sort()
  )

  const all = landed.state.apply(resolveSuggestions(landed.state, ids, 'accept'))
  assert.equal(all.doc.child(2).textContent, REPLY, 'accept all duplicated or dropped text')

  // One id at a time, in the same order the batch used.
  let one = landed.state
  for (const id of ids) one = one.apply(resolveSuggestion(one, id, 'accept'))
  assert.equal(one.doc.child(2).textContent, all.doc.child(2).textContent, 'the batch and the single decisions disagree')

  const rejected = landed.state.apply(resolveSuggestions(landed.state, ids, 'reject'))
  assert.equal(rejected.doc.child(2).textContent, PARA, 'reject all did not restore the paragraph')
})

test('a passage selected short of the last sentence still lands on the paragraph', () => {
  // The walkthrough's own selection: the first line of a paragraph that wraps,
  // with the reply rewriting the whole paragraph. Planning the reply over the
  // passage would insert its last sentence beside the one already there.
  const doc = document()
  const from = positionIn(doc, 2)
  const to = positionIn(doc, 2, PARA.indexOf('结果优于'))
  const state = stateAt(doc, from, to)

  const parsed = parseModelFragment(REPLY, { doc, references: [] })
  const range = planRange(doc, { from, to }, parsed.blocks)
  assert.deepEqual(range, { from, to: positionIn(doc, 2, PARA.length) }, '没有扩到整段')

  const landing = landSteps(state, planRewrite(doc, range, parsed.blocks), OPTIONS)
  const next = state.apply(landing.transaction)
  const ids = pendingSuggestions(next.doc).map((suggestion) => suggestion.id)
  assert.equal(next.apply(resolveSuggestions(next, ids, 'accept')).doc.child(2).textContent, REPLY)
  assert.equal(next.apply(resolveSuggestions(next, ids, 'reject')).doc.child(2).textContent, PARA)
})

test('a passage that stops a sentence short still lands on the paragraph', () => {
  // The other shape the walkthrough found: the drag ends inside the last sentence,
  // so the five characters that are left are also the reply's last five. Planned
  // over the passage they would be added beside themselves.
  const doc = document()
  const from = positionIn(doc, 2)
  const to = positionIn(doc, 2, PARA.length - '现有方法。'.length)
  const state = stateAt(doc, from, to)

  const parsed = parseModelFragment(REPLY, { doc, references: [] })
  const range = planRange(doc, { from, to }, parsed.blocks)
  assert.deepEqual(range, { from, to: positionIn(doc, 2, PARA.length) })

  const landing = landSteps(state, planRewrite(doc, range, parsed.blocks), OPTIONS)
  const next = state.apply(landing.transaction)
  const ids = pendingSuggestions(next.doc).map((suggestion) => suggestion.id)
  assert.equal(next.apply(resolveSuggestions(next, ids, 'accept')).doc.child(2).textContent, REPLY)
})

test('one ⌘Z takes the whole decision back', () => {
  const doc = document()
  const state = stateAt(doc, positionIn(doc, 2), positionIn(doc, 2, PARA.length))
  const landed = proposed(state, doc)
  const ids = pendingSuggestions(landed.state.doc).map((suggestion) => suggestion.id)
  const accepted = landed.state.apply(resolveSuggestions(landed.state, ids, 'accept'))
  assert.equal(accepted.doc.child(2).textContent, REPLY)

  let transaction = null
  undo(accepted, (tr) => (transaction = tr))
  assert.ok(transaction, '⌘Z was not handled')
  const back = accepted.apply(transaction)
  // The complete state before the decision: the proposal, with both sides of
  // every suggestion still marked, which is what the page shows as struck and
  // added text.
  const pending = pendingSuggestions(back.doc)
  assert.equal(pending.length, ids.length, '⌘Z lost part of the proposal')
  assert.deepEqual(pending.map((p) => p.deleted).sort(), ['三', '新', '进行'].sort())
  assert.deepEqual(pending.map((p) => p.inserted).sort(), ['完成', '四', '改进'].sort())
})

test('nothing is pending after accepting everything', () => {
  const doc = document()
  const state = stateAt(doc, positionIn(doc, 2), positionIn(doc, 2, PARA.length))
  const landed = proposed(state, doc)
  const ids = pendingSuggestions(landed.state.doc).map((suggestion) => suggestion.id)
  const accepted = landed.state.apply(resolveSuggestions(landed.state, ids, 'accept'))
  assert.equal(pendingSuggestions(accepted.doc).length, 0)
})

test('改写跨出标题时，落地后整篇只有第一个节点是 title', () => {
  const doc = document()
  const title = doc.child(0)
  const from = positionIn(doc, 0, 1)
  const to = positionIn(doc, 3, 4)

  const landed = land(stateAt(doc, from, to), REPLY, from, to)
  const next = landed.state.doc

  // The title took no part: it is still the manuscript's name, still the first
  // node, and there is no second one anywhere in the page.
  const titles = []
  next.descendants((child, pos) => {
    if (child.type.name !== 'title') return true
    titles.push(pos)
    return false
  })
  assert.deepEqual(titles, [0], `the page holds titles at ${JSON.stringify(titles)}`)
  assert.equal(next.child(0).textContent, title.textContent, 'the title was rewritten')
  assert.equal(next.child(0).type.name, 'title')
  assert.equal(next.child(0).toJSON().attrs.align, title.toJSON().attrs.align, 'the title’s alignment changed')

  // And the rewrite itself did land, in the body. Block suggestions keep the old
  // blocks and put the new ones after them, so the page grows by design.
  assert.ok(landed.count > 0, 'nothing landed')
  assert.ok(pendingSuggestions(next).length > 0, 'no suggestion was written')
})
