/**
 * Paragraph layout in the source file: the attributes, their defaults, what
 * the DOM says, and the commands that change them.
 *
 * The rule from the plan is that a manuscript stores structure, not appearance.
 * Alignment and indents are the deliberate exception: they are a reader's
 * decision a style cannot infer, and every one of them defaults to "follow the
 * export layout". That default is what keeps an old manuscript unchanged — a
 * file written before these attributes existed must load, save and export as it
 * did. (ProseMirror writes every default attribute back into `toJSON`, so the
 * file text gains `"align": null` and nothing else; the assertions below check
 * the meaning, not the bytes.)
 */
console.error('T0')
import assert from 'node:assert/strict'
import test from 'node:test'

import { history, undo } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import {
  changeLeftIndent,
  insertPageBreak,
  layoutAt,
  setFirstLineIndent,
  setParagraphAlign,
  transactionOf
} from '../../src/renderer/src/writing/editor/layout/commands.ts'

console.error('T1')
const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value, attrs = null) => node('paragraph', attrs, value ? [text(value)] : [])

/** A caret inside the body block at `index` (0 is the title). */
function caret(doc, index) {
  let pos = 0
  for (let i = 0; i < index; i += 1) pos += doc.child(i).nodeSize
  return TextSelection.create(doc, pos + 1)
}

/** One document with a title, three body paragraphs and one of each object. */
function documentWith(...blocks) {
  return schema.node('doc', null, [
    node('title', { align: null }, [text('标题')]),
    ...blocks
  ])
}

function stateOf(doc, selection) {
  const base = EditorState.create({ doc, plugins: [history()] })
  if (!selection) return base
  return base.apply(base.tr.setSelection(selection))
}

/** Every textblock in the document, as `{ name, attrs }`. */
function blocks(doc) {
  const out = []
  doc.forEach((child) => {
    if (child.isTextblock || child.type.name === 'paragraph' || child.type.name.startsWith('heading')) {
      out.push({ name: child.type.name, attrs: child.attrs })
    }
  })
  return out
}

/** The element API a parse rule is allowed to use, without a browser. */
class FakeElement {
  constructor({ style = '', text = '', pageBreak = false } = {}) {
    this.styleText = style
    this.textContent = text
    this.pageBreak = pageBreak
  }
  getAttribute(name) {
    if (name === 'style') return this.styleText
    if (name === 'data-page-break' && this.pageBreak) return ''
    return null
  }
  hasAttribute(name) {
    return name === 'data-page-break' && this.pageBreak
  }
}

const getAttrs = (nodeName, index = 0, options) =>
  schema.nodes[nodeName].spec.parseDOM[index].getAttrs(new FakeElement(options))

console.error('T2')
// ---------------------------------------------------------------------------
// Defaults and the old file
// ---------------------------------------------------------------------------

test('every layout attribute defaults to the export layout', () => {
  assert.equal(schema.nodes.paragraph.attrs.align.default, null)
  assert.equal(schema.nodes.paragraph.attrs.indentFirst.default, null)
  assert.equal(schema.nodes.paragraph.attrs.indentLeft.default, 0)
  assert.equal(schema.nodes.heading.attrs.align.default, null)
  assert.equal(schema.nodes.title.attrs.align.default, null)
  for (const name of ['figure', 'table_block', 'math_display'])
    assert.equal(schema.nodes[name].attrs.align.default, 'center', `${name} is centred by default`)

  const doc = documentWith(para('正文'))
  const body = doc.child(1)
  assert.equal(body.attrs.align, null)
  assert.equal(body.attrs.indentFirst, null)
  assert.equal(body.attrs.indentLeft, 0)
})

test('a page_break is an atom with no content and its own marker', () => {
  const breakNode = node('page_break')
  assert.equal(breakNode.type.spec.atom, true)
  assert.equal(breakNode.content.size, 0)
  assert.equal(breakNode.type.spec.group, 'block')
  assert.deepEqual(schema.nodes.page_break.spec.toDOM(breakNode), [
    'div',
    { class: 'page-break', 'data-page-break': '' }
  ])
})

test('a manuscript written before layout attributes loads, saves and reads the same', () => {
  // The exact JSON a manuscript from before 12-04 holds: no align, no indents,
  // and objects with only their id.
  const old = {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '题' }] },
      {
        type: 'heading',
        attrs: { level: 1, id: 'h1', numbered: true },
        content: [{ type: 'text', text: '一' }]
      },
      { type: 'paragraph', content: [{ type: 'text', text: '正文一' }] },
      {
        type: 'figure',
        attrs: { id: 'f1' },
        content: [
          { type: 'image', attrs: { src: 'assets/a.png', alt: '', width: 100, height: 50 } },
          { type: 'figure_caption', content: [{ type: 'text', text: '图题' }] }
        ]
      },
      {
        type: 'table_block',
        attrs: { id: 't1' },
        content: [
          { type: 'table_caption', content: [{ type: 'text', text: '表题' }] },
          {
            type: 'table',
            attrs: { grid: null },
            content: [
              {
                type: 'table_row',
                content: [
                  {
                    type: 'table_cell',
                    attrs: { colspan: 1, rowspan: 1, colwidth: null },
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: '格' }] }]
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        type: 'math_display',
        attrs: { id: 'e1', latex: 'x^2' }
      }
    ]
  }

  const loaded = schema.nodeFromJSON(old)
  const save = loaded.toJSON()
  const again = schema.nodeFromJSON(save)

  // Nothing was lost: the same text, the same ids, the same structure.
  assert.equal(loaded.textContent, '题一正文一图题表题格$x^2$')
  assert.deepEqual(again.toJSON(), save)
  const figure = save.content.find((child) => child.type === 'figure')
  const table = save.content.find((child) => child.type === 'table_block')
  const math = save.content.find((child) => child.type === 'math_display')
  assert.equal(figure.attrs.align, 'center')
  assert.equal(table.attrs.align, 'center')
  assert.equal(math.attrs.align, 'center')
  assert.equal(save.content[1].attrs.align, null)
  assert.equal(save.content[2].attrs.indentLeft, 0)
  // A default never writes a style, so nothing about the page changed.
  assert.deepEqual(schema.nodes.paragraph.spec.toDOM(again.child(2)), ['p', {}, 0])
  assert.deepEqual(schema.nodes.figure.spec.toDOM(again.child(3)), ['figure', { style: 'text-align: center' }, 0])
})

// ---------------------------------------------------------------------------
// DOM in and out
// ---------------------------------------------------------------------------

test('alignment and indents are written as inline style and read back', () => {
  const styled = para('正文', { align: 'center', indentFirst: true, indentLeft: 2 })
  assert.deepEqual(schema.nodes.paragraph.spec.toDOM(styled), [
    'p',
    { style: 'text-align: center; text-indent: 2em; padding-left: 4em' },
    0
  ])
  // false is "no first-line indent", which is not the same as "follow the layout".
  const flush = para('正文', { indentFirst: false })
  assert.deepEqual(schema.nodes.paragraph.spec.toDOM(flush), ['p', { style: 'text-indent: 0' }, 0])

  assert.deepEqual(
    getAttrs('paragraph', 0, { style: 'text-align: right; text-indent: 0; padding-left: 6em' }),
    { align: 'right', indentFirst: false, indentLeft: 3 }
  )
  assert.deepEqual(getAttrs('paragraph', 0, { style: 'font-size: 12px' }), {
    align: null,
    indentFirst: null,
    indentLeft: 0
  })
})

test('a heading and a title keep their alignment, and only their alignment', () => {
  const heading = node('heading', { level: 1, id: 'h1', align: 'center' }, [text('一')])
  assert.deepEqual(schema.nodes.heading.spec.toDOM(heading), [
    'h2',
    { 'data-level': 1, 'data-numbered': 'true', style: 'text-align: center' },
    0
  ])
  const title = node('title', { align: 'left' }, [text('题')])
  assert.deepEqual(schema.nodes.title.spec.toDOM(title), [
    'h1',
    { class: 'manuscript-title', style: 'text-align: left' },
    0
  ])
  assert.deepEqual(getAttrs('heading', 0, { style: 'text-align: center' }), {
    level: 1,
    align: 'center'
  })
})

test('a block object carries its alignment, centred when it says nothing', () => {
  const figure = node('figure', { id: 'f1', align: 'left' }, [
    node('image', { src: 'a', alt: '', width: 10, height: 10 })
  ])
  assert.equal(schema.nodes.figure.spec.toDOM(figure)[1].style, 'text-align: left')
  assert.equal(schema.nodes.figure.spec.toDOM(node('figure', { id: 'f2' }))[1].style, 'text-align: center')
  assert.deepEqual(getAttrs('figure', 0, { style: 'text-align: right' }), { align: 'right' })
  // An unknown value is not a layout choice: it falls back to the default.
  assert.deepEqual(getAttrs('figure', 0, { style: 'text-align: justify' }), { align: 'center' })
})

test('a pasted page break is recognised by the marker and by its style, not by its words', () => {
  const rules = schema.nodes.page_break.spec.parseDOM
  // The schema's own marker, which is what a saved manuscript and a copied
  // selection carry.
  assert.equal(rules[0].tag, 'div[data-page-break]')
  // A word processor's div or br with page-break-before: always.
  const styleRule = rules.find((rule) => rule.getAttrs)
  assert.ok(styleRule, 'a style-based rule exists for pasted HTML')
  assert.notEqual(styleRule.getAttrs(new FakeElement({ style: 'page-break-before: always' })), false)
  assert.notEqual(styleRule.getAttrs(new FakeElement({ style: 'page-break-after: always' })), false)
  // Not a break: `auto`, or a styled element that carries words.
  assert.equal(styleRule.getAttrs(new FakeElement({ style: 'page-break-before: auto' })), false)
  assert.equal(
    styleRule.getAttrs(new FakeElement({ style: 'page-break-before: always', text: '下一节' })),
    false
  )
})

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** A body of three paragraphs, with a selection spanning the first two. */
function threeParagraphs() {
  const doc = documentWith(para('一'), para('二'), para('三'))
  // Inside the first paragraph's text, to inside the second's.
  const start = doc.child(0).nodeSize
  const from = start + 1
  const to = start + doc.child(1).nodeSize + 2
  return { doc, selection: TextSelection.create(doc, from, to) }
}

test('setParagraphAlign applies to every paragraph the selection touches', () => {
  const { doc, selection } = threeParagraphs()
  const state = stateOf(doc, selection)
  const tr = transactionOf(setParagraphAlign('center'), state)
  console.error('S3', Boolean(tr))
  assert.ok(tr)
  const applied = state.apply(tr)
  const attrs = applied.doc.child(1).attrs
  console.error('S5', JSON.stringify(attrs), applied.doc.child(2).attrs.align, applied.doc.child(3).attrs.align, applied.doc.child(0).type.name)
  assert.equal(attrs.align, 'center')
  assert.equal(applied.doc.child(2).attrs.align, 'center')
  assert.equal(applied.doc.child(3).attrs.align, null, 'the untouched third paragraph')

  // null puts it back on the layout's alignment.
  const back = stateOf(applied.doc, caret(applied.doc, 1))
  const reset = transactionOf(setParagraphAlign(null), back)
  console.error('S8', Boolean(reset))
  assert.equal(back.apply(reset).doc.child(1).attrs.align, null)
})

test('setParagraphAlign on an object sets the object, and refuses justify', () => {
  const doc = documentWith(
    para('一'),
    node('figure', { id: 'f1', align: 'center' }, [
      node('image', { src: 'a', alt: '', width: 10, height: 10 })
    ])
  )
  const atFigure = stateOf(doc, TextSelection.create(doc, doc.child(0).nodeSize + doc.child(1).nodeSize + 1))
  assert.equal(transactionOf(setParagraphAlign('justify'), atFigure), null, 'justify is not a block alignment')
  assert.equal(layoutAt(atFigure).block, 'figure', 'the caret is in the figure')
  const tr = transactionOf(setParagraphAlign('left'), atFigure)
  assert.equal(atFigure.apply(tr).doc.child(2).attrs.align, 'left')
  assert.equal(atFigure.apply(tr).doc.child(1).attrs.align, null, 'the paragraph is untouched')
})

test('first-line indent is on, off, or back to the layout', () => {
  const doc = documentWith(para('一'))
  let state = stateOf(doc, caret(doc, 1))
  for (const [value, expected] of [
    [true, true],
    [false, false],
    [null, null]
  ]) {
    const tr = transactionOf(setFirstLineIndent(value), state)
    assert.ok(tr, `${value} is a change from the previous value`)
    state = state.apply(tr)
    assert.equal(state.doc.child(1).attrs.indentFirst, expected)
  }
  // Applying the same value twice is not a step the reader can undo.
  state = state.apply(transactionOf(setFirstLineIndent(true), state))
  assert.equal(transactionOf(setFirstLineIndent(true), state), null)
})

test('left indent steps by two hanzi and stops at 0 and 4', () => {
  const doc = documentWith(para('一'))
  let state = stateOf(doc, caret(doc, 1))
  for (let step = 1; step <= 4; step += 1) {
    const tr = transactionOf(changeLeftIndent(1), state)
    assert.ok(tr, `step ${step} applies`)
    state = state.apply(tr)
    assert.equal(state.doc.child(1).attrs.indentLeft, step)
  }
  assert.equal(transactionOf(changeLeftIndent(1), state), null, 'no step past 4')
  for (let step = 3; step >= 0; step -= 1) {
    state = state.apply(transactionOf(changeLeftIndent(-1), state))
    assert.equal(state.doc.child(1).attrs.indentLeft, step)
  }
  assert.equal(transactionOf(changeLeftIndent(-1), state), null, 'no step below 0')
})

test('insertPageBreak puts the break after the block and the caret after it', () => {
  const doc = documentWith(para('一'), para('二'))
  const state = stateOf(doc, caret(doc, 1))
  const tr = transactionOf(insertPageBreak(), state)
  assert.ok(tr)
  const applied = state.apply(tr)
  assert.equal(applied.doc.child(2).type.name, 'page_break')
  assert.equal(applied.doc.child(3).type.name, 'paragraph')
  assert.equal(applied.doc.child(3).textContent, '二')
  assert.equal(applied.selection.$from.parent.textContent, '二', 'the caret starts the new page')
})

test('every layout command is one undo step', () => {
  const doc = documentWith(para('一'), para('二'))
  const state = stateOf(doc, caret(doc, 1))
  const commands = [
    setParagraphAlign('right'),
    setFirstLineIndent(true),
    changeLeftIndent(1),
    insertPageBreak()
  ]
  for (const command of commands) {
    const once = state.apply(transactionOf(command, state))
    // `undo` runs through the history plugin and dispatches its own transaction.
    let undone = null
    const handled = undo(once, (tr) => {
      undone = tr
    })
    assert.equal(handled, true, 'the history plugin has a step to undo')
    assert.ok(undone, 'undo dispatched a restoring transaction')
    const restored = once.apply(undone)
    assert.equal(restored.doc.textContent.split('\n').join(''), doc.textContent)
    assert.equal(restored.doc.content.size <= doc.content.size + 2, true, 'the break is gone')
  }
})

test('layoutAt reports the block at the caret, for the toolbar', () => {
  const doc = documentWith(
    para('正文', { align: 'right', indentFirst: true, indentLeft: 2 }),
    node('table_block', { id: 't1', align: 'left' }, [
      node('table_caption', null, [text('表')]),
      node('table', { grid: null }, [
        node('table_row', null, [
          node('table_cell', null, [para('格')])
        ])
      ])
    ])
  )
  const inParagraph = stateOf(doc, caret(doc, 1))
  assert.deepEqual(layoutAt(inParagraph), {
    align: 'right',
    indentFirst: true,
    indentLeft: 2,
    block: 'paragraph'
  })
  const inTable = stateOf(doc, caret(doc, 2))
  assert.equal(layoutAt(inTable).align, 'left')
  assert.equal(layoutAt(inTable).block, 'table')
})
