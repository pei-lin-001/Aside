/**
 * The edges of the writing page that the second reader walkthrough broke: where
 * Enter lands after a heading and after a table caption, what the document ends
 * with, and where an inserted citation goes.
 *
 * Everything here is the same code the view runs — key bindings through
 * `keymap`'s own props, commands directly — so the behaviour is pinned down
 * without a browser. `e2e/perf/writing-fixes.e2e.mjs` drives the same cases with
 * real keys in the real app; this file is the half a machine can read.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import {
  endingWithParagraph,
  insertCitation,
  manualNumberingPlugin,
  setHeadingNumbered,
  trailingParagraphPlugin
} from '../../src/renderer/src/writing/editor/commands.ts'
import { manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value) => node('paragraph', null, value ? [text(value)] : [])
const heading = (level, value, numbered = true) =>
  node('heading', { level, id: `h${level}${value}`, numbered }, value ? [text(value)] : [])

function docOf(...children) {
  return node('doc', { lang: 'zh', headingNumbering: true }, children)
}

function stateAt(doc, pos) {
  return EditorState.create({ doc }).apply(
    EditorState.create({ doc }).tr.setSelection(TextSelection.create(doc, pos))
  )
}

const binding = manuscriptKeymap(schema, {
  isRecording: () => false,
  suggestion: () => ({ author: '模型', time: 't' })
})

/** Presses `key` on the keymap's handler, returning the next state. */
function press(state, key) {
  let transaction = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state, dispatch: (tr) => (transaction = tr), composing: false },
    { key, preventDefault() {} }
  )
  assert.equal(handled, true, `${key} was not handled`)
  return transaction ? state.apply(transaction) : state
}

const shapes = (state) => state.doc.toJSON().content.map((child) => child.type)

/** A document position inside child `index`, `offset` characters into it. */
function positionIn(doc, index, offset = 0) {
  let pos = 0
  for (let before = 0; before < index; before += 1) pos += doc.child(before).nodeSize
  return pos + 1 + offset
}

/** A table with a caption, as `table_block` holds them. */
function tableBlock(caption = '表的题注') {
  const cell = (type, value) => ({
    type,
    attrs: { colspan: 1, rowspan: 1, colwidth: null },
    content: [{ type: 'paragraph', content: value ? [{ type: 'text', text: value }] : [] }]
  })
  return node('table_block', { id: 't1' }, [
    node('table_caption', null, caption ? [text(caption)] : []),
    node('table', null, [
      node('table_row', null, [cell('table_header', '甲'), cell('table_header', '乙')]),
      node('table_row', null, [cell('table_cell', '1'), cell('table_cell', '2')])
    ])
  ])
}

// ---------------------------------------------------------------------------
// Enter after a heading is body text
// ---------------------------------------------------------------------------

test('Enter at the end of a heading makes a paragraph, never a second title', () => {
  // `title` is the first textblock the document's content match offers, so the
  // stock split turns the block after any heading into an h1. 摘要 is a heading
  // like any other: the line under it is body text.
  const doc = docOf(node('title', null, [text('题目')]), heading(1, '摘要', false), para('正文'))
  const next = press(stateAt(doc, positionIn(doc, 1, 2)), 'Enter')
  assert.deepEqual(shapes(next), ['title', 'heading', 'paragraph', 'paragraph'])
  assert.equal(next.selection.$from.parent.type.name, 'paragraph')
  assert.equal(next.doc.child(1).textContent, '摘要', 'the heading itself was changed')
})

test('Enter at the end of a paragraph at the document end makes a paragraph', () => {
  const doc = docOf(node('title', null, [text('题目')]), para('正文'))
  const next = press(stateAt(doc, positionIn(doc, 1, 2)), 'Enter')
  assert.deepEqual(shapes(next), ['title', 'paragraph', 'paragraph'])
  assert.equal(next.selection.$from.parent.type.name, 'paragraph')
})

test('Enter in the middle of a heading starts a paragraph with the tail', () => {
  const doc = docOf(node('title', null, [text('题目')]), heading(2, '摘要内容'), para('正文'))
  const next = press(stateAt(doc, positionIn(doc, 1, 2)), 'Enter')
  assert.deepEqual(
    next.doc.toJSON().content.map((child) => `${child.type}:${child.content?.map((run) => run.text).join('')}`),
    ['title:题目', 'heading:摘要', 'paragraph:内容', 'paragraph:正文']
  )
  assert.equal(next.selection.$from.parent.type.name, 'paragraph')
})

// ---------------------------------------------------------------------------
// Enter at a caption leaves the object
// ---------------------------------------------------------------------------

test('Enter in a table caption starts a paragraph after the whole table', () => {
  const doc = docOf(node('title', null, [text('题目')]), para('表前'), tableBlock())
  // The caption starts one position into the table block.
  const captionStart = positionIn(doc, 2) + 1
  const next = press(stateAt(doc, captionStart + 2), 'Enter')
  assert.deepEqual(shapes(next), ['title', 'paragraph', 'table_block', 'paragraph'])
  assert.equal(next.selection.$from.parent.type.name, 'paragraph')
  assert.equal(next.selection.$from.depth, 1, 'the caret is still inside the table')
})

test('Enter in a caption uses the paragraph that already follows', () => {
  const doc = docOf(node('title', null, [text('题目')]), tableBlock(), para('表后'))
  const captionStart = positionIn(doc, 1) + 1
  const next = press(stateAt(doc, captionStart + 2), 'Enter')
  assert.deepEqual(shapes(next), ['title', 'table_block', 'paragraph'])
  assert.equal(next.selection.$from.parent.textContent, '表后')
})

// ---------------------------------------------------------------------------
// A page always ends where a caret can stand
// ---------------------------------------------------------------------------

test('a document whose last block is a table gets a paragraph at the end on open', () => {
  const doc = docOf(node('title', null, [text('题目')]), tableBlock())
  const opened = endingWithParagraph(doc, schema)
  assert.deepEqual(opened.toJSON().content.map((child) => child.type), ['title', 'table_block', 'paragraph'])
  // A document that already ends with text is left exactly as it is.
  const textEnd = docOf(node('title', null, [text('题目')]), para('正文'))
  assert.equal(endingWithParagraph(textEnd, schema), textEnd, 'a text block at the end was replaced')
})

test('a document that ends with a list keeps no empty paragraph after it', () => {
  const doc = docOf(
    node('title', null, [text('开题报告')]),
    node('heading', { level: 1, id: 'h1', numbered: true }, [text('研究内容')]),
    node('bullet_list', null, [
      node('list_item', null, [node('paragraph', null, [text('第一项')])])
    ])
  )
  assert.equal(endingWithParagraph(doc, schema), doc, '列表后面不需要空段')
  const state = stateAt(doc, positionIn(doc, 2) + 1)
  const next = state.apply(state.tr.insertText('!', positionIn(doc, 2) + 1))
  assert.equal(next.doc.childCount, 3, '编辑后也没有多出空段')
})

test('editing keeps the trailing paragraph after the last table', () => {
  const doc = docOf(node('title', null, [text('题目')]), tableBlock())
  const state = EditorState.create({ doc, plugins: [trailingParagraphPlugin(schema)] })
  // One edit inside the table's own text: the table is still the last block.
  const next = state.apply(state.tr.insertText('3', positionIn(doc, 1) + 2 + 1 + 1))
  assert.deepEqual(shapes(next), ['title', 'table_block', 'paragraph'])
})

// ---------------------------------------------------------------------------
// Citations land where the caret is
// ---------------------------------------------------------------------------

test('insertCitation puts the citation at the caret, not at the paragraph end', () => {
  const doc = docOf(node('title', null, [text('题目')]), para('前文见后文。'))
  const state = stateAt(doc, positionIn(doc, 1, 3)) // after 前文见
  const next = state.apply(insertCitation(state, ['ref1']))
  const runs = next.doc.child(1).toJSON().content
  assert.deepEqual(
    runs.map((run) => (run.type === 'citation' ? '[cite]' : run.text)),
    ['前文见', '[cite]', '后文。']
  )
})

// ---------------------------------------------------------------------------
// A heading the author numbered by hand
// ---------------------------------------------------------------------------

/** An editor state with the numbering plugin, plus its first content position. */
function editorOn(doc) {
  const state = EditorState.create({ doc, plugins: [manualNumberingPlugin()] })
  return state.apply(state.tr.setSelection(TextSelection.create(doc, positionIn(doc, 0))))
}

/** Types `value` into the first heading, as the view would, and settles. */
function typeIntoHeading(doc, index, value) {
  const state = editorOn(doc)
  const from = positionIn(doc, index, 0)
  return state.apply(state.tr.insertText(value, from))
}

test('typing 第一章 in a heading stops the automatic number', () => {
  const doc = docOf(heading(1, ''))
  const state = typeIntoHeading(doc, 0, '第一章 绪论')
  assert.equal(state.doc.child(0).textContent, '第一章 绪论')
  assert.equal(state.doc.child(0).attrs.numbered, false)
})

test('typing plain words leaves the heading numbered', () => {
  const doc = docOf(heading(1, ''))
  const state = typeIntoHeading(doc, 0, '研究背景与意义')
  assert.equal(state.doc.child(0).attrs.numbered, true)
})

test('1.1 typed into a heading is a hand number too', () => {
  const doc = docOf(heading(2, ''))
  const state = typeIntoHeading(doc, 0, '1.1 国内外研究现状')
  assert.equal(state.doc.child(0).attrs.numbered, false)
})

test('a pasted heading is covered by the same rule', () => {
  // Pasting `一、引言` as a heading is one transaction that inserts the text.
  const doc = docOf(node('paragraph', null, [text('正文')]))
  const state = editorOn(doc)
  const from = 0
  const headingNode = schema.nodes.heading.create(
    { level: 1, id: 'pasted', numbered: true },
    schema.text('一、引言')
  )
  const next = state.apply(
    state.tr.replaceWith(from, doc.child(0).nodeSize, headingNode)
  )
  assert.equal(next.doc.child(0).type.name, 'heading')
  assert.equal(next.doc.child(0).attrs.numbered, false)
})

test('the author who turns numbering back on keeps it', () => {
  // The plugin runs on edits, not on a decision: the format bar's own markup
  // change is what a second pass would otherwise undo.
  const doc = docOf(heading(1, '第一章 绪论', false))
  const state = editorOn(doc)
  const marked = state.apply(setHeadingNumbered(state, true))
  assert.equal(marked.doc.child(0).attrs.numbered, true)
})
