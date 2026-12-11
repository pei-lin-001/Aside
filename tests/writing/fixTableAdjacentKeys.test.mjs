/**
 * Backspace and Delete where a paragraph meets a table.
 *
 * The defect (docs/plan/writing-audit-table.md 1–2): the base keymap answered
 * these two presses by selecting the whole `table_block` as a node, and the next
 * keystroke replaced the table with the document's first block type — an h1. One
 * key press away from losing a table.
 *
 * Word's rule: a table and a paragraph never merge, so the key does nothing at a
 * written paragraph. An empty paragraph beside a table is a blank line, and
 * deleting it moves the caret into the table — except when it is the document's
 * last block, which is the line the page keeps for the caret.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { validate } from '../../src/shared/writing/schema/json.ts'
import { base, manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const cell = (value) => node('table_cell', null, [para(value)])
const row = (...cells) => node('table_row', null, cells)
const table = (...rows) =>
  node('table_block', { id: 't1' }, [node('table_caption'), node('table', null, rows)])
const figure = () =>
  node('figure', { id: 'f1' }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption')
  ])
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

const keymaps = [
  manuscriptKeymap(schema, { isRecording: () => false, suggestion: () => ({ author: '模型', time: 't' }) }),
  base()
]

function stateOf(children, plugins = keymaps) {
  return EditorState.create({ doc: docOf(children), plugins })
}

function at(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** The position of the first character of `text`. */
function startOf(state, text) {
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found < 0 && child.isText && child.text === text) found = pos
    return true
  })
  assert.ok(found > 0, `the fixture has no "${text}"`)
  return found
}

/** The start of the `nth` empty paragraph (0-based). */
function startOfEmptyParagraph(state, nth = 0) {
  let seen = -1
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found >= 0) return false
    if (child.type.name === 'paragraph' && child.content.size === 0) {
      seen += 1
      if (seen === nth) found = pos + 1
    }
    return true
  })
  assert.ok(found > 0, 'the fixture has no empty paragraph')
  return found
}

function press(state, key) {
  let current = state
  let transaction = null
  const event = { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault() {} }
  const view = {
    get state() {
      return current
    },
    dispatch(tr) {
      transaction = tr
      current = current.applyTransaction(tr).state
    },
    composing: false,
    endOfTextblock(direction, state) {
      const { $head, empty } = state.selection
      if (!empty || !$head.parent.isTextblock) return false
      return direction === 'backward'
        ? $head.parentOffset === 0
        : $head.parentOffset === $head.parent.content.size
    }
  }
  let handled = false
  for (const plugin of state.plugins) {
    const handler = plugin.props?.handleKeyDown
    if (!handler) continue
    if (handler.call(plugin, view, event) === true) {
      handled = true
      break
    }
  }
  return { state: current, handled, transaction }
}

const blockTypes = (state) => state.doc.toJSON().content.map((child) => child.type)
const hasTable = (state) => blockTypes(state).includes('table_block')

function assertValid(state, message) {
  const result = validate(state.doc, { referenceIds: new Set(), assetNames: null })
  assert.deepEqual(result.errors, [], `${message}: the document must stay saveable`)
}

// ---------------------------------------------------------------------------
// A written paragraph beside a table: nothing happens, and the table survives
// ---------------------------------------------------------------------------

test('Backspace at the start of a written paragraph after a table does nothing', () => {
  let state = stateOf([table(row(cell('A'), cell('B'))), para('后')])
  state = at(state, startOf(state, '后'))
  const before = state.doc.toJSON()

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true, 'the press is claimed, so the base keymap cannot select the table')
  assert.ok(pressed.transaction === null, 'nothing is dispatched')
  assert.deepEqual(pressed.state.doc.toJSON(), before, 'the document did not change')
  assertValid(pressed.state, 'Backspace beside a table')

  // The next character is a character, not a replacement of the table.
  const typed = pressed.state.apply(pressed.state.tr.insertText('x'))
  assert.equal(hasTable(typed), true, 'the table is still there after typing')
  assert.equal(typed.doc.textContent, 'ABx后')
})

test('Delete at the end of a written paragraph before a table does nothing', () => {
  let state = stateOf([para('前'), table(row(cell('A'), cell('B'))), para('后')])
  state = at(state, startOf(state, '前') + 1)
  const before = state.doc.toJSON()

  const pressed = press(state, 'Delete')
  assert.equal(pressed.handled, true)
  assert.ok(pressed.transaction === null)
  assert.deepEqual(pressed.state.doc.toJSON(), before)

  const typed = pressed.state.apply(pressed.state.tr.insertText('x'))
  assert.equal(hasTable(typed), true, 'the table is still there after typing')
  assert.equal(typed.doc.textContent, '前xAB后')
})

// ---------------------------------------------------------------------------
// An empty paragraph beside a table: the blank line goes, the caret moves in
// ---------------------------------------------------------------------------

test('Backspace on an empty paragraph after a table deletes the line and puts the caret in the last cell', () => {
  let state = stateOf([table(row(cell('A'), cell('B'))), para(), para('尾')])
  state = at(state, startOfEmptyParagraph(state))

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true)
  assert.deepEqual(blockTypes(pressed.state), ['table_block', 'paragraph'], 'the empty line is gone')
  assert.equal(pressed.state.doc.textContent, 'AB尾', 'no word was lost')
  const { $from } = pressed.state.selection
  assert.equal($from.parent.textContent, 'B', 'the caret is in the table\u2019s last cell')
  assert.equal($from.parentOffset, 1, 'the caret is at the end of that cell')
  assertValid(pressed.state, 'Backspace on a blank line after a table')
})

test('Delete on an empty paragraph before a table deletes the line and puts the caret in the first cell', () => {
  // A blank line between 头 and the table, made by an empty paragraph.
  let state = stateOf([para('头'), para(), table(row(cell('A'), cell('B'))), para('尾')])
  state = at(state, startOfEmptyParagraph(state))

  const pressed = press(state, 'Delete')
  assert.equal(pressed.handled, true)
  assert.deepEqual(blockTypes(pressed.state), ['paragraph', 'table_block', 'paragraph'], 'the empty line is gone')
  assert.equal(pressed.state.doc.textContent, '头AB尾')
  const { $from } = pressed.state.selection
  assert.equal($from.parent.textContent, 'A', 'the caret is in the table\u2019s first cell')
  assert.equal($from.parentOffset, 0, 'the caret is at the start of that cell')
  assertValid(pressed.state, 'Delete on a blank line before a table')
})

test('an empty paragraph after a table that is the document\u2019s last block stays', () => {
  // The page keeps one text block a caret can stand in, so the key does nothing.
  let state = stateOf([para('前'), table(row(cell('A'))) , para()])
  state = at(state, startOfEmptyParagraph(state))
  const before = state.doc.toJSON()

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true)
  assert.ok(pressed.transaction === null)
  assert.deepEqual(pressed.state.doc.toJSON(), before)
})

test('Backspace on an empty paragraph after a table puts the caret on the last line of the last cell', () => {
  // Two lines in the last cell: the caret has to reach the last one, not the cell
  // the blank line happened to point at.
  const twoLines = node('table_cell', null, [para('B1'), para('B2')])
  let state = stateOf([table(row(cell('A'), twoLines)), para(), para('尾')])
  state = at(state, startOfEmptyParagraph(state))

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true)
  assert.deepEqual(blockTypes(pressed.state), ['table_block', 'paragraph'], 'the empty line is gone')
  assert.equal(pressed.state.doc.textContent, 'AB1B2尾', 'no word was lost')
  const { $from } = pressed.state.selection
  assert.equal($from.parent.textContent, 'B2', 'the caret is on the last line of the last cell')
  assert.equal($from.parentOffset, 2, 'the caret is at the end of that line')
  assertValid(pressed.state, 'Backspace on a blank line after a table with two lines in its last cell')
})

test('Backspace on an empty paragraph after a table whose last cell ends in a block no caret fits in', () => {
  // This is the case that tells the two code paths apart: the caret target is read
  // from the table, and the last line a caret can stand on is the paragraph above
  // the equation. Reading the target off the wrong neighbour instead falls back to
  // the nearest position, which selects the whole last cell.
  const lastCell = node('table_cell', null, [para('B1'), node('math_display', { latex: 'x^2' })])
  let state = stateOf([table(row(cell('A'), lastCell)), para(), para('尾')])
  state = at(state, startOfEmptyParagraph(state))

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true)
  assert.equal(pressed.state.selection.empty, true, 'a caret, not a selected node')
  const { $from } = pressed.state.selection
  assert.equal($from.parent.textContent, 'B1', 'the caret is on the last line a caret can stand in')
  assert.equal($from.parentOffset, 2, 'the caret is at the end of that line')
})

// ---------------------------------------------------------------------------
// Only a table: a figure next to a paragraph keeps its old behaviour
// ---------------------------------------------------------------------------

test('a figure beside a paragraph is not this key\u2019s business', () => {
  // Only this keymap, without the base one: the base keymap answers the press
  // whenever ours declines it, so a shared state could never show what we
  // decided. The question is whether *our* binding claims the key.
  let state = stateOf([figure(), para('后')], [keymaps[0]])
  state = at(state, startOf(state, '后'))
  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, false, 'the key is left to the base keymap as before')
  assert.ok(pressed.transaction === null)
})

// ---------------------------------------------------------------------------
// The middle of a written paragraph beside a table: the key deletes a character
// ---------------------------------------------------------------------------

test('Backspace in the middle of a written paragraph after a table deletes a character', () => {
  let state = stateOf([table(row(cell('A'), cell('B'))), para('文字')])
  const caret = startOf(state, '文字') + 1
  state = at(state, caret)
  const before = state.doc.toJSON()

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, false, 'the press is left to the browser\u2019s own delete of one character')
  assert.ok(pressed.transaction === null, 'this keymap dispatches nothing')
  assert.deepEqual(pressed.state.doc.toJSON(), before, 'the document is untouched by the keymap')

  // What the browser does with a press no keymap claims: one character before
  // the caret goes.
  const typed = pressed.state.apply(pressed.state.tr.delete(caret - 1, caret))
  assert.equal(hasTable(typed), true, 'the table is still there')
  assert.equal(typed.doc.textContent, 'AB字', 'one character went, the rest stayed')
  assertValid(typed, 'Backspace inside a paragraph after a table')
})

test('Delete in the middle of a written paragraph before a table deletes a character', () => {
  let state = stateOf([para('文字'), table(row(cell('A'), cell('B')))])
  const caret = startOf(state, '文字') + 1
  state = at(state, caret)
  const before = state.doc.toJSON()

  const pressed = press(state, 'Delete')
  assert.equal(pressed.handled, false, 'the press is left to the browser\u2019s own delete of one character')
  assert.ok(pressed.transaction === null, 'this keymap dispatches nothing')
  assert.deepEqual(pressed.state.doc.toJSON(), before, 'the document is untouched by the keymap')

  const typed = pressed.state.apply(pressed.state.tr.delete(caret, caret + 1))
  assert.equal(hasTable(typed), true, 'the table is still there')
  assert.equal(typed.doc.textContent, '文AB', 'one character went, the rest stayed')
  assertValid(typed, 'Delete inside a paragraph before a table')
})
