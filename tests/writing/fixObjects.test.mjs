/**
 * The object-and-reference fixes from `docs/plan/writing-audit-objects.md`.
 *
 * State level only: real schema, real `commands`/`paste`, real numbering, no DOM
 * and no window. Each test names the audit item it pins.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { Fragment, Slice } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { AddMarkStep } from 'prosemirror-transform'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'
import { formatCitations } from '../../src/shared/writing/citations/index.ts'
import { buildDecorations, footnoteIdsPlugin } from '../../src/renderer/src/writing/editor/decorations.ts'
import { pasteTransaction } from '../../src/renderer/src/writing/editor/text/paste.ts'
import { buildPlan, footnotes as planFootnotes } from '../../src/main/writing/export/plan.ts'
import { insertFootnote } from '../../src/renderer/src/writing/editor/commands.ts'
import { imageFitPlugin } from '../../src/renderer/src/writing/editor/image/repair.ts'
import { insertCaption } from '../../src/renderer/src/writing/editor/image/actions.ts'
import { history, undo } from 'prosemirror-history'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value) =>
  node('paragraph', null, typeof value === 'string' ? (value ? [text(value)] : []) : value)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)
const stateOf = (children, plugins = []) => EditorState.create({ doc: docOf(children), plugins })
const at = (state, pos) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
const apply = (state, tr) => state.applyTransaction(tr).state
/** A note as the clipboard produces one: the id is not in the HTML. */
const note = (value, id = null) => node('footnote', { id }, [para(value)])
const cite = (ids) => node('citation', { ids })

/** The footnote, citation marks a decoration set draws, left to right. */
function decorationsOf(state, references = []) {
  const set = buildDecorations(state, references)
  const out = []
  state.doc.descendants((item, pos) => {
    const span = set.find(pos, pos + item.nodeSize)
    if (item.type.name === 'footnote') {
      const decoration = span.find((entry) => entry.type.attrs?.['data-number'] !== undefined)
      out.push({ kind: 'footnote', number: String(decoration?.type.attrs['data-number']) })
    }
    if (item.type.name === 'citation') {
      const decoration = span.find((entry) => entry.type.attrs?.['data-marker'] !== undefined)
      out.push({ kind: 'citation', number: String(decoration?.type.attrs['data-marker'] ?? '<none>') })
    }
    return true
  })
  return out
}

/** Every footnote id in the document, in order. */
function footnoteIds(doc) {
  const ids = []
  doc.descendants((item) => {
    if (item.type.name === 'footnote') ids.push(item.attrs.id)
    return true
  })
  return ids
}

// ---------------------------------------------------------------------------
// audit objects#3 — a pasted footnote has an id of its own
// ---------------------------------------------------------------------------

test('objects#3 粘贴两个脚注：各有新 id，屏幕与导出的编号都是 1、2、3', () => {
  // The note the copy was taken from, and its id, stay where they are.
  const base = stateOf([para([text('第一段'), note('原有注', 'fn0')])])
  const state = at(base, base.doc.content.size - 1)
  assert.equal(state.selection.$from.parent.type.name, 'paragraph', 'precondition: caret at the end of the line')
  // What a copy of "复制[注一]段[注二]" arrives as: one block, no ids.
  const copied = node('paragraph', null, [text('复制'), note('注一'), text('段'), note('注二')])
  const tr = pasteTransaction(state, new Slice(Fragment.from(copied), 0, 0))
  assert.ok(tr, 'precondition: a block slice goes through the paste path')
  const next = apply(state, tr)

  const ids = footnoteIds(next.doc)
  assert.equal(ids.length, 3, `expected the original note plus two pasted ones, got ${JSON.stringify(ids)}`)
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0), `an id is missing: ${JSON.stringify(ids)}`)
  assert.equal(new Set(ids).size, 3, `ids must be unique: ${JSON.stringify(ids)}`)
  assert.equal(ids[0], 'fn0', 'the note the copy was taken from keeps its id')

  // The screen: positional numbers, 1..3.
  const numbering = numberDocument(next.doc)
  assert.deepEqual(numbering.footnotes.map((entry) => entry.number), [1, 2, 3])
  assert.deepEqual(
    decorationsOf(next).filter((entry) => entry.kind === 'footnote').map((entry) => entry.number),
    ['1', '2', '3']
  )

  // The export: the plan's own counter, same sequence.
  const plan = buildPlan(next.doc, [])
  assert.deepEqual(planFootnotes(plan.blocks).map((entry) => entry.number), [1, 2, 3])
})

test('objects#3 旧数据兜底：两个没有 id 的脚注，屏幕编号仍是 1、2（不按 id 查首个匹配）', () => {
  const state = stateOf([para([text('甲'), note('注一'), text('乙'), note('注二')])])
  assert.deepEqual(footnoteIds(state.doc), [null, null], 'precondition: the notes carry no id')
  assert.deepEqual(
    decorationsOf(state).filter((entry) => entry.kind === 'footnote').map((entry) => entry.number),
    ['1', '2']
  )
})

test('objects#3 补齐 id 的 pass：缺 id 与会撞 id 的脚注各得一个新 id，已有且唯一的 id 不动', () => {
  let state = stateOf(
    [para([text('甲'), note('注一'), text('乙'), note('注二', 'same'), text('丙'), note('注三', 'same'), text('丁'), note('注四', 'kept')])],
    [footnoteIdsPlugin()]
  )
  assert.deepEqual(footnoteIds(state.doc), [null, 'same', 'same', 'kept'], 'precondition: two notes collide, one has none')

  // Any doc change is enough to trigger the repair.
  state = apply(state, state.tr.insertText('x', 1))
  const ids = footnoteIds(state.doc)
  assert.equal(ids.length, 4)
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0), `an id is missing: ${JSON.stringify(ids)}`)
  assert.equal(new Set(ids).size, 4, `ids must be unique: ${JSON.stringify(ids)}`)
  assert.equal(ids[3], 'kept', 'the id that was already unique must not be rewritten')
})

// ---------------------------------------------------------------------------
// audit objects#2 — a citation inside a footnote is numbered with the text
// ---------------------------------------------------------------------------

test('objects#2 脚注里的引用：与正文一起按顺序编号，参考文献三条，marker 不是 [?]', () => {
  const doc = docOf([
    para([text('正文'), cite(['r1'])]),
    para([text('注'), node('footnote', { id: 'fn1' }, [para([text('注文'), cite(['r2'])])])]),
    para([text('之后'), cite(['r3'])])
  ])
  const references = ['r1', 'r2', 'r3'].map((id) => ({ id, type: 'article-journal', title: id.toUpperCase() }))
  const numbering = numberDocument(doc)

  assert.deepEqual(numbering.citationOrder, ['r1', 'r2', 'r3'])
  assert.deepEqual(numbering.citations.map((entry) => entry.ids), [['r1'], ['r2'], ['r3']])

  const formatted = formatCitations(references, numbering)
  assert.equal(formatted.markers.r1, '[1]')
  assert.equal(formatted.markers.r2, '[2]')
  assert.equal(formatted.markers.r3, '[3]')
  assert.deepEqual(formatted.entries.map((entry) => `${entry.label}${entry.id}`), ['[1]r1', '[2]r2', '[3]r3'])

  const state = EditorState.create({ doc })
  assert.deepEqual(
    decorationsOf(state, references).filter((entry) => entry.kind === 'citation').map((entry) => entry.number),
    ['[1]', '[2]', '[3]']
  )

  // And the export counts them the same way.
  const plan = buildPlan(doc, references)
  assert.deepEqual(plan.citation.entries.map((entry) => `${entry.label}${entry.id}`), ['[1]r1', '[2]r2', '[3]r3'])
})

test('objects#2 脚注与正文交替：编号跟着标记的位置走', () => {
  const doc = docOf([
    para([text('一'), node('footnote', { id: 'a' }, [para([cite(['r2'])])])]),
    para([text('二'), cite(['r1'])])
  ])
  const numbering = numberDocument(doc)
  assert.deepEqual(numbering.citationOrder, ['r2', 'r1'])
  assert.deepEqual(numbering.footnotes.map((entry) => entry.number), [1])
})

test('objects#2 脚注里插脚注（旧数据）：内层注文里的引用也参与编号，编号不重复', () => {
  const inner = node('footnote', { id: 'inner' }, [para([cite(['r2'])])])
  const doc = docOf([para([text('正文'), node('footnote', { id: 'outer' }, [para([text('外'), inner])])])])
  const numbering = numberDocument(doc)
  assert.deepEqual(numbering.footnotes.map((entry) => entry.number), [1, 2])
  assert.deepEqual(numbering.citationOrder, ['r2'])
})

// ---------------------------------------------------------------------------
// the footnote an earlier fix leaves alone
// ---------------------------------------------------------------------------

test('insertFootnote 仍然落在选区末尾、正文不动（回归）', () => {
  let state = stateOf([para('被选中的文字')])
  state = at(state, 1)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 6)))
  const next = apply(state, insertFootnote(state, ''))
  assert.equal(next.doc.textContent, '被选中的文字')
  assert.equal(next.selection.$from.parent.type.name, 'paragraph')
  assert.equal(footnoteIds(next.doc).length, 1)
})

// ---------------------------------------------------------------------------
// audit objects#5 / #6 — deleting the picture, and the caption that can be lost
// ---------------------------------------------------------------------------

/** The `image` child of the figure at `figureFrom`, and its range. */
function pictureIn(doc, figureFrom) {
  const figure = doc.nodeAt(figureFrom)
  let found = null
  doc.nodesBetween(figureFrom, figureFrom + figure.nodeSize, (item, pos) => {
    if (item.type.name === 'image' && !found) found = { from: pos, to: pos + item.nodeSize }
    return true
  })
  return found
}

function figures(doc) {
  const out = []
  doc.descendants((item) => {
    if (item.type.name === 'figure') out.push(item)
    return true
  })
  return out
}

test('objects#6 删掉图片段（图题里的 Backspace）：整块图连同题注一起走，不留空图', () => {
  const figure = node('figure', { id: 'f1' }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption', null, [text('题注')])
  ])
  let state = stateOf([para('前'), figure, para('后')], [imageFitPlugin()])
  const picture = pictureIn(state.doc, 3)
  assert.ok(picture, 'precondition: the figure holds a picture')
  // What Backspace at the start of the caption (or Delete on a selected picture)
  // asks ProseMirror to do: delete the picture's range.
  state = apply(state, state.tr.delete(picture.from, picture.to))

  assert.equal(figures(state.doc).length, 0, `the whole figure must go, got ${JSON.stringify(state.doc.toJSON())}`)
  let emptyPictures = 0
  state.doc.descendants((item) => {
    if (item.type.name === 'image' && !item.attrs.src) emptyPictures += 1
    return true
  })
  assert.equal(emptyPictures, 0, 'the schema must not be left with a src="" picture')
  assert.equal(state.doc.textContent, '前后', 'the words around the figure stay')
})

test('objects#6 同一次 ⌘Z 把整块图带回（图片与题注都在）', () => {
  const figure = node('figure', { id: 'f1' }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption', null, [text('题注')])
  ])
  let state = stateOf([para('前'), figure, para('后')], [history(), imageFitPlugin()])
  const before = state.doc.toJSON()
  const picture = pictureIn(state.doc, 3)
  state = apply(state, state.tr.delete(picture.from, picture.to))
  assert.equal(figures(state.doc).length, 0, 'precondition: the figure is gone')

  let undone = null
  undo(state, (tr) => {
    undone = tr
  })
  const back = apply(state, undone)
  assert.deepEqual(back.doc.toJSON(), before, 'one undo puts the picture and its caption back')
})

test('objects#6 图已经坏了（src 为空）时，别的编辑不会把它顺手删掉', () => {
  const broken = node('figure', { id: 'f1' }, [node('image', { src: '', alt: '', width: 0, height: 0 })])
  let state = stateOf([para('前'), broken, para('后')], [imageFitPlugin()])
  assert.equal(figures(state.doc).length, 1, 'precondition: an old document holds a broken figure')
  state = apply(state, state.tr.insertText('x', 1))
  assert.equal(figures(state.doc).length, 1, 'a keystroke elsewhere must not delete it')
})

test('objects#6 只改格式（全文加粗）不算删了图片：老坏图不会被顺手删掉', () => {
  const broken = node('figure', { id: 'f1' }, [node('image', { src: '', alt: '', width: 0, height: 0 })])
  let state = stateOf([para('前'), broken, para('后')], [imageFitPlugin()])
  assert.equal(figures(state.doc).length, 1, 'precondition: an old document holds a broken figure')
  // A format change over a range that covers the picture: AddMarkStep has
  // `from`/`to` too, but it removes nothing.
  const bold = schema.marks.strong.create()
  state = apply(state, state.tr.addMark(1, state.doc.content.size - 1, bold))
  assert.equal(state.doc.textContent, '前后', 'precondition: the words are still there')
  assert.ok(
    state.doc.nodeAt(1)?.marks.some((mark) => mark.type.name === 'strong') === true,
    'precondition: the mark really was added'
  )
  assert.equal(figures(state.doc).length, 1, 'a format change must not delete a figure that was already broken')
})

test('objects#6 一个覆盖图片区间的 AddMarkStep 也不算删图，只有 Replace 步骤算', () => {
  const broken = node('figure', { id: 'f1' }, [node('image', { src: '', alt: '', width: 0, height: 0 })])
  let state = stateOf([para('前'), broken, para('后')], [imageFitPlugin()])
  // `tr.addMark` splits its range into one step per text run, so a mark step
  // that spans the picture has to be built directly — which is the shape the
  // plugin used to read as "the picture was deleted" (`typeof step.from ===
  // 'number'`).
  const step = new AddMarkStep(1, state.doc.content.size - 1, schema.marks.strong.create())
  state = apply(state, state.tr.step(step))
  assert.ok(
    state.doc.nodeAt(1)?.marks.some((mark) => mark.type.name === 'strong') === true,
    'precondition: the mark really was added'
  )
  assert.equal(figures(state.doc).length, 1, 'only a step that removes a range can remove a picture')
})

test('objects#6 一步插字、一步删图（同一事务两步）：位置按每一步之前的文档解析', () => {
  const figure = node('figure', { id: 'f1' }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption', null, [text('题注')])
  ])
  let state = stateOf([para('前'), figure, para('后')], [imageFitPlugin()])
  let tr = state.tr.insertText('x', 1)
  // The picture's range in the document the first step produced, not in the
  // document the transaction started from.
  const picture = pictureIn(tr.doc, 4)
  assert.ok(picture, 'precondition: the figure holds a picture')
  tr = tr.delete(picture.from, picture.to)
  state = apply(state, tr)
  assert.equal(figures(state.doc).length, 0, `the whole figure must go, got ${JSON.stringify(state.doc.toJSON())}`)
  assert.equal(state.doc.textContent, 'x前后')
})

test('objects#5 没有题注的图：insertCaption 补一个空题注，光标在里面，编号照旧', () => {
  const figure = node('figure', { id: 'f1' }, [node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 })])
  let state = stateOf([figure, para('后')])
  const tr = insertCaption(state, 0)
  assert.ok(tr, 'precondition: the figure has no caption to keep')
  state = apply(state, tr)

  const updated = figures(state.doc)[0]
  assert.equal(updated.lastChild.type.name, 'figure_caption')
  assert.equal(state.selection.$from.parent.type.name, 'figure_caption', 'the caret is in the new caption')
  assert.deepEqual(numberDocument(state.doc).objects.get('f1'), { id: 'f1', kind: 'figure', number: '1', text: '' })
})

test('objects#5 已有题注的图：insertCaption 不加第二个题注', () => {
  const figure = node('figure', { id: 'f1' }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption', null, [text('题注')])
  ])
  const state = stateOf([figure])
  assert.equal(insertCaption(state, 0), null)
})

test('objects#5 题注被整块删掉后能补回来：编号与题注文字都在', () => {
  const figure = node('figure', { id: 'f1' }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption', null, [text('题注')])
  ])
  let state = stateOf([figure, para('后')])
  const caption = state.doc.nodeAt(0).lastChild
  state = apply(state, state.tr.delete(1 + 1, 1 + 1 + caption.nodeSize))
  assert.equal(figures(state.doc)[0].childCount, 1, 'precondition: the caption is gone')

  state = apply(state, insertCaption(state, 0))
  const restored = figures(state.doc)[0]
  assert.equal(restored.childCount, 2)
  assert.equal(restored.attrs.id, 'f1', 'the figure keeps the id a cross_ref points at')
})
