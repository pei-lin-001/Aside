import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'
import { manuscriptSchema as schema } from '../schema/schema.ts'
import { numberDocument } from '../schema/numbering.ts'
import {
  currentBlock,
  extendDeletion,
  inTable,
  insertCitation,
  insertCrossRef,
  insertDisplayMath,
  insertFigure,
  insertFootnote,
  insertInlineMath,
  insertTable,
  isMarkActive,
  markDeleted,
  pendingSuggestions,
  resolveSuggestion,
  setHeading,
  suggestReplacement,
  tableCommands,
  toggleList,
  toggleMark
} from '../editor/commands.ts'
import { manuscriptInputRules, manuscriptKeymap } from '../editor/keymap.ts'
import { recordingKey, recordingPlugin } from '../editor/recording.ts'
import { buildDecorations, numberingPlugin } from '../editor/decorations.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value === '' ? ' ' : value)
const para = (value) => node('paragraph', null, typeof value === 'string' ? [text(value)] : value)

function stateOf(children) {
  return EditorState.create({ doc: node('doc', { lang: 'zh', headingNumbering: true }, children) })
}

function at(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** Applies the first command that returns true, the way the view does. */
function run(state, command) {
  let result = null
  const handled = command(state, (tr) => {
    result = tr
  })
  return handled && result ? state.apply(result) : state
}

/** True when `pos` is inside a table cell, without building a state. */
function inTableAt(state, pos) {
  const probe = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos + 1)))
  return inTable(probe)
}

// ---------------------------------------------------------------------------
// Marks, headings, lists
// ---------------------------------------------------------------------------

test('a mark toggles on and off for a selection', () => {
  let state = at(stateOf([para('加粗这段')]), 2)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 5)))
  state = run(state, (s, dispatch) => {
    const tr = toggleMark(s, 'strong')
    if (!tr) return false
    dispatch?.(tr)
    return true
  })
  assert.ok(state.doc.rangeHasMark(1, 5, schema.marks.strong))
  assert.equal(isMarkActive(state, 'strong'), true)
})

test('a mark on a collapsed cursor is stored for the next character', () => {
  let state = at(stateOf([para('ab')]), 2)
  const tr = toggleMark(state, 'em')
  state = state.apply(tr)
  assert.equal(isMarkActive(state, 'em'), true)
  // Typing the next character picks the stored mark up.
  state = state.apply(state.tr.insertText('c'))
  const marks = []
  state.doc.descendants((child) => {
    if (child.isText && child.text.includes('c')) marks.push(...child.marks.map((mark) => mark.type.name))
  })
  assert.deepEqual(marks, ['em'])
})

test('setHeading converts a paragraph and keeps the id across levels', () => {
  let state = at(stateOf([para('引言')]), 2)
  const first = setHeading(state, 1)
  state = state.apply(first)
  const heading = state.doc.child(0)
  assert.equal(heading.type.name, 'heading')
  assert.equal(heading.attrs.level, 1)
  const id = heading.attrs.id
  assert.match(id, /^h/)

  state = state.apply(setHeading(state, 2))
  assert.equal(state.doc.child(0).attrs.level, 2)
  assert.equal(state.doc.child(0).attrs.id, id, 'the section keeps its id when it changes depth')

  state = state.apply(setHeading(state, 0))
  assert.equal(state.doc.child(0).type.name, 'paragraph')
})

test('toggleList wraps and unwraps a paragraph', () => {
  let state = at(stateOf([para('一项')]), 2)
  state = run(state, (s, dispatch) => toggleList(s, true, dispatch))
  assert.equal(state.doc.child(0).type.name, 'ordered_list')
  state = run(state, (s, dispatch) => toggleList(s, true, dispatch))
  assert.equal(state.doc.child(0).type.name, 'paragraph')
})

// ---------------------------------------------------------------------------
// Input rules
// ---------------------------------------------------------------------------

/**
 * Types text through the input-rule plugin, the way a view does.
 *
 * `handleTextInput(view, from, to, text)` needs a view object; only `state`,
 * `dispatch`, `composing` and `posAtDOM` are touched by the rule, so a minimal
 * stand-in is enough outside the browser.
 */
function typeInto(plugins, input) {
  let state = EditorState.create({ doc: node('doc', { lang: 'zh' }, [node('paragraph')]), plugins })
  const view = {
    get state() {
      return state
    },
    dispatch(tr) {
      state = state.applyTransaction(tr).state
    },
    composing: false,
    posAtDOM: () => 1
  }
  for (const character of input) {
    const plugin = plugins[0]
    const handled = plugin.props.handleTextInput?.call(plugin, view, state.selection.from, state.selection.from, character)
    if (!handled) view.dispatch(state.tr.insertText(character))
  }
  return state
}

test('`# ` turns a paragraph into a heading and `1. ` into a list', () => {
  const heading = typeInto([manuscriptInputRules(schema)], '# ')
  assert.equal(heading.doc.child(0).type.name, 'heading')
  assert.equal(heading.doc.child(0).attrs.level, 1)

  const ordered = typeInto([manuscriptInputRules(schema)], '1. ')
  assert.equal(ordered.doc.child(0).type.name, 'ordered_list')

  const bullet = typeInto([manuscriptInputRules(schema)], '- ')
  assert.equal(bullet.doc.child(0).type.name, 'bullet_list')

  const quote = typeInto([manuscriptInputRules(schema)], '> ')
  assert.equal(quote.doc.child(0).type.name, 'blockquote')
})

test('`## ` and `### ` produce the right heading level, and `#### ` does not', () => {
  assert.equal(typeInto([manuscriptInputRules(schema)], '## ').doc.child(0).attrs.level, 2)
  assert.equal(typeInto([manuscriptInputRules(schema)], '### ').doc.child(0).attrs.level, 3)
  // There is no level 4 in the schema, so `#### ` stays literal text.
  assert.equal(typeInto([manuscriptInputRules(schema)], '#### ').doc.child(0).type.name, 'paragraph')
})

// ---------------------------------------------------------------------------
// Suggestions: typing through the plugin
// ---------------------------------------------------------------------------

function recordingState(children, on = true) {
  const record = recordingPlugin({ on, author: '模型', time: '2026-11-30T10:00:00Z' })
  const state = EditorState.create({
    doc: node('doc', { lang: 'zh' }, children),
    plugins: [record, numberingPlugin()]
  })
  return state
}

/**
 * The view's dispatch path. `applyTransaction` is what a real `EditorView`
 * calls: it applies the transaction, collects every `appendTransaction` result
 * (recursively — an appended transaction triggers the hook again), and returns
 * the final state. Simulating that by hand gets the recursion wrong.
 */
function apply(state, tr) {
  return state.applyTransaction(tr).state
}

test('typing while recording tags the text as one suggestion that keeps growing', () => {
  let state = at(recordingState([para('abc')]), 2)
  state = apply(state, state.tr.insertText('X'))
  let suggestions = pendingSuggestions(state.doc)
  assert.equal(suggestions.length, 1)
  assert.equal(suggestions[0].inserted, 'X')
  assert.equal(suggestions[0].author, '模型')
  const first = suggestions[0].id

  // The next keystroke continues the same suggestion rather than starting a
  // second one, so a typed sentence is one decision.
  state = apply(state, state.tr.insertText('Y'))
  state = apply(state, state.tr.insertText('Z'))
  suggestions = pendingSuggestions(state.doc)
  assert.equal(suggestions.length, 1)
  assert.equal(suggestions[0].inserted, 'XYZ')
  assert.equal(suggestions[0].id, first)
})

test('typing after moving the cursor starts a new suggestion', () => {
  let state = at(recordingState([para('abcdef')]), 2)
  state = apply(state, state.tr.insertText('X'))
  // Move away, then type.
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 6)))
  state = apply(state, state.tr.insertText('Y'))
  const suggestions = pendingSuggestions(state.doc)
  assert.equal(suggestions.length, 2)
})

test('with recording off, typing leaves no suggestion marks', () => {
  let state = at(recordingState([para('abc')], false), 2)
  state = apply(state, state.tr.insertText('X'))
  assert.deepEqual(pendingSuggestions(state.doc), [])
})

test('Backspace in suggestion mode strikes the character instead of deleting it', () => {
  const recording = recordingPlugin({ on: true, author: '模型', time: '2026-11-30T10:00:00Z' })
  let state = at(
    EditorState.create({
      doc: node('doc', { lang: 'zh' }, [para('abc')]),
      plugins: [recording]
    }),
    3
  )
  const tr = extendDeletion(state, { author: '模型', time: '2026-11-30T10:00:00Z' }, 'back')
  assert.ok(tr, 'a deletion suggestion was produced')
  state = state.apply(tr)
  // The character is still in the document, struck through.
  assert.equal(state.doc.textContent, 'abc')
  const suggestions = pendingSuggestions(state.doc)
  assert.equal(suggestions.length, 1)
  // Document positions: the paragraph opens at 0, so position 3 sits between
  // 'b' and 'c' and Backspace strikes 'b'.
  assert.equal(suggestions[0].deleted, 'b', 'the character before the cursor')
  // The caret moved left by one, as it would after a real Backspace.
  assert.equal(state.selection.from, 2)

  // Pressing it again extends the same suggestion.
  const again = extendDeletion(state, { author: '模型', time: '2026-11-30T10:00:01Z' }, 'back')
  assert.ok(again)
  state = state.apply(again)
  assert.equal(state.doc.textContent, 'abc')
  const after = pendingSuggestions(state.doc)
  assert.equal(after.length, 1, 'still one suggestion, not two')
  assert.equal(after[0].deleted, 'ab')
})

test('accepting a suggestion removes the struck text and clears the insertion mark', () => {
  let state = at(recordingState([para('旧句子')]), 2)
  // Produce a replacement: delete two chars and insert new text with one id.
  const options = { author: '模型', time: '2026-11-30T10:00:00Z' }
  state = state.apply(markDeleted(state, 1, 3, options, 'sg1'))
  state = state.apply(state.tr.insertText('新', 3))
  // Tag the inserted text with the same id.
  state = state.apply(
    state.tr.addMark(
      3,
      4,
      schema.marks.suggestion_insert.create({ id: 'sg1', author: '模型', time: '2026-11-30T10:00:00Z' })
    )
  )
  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].deleted, '旧句')
  assert.equal(pending[0].inserted, '新')

  const accepted = state.apply(resolveSuggestion(state, 'sg1', 'accept'))
  assert.equal(accepted.doc.textContent, '新子')
  assert.deepEqual(pendingSuggestions(accepted.doc), [])
})

test('rejecting removes the insertion and restores the struck text', () => {
  let state = at(recordingState([para('旧句子')]), 2)
  const options = { author: '模型', time: '2026-11-30T10:00:00Z' }
  state = state.apply(markDeleted(state, 1, 3, options, 'sg1'))
  state = state.apply(state.tr.insertText('新', 3))
  state = state.apply(
    state.tr.addMark(
      3,
      4,
      schema.marks.suggestion_insert.create({ id: 'sg1', author: '模型', time: '2026-11-30T10:00:00Z' })
    )
  )
  const rejected = state.apply(resolveSuggestion(state, 'sg1', 'reject'))
  assert.equal(rejected.doc.textContent, '旧句子')
  assert.deepEqual(pendingSuggestions(rejected.doc), [])
})

test('suggestReplacement is the model-facing entry point and records both sides', () => {
  const state = at(recordingState([para('这句话需要润色。')], false), 2)
  const tr = suggestReplacement(state, {
    from: 1,
    to: 5,
    text: '这一段需要润色',
    author: '模型',
    time: '2026-11-30T10:00:00Z'
  })
  assert.ok(tr)
  const next = state.apply(tr)
  const pending = pendingSuggestions(next.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].deleted, '这句话需')
  assert.equal(pending[0].inserted, '这一段需要润色')
  assert.equal(pending[0].author, '模型')
  // Both halves are in the document until the author decides: the new text
  // first, then the old, which a reviewer reads as a rewrite.
  assert.equal(next.doc.textContent, '这一段需要润色这句话需要润色。')
  // Accepting keeps only the new text.
  const accepted = next.apply(resolveSuggestion(next, pending[0].id, 'accept'))
  assert.equal(accepted.doc.textContent, '这一段需要润色要润色。')
})

test('suggestReplacement refuses a range that is not inside one textblock', () => {
  const state = recordingState([para('a'), para('b')], false)
  assert.equal(suggestReplacement(state, { from: 0, to: state.doc.content.size, text: 'x' }), null)
  assert.equal(suggestReplacement(state, { from: 5, to: 2, text: 'x' }), null)
})

test('a pure deletion suggestion keeps the text in the document', () => {
  const state = at(recordingState([para('删掉这句')], false), 2)
  const tr = suggestReplacement(state, { from: 1, to: 5, text: '' })
  const next = state.apply(tr)
  assert.equal(next.doc.textContent, '删掉这句')
  assert.equal(pendingSuggestions(next.doc)[0].deleted, '删掉这句')
})

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

test('inserting a figure places it after the current block, with an id and an empty caption', () => {
  let state = at(stateOf([para('正文')]), 2)
  state = state.apply(insertFigure(state, { src: 'data:image/png;base64,AA', alt: '图', width: 100, height: 50 }))
  const figure = state.doc.child(1)
  assert.equal(figure.type.name, 'figure')
  assert.ok(figure.attrs.id)
  assert.equal(figure.child(0).type.name, 'image')
  assert.equal(figure.child(0).attrs.width, 100)
  assert.equal(figure.child(1).type.name, 'figure_caption')
})

test('inserting a table builds a header row and a caption', () => {
  let state = at(stateOf([para('正文')]), 2)
  state = state.apply(insertTable(state, 3, 4))
  const block = state.doc.child(1)
  assert.equal(block.type.name, 'table_block')
  assert.equal(block.child(0).type.name, 'table_caption')
  const table = block.child(1)
  assert.equal(table.childCount, 3)
  assert.equal(table.child(0).childCount, 4)
  assert.equal(table.child(0).child(0).type.name, 'table_header')
  assert.equal(table.child(1).child(0).type.name, 'table_cell')
})

test('table commands add and merge cells through prosemirror-tables', () => {
  let state = at(stateOf([para('正文')]), 2)
  state = state.apply(insertTable(state, 2, 2))
  // The first cell's paragraph starts at 11 (paragraph 0, table_block 4,
  // caption 5..6, table 7, row 8, cell 9, paragraph 10), so 11 is inside it.
  let cellPos = 0
  state.doc.descendants((child, position) => {
    if (!cellPos && child.isTextblock && inTableAt(state, position)) cellPos = position + 1
    return true
  })
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cellPos)))
  assert.equal(inTable(state), true)

  state = state.apply(tableCommands.addRow(state))
  assert.equal(state.doc.child(1).child(1).childCount, 3, 'a row was added')

  // Put the cursor back in a cell before adding a column, since the added row
  // has no selection of its own.
  cellPos = 0
  state.doc.descendants((child, position) => {
    if (!cellPos && child.isTextblock && inTableAt(state, position)) cellPos = position + 1
    return true
  })
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cellPos)))
  state = state.apply(tableCommands.addColumn(state))
  assert.equal(state.doc.child(1).child(1).child(0).childCount, 3, 'a column was added')
})

test('footnotes are inserted at the cursor with their body in place', () => {
  let state = at(stateOf([para('正文')]), 3)
  state = state.apply(insertFootnote(state, '脚注'))
  const paragraph = state.doc.child(0)
  const footnote = paragraph.child(1)
  assert.equal(footnote.type.name, 'footnote')
  assert.equal(footnote.textContent, '脚注')
  // The caret ends up inside the note, ready to type.
  assert.ok(state.selection.from > 1)
})

test('citations and cross references are atoms with their attrs', () => {
  let state = at(stateOf([node('paragraph')]), 1)
  state = state.apply(insertCitation(state, ['a', 'b']))
  const citation = state.doc.child(0).child(0)
  assert.deepEqual(citation.attrs.ids, ['a', 'b'])

  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
  state = state.apply(insertCrossRef(state, 'fig-1', 'number'))
  let ref = null
  state.doc.descendants((child) => {
    if (child.type.name === 'cross_ref') ref = child
    return true
  })
  assert.equal(ref.attrs.target, 'fig-1')
  assert.equal(ref.attrs.form, 'number')
})

test('inline and display math keep their LaTeX', () => {
  let state = at(stateOf([node('paragraph')]), 1)
  state = state.apply(insertInlineMath(state, 'x^2'))
  assert.equal(state.doc.child(0).child(0).attrs.latex, 'x^2')

  state = state.apply(insertDisplayMath(state, '\\int_0^1 x\\,dx', 'eq-1'))
  const display = state.doc.child(1)
  assert.equal(display.type.name, 'math_display')
  assert.equal(display.attrs.id, 'eq-1')
})

test('currentBlock finds the block a cursor is in, including a caption', () => {
  const state = at(stateOf([para('正文')]), 1)
  assert.equal(currentBlock(state)?.node.type.name, 'paragraph')

  let withFigure = at(stateOf([para('正文')]), 1)
  withFigure = withFigure.apply(insertFigure(withFigure, { src: 'x', alt: '', width: 1, height: 1 }))
  const paragraphSize = withFigure.doc.child(0).nodeSize
  // figure(1) image(1) caption(1) → the caption's text start.
  const captionPos = paragraphSize + 1 + withFigure.doc.child(1).child(0).nodeSize + 1
  const inner = withFigure.apply(
    withFigure.tr.setSelection(TextSelection.create(withFigure.doc, captionPos))
  )
  assert.equal(currentBlock(inner)?.node.type.name, 'figure_caption')
})

// ---------------------------------------------------------------------------
// Decorations
// ---------------------------------------------------------------------------

test('decorations carry the derived numbers, not stored ones', () => {
  let state = stateOf([
    node('figure', { id: 'f1' }, [node('image', { src: 'x' }), node('figure_caption', null, [text('第一')])]),
    node('math_display', { id: 'e1', latex: 'x' }),
    para([
      node('citation', { ids: ['a'] }),
      node('cross_ref', { target: 'f1', form: 'label' }),
      node('footnote', { id: 'fn1' }, [para('注')])
    ])
  ])
  const decorations = buildDecorations(state).find(0, state.doc.content.size)
  const classes = decorations.map((decoration) => decoration.type?.attrs?.class ?? decoration.spec?.class ?? '')
  assert.ok(classes.includes('math-display-row'))
  assert.ok(classes.includes('citation-run'))
  assert.ok(classes.includes('cross-ref-run'))
  assert.ok(classes.includes('footnote-mark'))
})

// ---------------------------------------------------------------------------
// Numbering after real edits
// ---------------------------------------------------------------------------

test('deleting a figure through the editor renumbers the rest', () => {
  let state = stateOf([
    node('figure', { id: 'a' }, [node('image', { src: 'a' })]),
    node('figure', { id: 'b' }, [node('image', { src: 'b' })]),
    node('figure', { id: 'c' }, [node('image', { src: 'c' })])
  ])
  const before = numberDocument(state.doc)
  assert.equal(before.objects.get('c').number, '3')
  // Delete the first figure the way the view would.
  state = state.apply(state.tr.delete(0, state.doc.child(0).nodeSize))
  const after = numberDocument(state.doc)
  assert.deepEqual(
    [...after.objects.values()].map((object) => object.number),
    ['1', '2']
  )
  assert.equal(after.objects.get('c').number, '2')
})

test('inserting an equation in the middle renumbers the later ones', () => {
  let state = stateOf([node('math_display', { id: 'e1', latex: 'a' }), node('math_display', { id: 'e2', latex: 'b' })])
  assert.equal(numberDocument(state.doc).objects.get('e2').number, '2')
  state = state.apply(state.tr.insert(0, node('math_display', { id: 'e0', latex: 'c' })))
  const after = numberDocument(state.doc)
  assert.equal(after.objects.get('e1').number, '2')
  assert.equal(after.objects.get('e2').number, '3')
})

// ---------------------------------------------------------------------------
// Sanity: the editor's state has no stale numbers
// ---------------------------------------------------------------------------

test('the document contains no literal "图 3" number that could go stale', () => {
  const state = stateOf([
    node('figure', { id: 'f' }, [node('image', { src: 'x' }), node('figure_caption', null, [text('说明')])]),
    para([node('cross_ref', { target: 'f', form: 'label' })])
  ])
  const json = JSON.stringify(state.doc.toJSON())
  assert.ok(!json.includes('图 1'))
  assert.ok(!json.includes('(1)'))
})

// ---------------------------------------------------------------------------
// IME composition
// ---------------------------------------------------------------------------

test('a composition result recorded as a transaction still becomes one suggestion', () => {
  // An IME (Chinese, Japanese) never puts the committed text in a `keydown`;
  // the browser inserts it with `insertText` after composition ends, so the
  // recording plugin sees a replace step — not a keystroke. This is the case a
  // keydown-based implementation would miss entirely.
  // An empty paragraph: the test helper turns `''` into a space, so the node is
  // built directly.
  let state = at(recordingState([node('paragraph')]), 1)

  // While composing, each update *replaces* the provisional text the candidate
  // window showed; when the composition commits, the last one is all that is
  // left. ProseMirror models this as one `replace` step per update.
  for (const provisional of ['n', 'ni', 'nih', 'nihao', '你好']) {
    state = apply(state, state.tr.insertText(provisional, 1, state.doc.content.size - 1))
  }

  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1, 'the whole typed run is one suggestion')
  assert.equal(pending[0].inserted, '你好')
})

test('composition text that arrives in a single transaction is recorded whole', () => {
  // What Chromium actually does for a committed composition: one
  // `insertText` with the full string, not one per character.
  let state = at(recordingState([node('paragraph')]), 1)
  state = apply(state, state.tr.insertText('中文输入'))

  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].inserted, '中文输入')
  // And it is still one accept/reject decision.
  const accepted = state.apply(resolveSuggestion(state, pending[0].id, 'accept'))
  assert.equal(accepted.doc.textContent, '中文输入')
  const rejected = state.apply(resolveSuggestion(state, pending[0].id, 'reject'))
  assert.equal(rejected.doc.textContent, '')
})
