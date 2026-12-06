/**
 * Enter and Backspace at the edges of a list item.
 *
 * The defect this pins down (docs/plan/writing-audit-text.md 1–4): Enter on an
 * empty item split the list in two and the items below restarted at 1, and
 * Backspace at the start of an item joined that item *into* the one above it —
 * one `list_item` with two paragraphs, the second item's bullet gone.
 *
 * Word's rule is one rule for both keys: the list's own formatting is what the key
 * takes away first. The item leaves the list, the words stay, and the items below
 * keep the numbers they already had.
 *
 * Same shape as `editor.test.mjs`: a real `EditorState`, the real schema, and the
 * keymap plugin's own `handleKeyDown` — no DOM.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { validate } from '../../src/shared/writing/schema/json.ts'
import { base, manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const item = (...blocks) => node('list_item', null, blocks)
const bullets = (...items) => node('bullet_list', null, items)
const numbers = (order, ...items) => node('ordered_list', { order }, items)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

/** The keymap the editor uses, in front of the base keymap (as `index.ts` wires it). */
const keymaps = [
  manuscriptKeymap(schema, { isRecording: () => false, suggestion: () => ({ author: '模型', time: 't' }) }),
  base()
]

function stateOf(children) {
  const doc = docOf(children)
  return EditorState.create({ doc, plugins: keymaps })
}

/** The caret at `pos`, or an empty paragraph's start when `pos` is omitted. */
function at(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** The position of the first character of `text` in the document. */
function startOf(state, text) {
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found < 0 && child.isText && child.text === text) found = pos
    return true
  })
  assert.ok(found > 0, `the fixture has no "${text}" to put the caret in`)
  return found
}

/** The caret in an empty paragraph that comes after `after` in the document. */
function startOfEmptyParagraph(state) {
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found < 0 && child.type.name === 'paragraph' && child.content.size === 0) found = pos + 1
    return true
  })
  assert.ok(found > 0, 'the fixture has no empty paragraph')
  return found
}

/**
 * Presses `key` the way the view does: the first handler that claims it wins.
 * `endOfTextblock` answers from the selection — the base keymap asks the view
 * whether the caret is at the block's edge, and a stub that always says yes makes
 * every join look possible.
 */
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

/** A document shape as readable JSON: `type(text)` per block, nested. */
function shape(node) {
  if (node.isText) return node.text
  const kids = []
  node.forEach((child) => kids.push(shape(child)))
  return `${node.type.name}(${kids.join(' ')})`
}

/** Every ordered list, with the number each of its items shows. */
function numbersShown(doc) {
  const shown = []
  doc.forEach((block) => {
    if (block.type.name !== 'ordered_list') return
    const order = Number(block.attrs.order ?? 1)
    block.forEach((listItem, _offset, index) => {
      shown.push({ text: listItem.textContent, number: order + index })
    })
  })
  return shown
}

function assertValid(state, message) {
  const result = validate(state.doc, { referenceIds: new Set(), assetNames: null })
  assert.deepEqual(result.errors, [], `${message}: the document must stay saveable`)
}

// ---------------------------------------------------------------------------
// a) Enter on an empty item: the item leaves the list, the numbers below stay
// ---------------------------------------------------------------------------

test('Enter on an empty middle item leaves the list and keeps the numbers below', () => {
  // 1. 2. [empty] 3. — the reader presses Enter on the empty second item.
  let state = stateOf([numbers(1, item(para('一')), item(para()), item(para('三')))])
  state = at(state, startOfEmptyParagraph(state))
  assert.equal(state.selection.$from.parent.content.size, 0, 'the caret is in the empty item')
  const before = state.doc.textContent

  const pressed = press(state, 'Enter')
  assert.equal(pressed.handled, true, 'Enter on an empty item is our key')

  // The empty item is a body paragraph now, and 三 is still the third number.
  assert.equal(
    shape(pressed.state.doc),
    'doc(ordered_list(list_item(paragraph(一))) paragraph() ordered_list(list_item(paragraph(三))))'
  )
  assert.deepEqual(
    numbersShown(pressed.state.doc),
    [{ text: '一', number: 1 }, { text: '三', number: 3 }],
    'the item below kept its own number'
  )
  assert.equal(pressed.state.doc.textContent, before, 'no word was lost')
  assert.equal(pressed.state.selection.$from.parent.type.name, 'paragraph', 'the caret is in the new paragraph')
  assert.equal(pressed.state.selection.$from.parent.content.size, 0)
  assertValid(pressed.state, 'Enter on an empty item')
})

test('Enter on an empty first item leaves the list and the rest keeps counting', () => {
  let state = stateOf([numbers(1, item(para()), item(para('二')), item(para('三')))])
  state = at(state, startOfEmptyParagraph(state))
  const pressed = press(state, 'Enter')
  assert.equal(
    shape(pressed.state.doc),
    'doc(paragraph() ordered_list(list_item(paragraph(二)) list_item(paragraph(三))))'
  )
  assert.deepEqual(
    numbersShown(pressed.state.doc),
    [{ text: '二', number: 2 }, { text: '三', number: 3 }]
  )
  assertValid(pressed.state, 'Enter on the empty first item')
})

test('Enter on an empty last item ends the list, as it already did', () => {
  let state = stateOf([numbers(1, item(para('一')), item(para()))])
  state = at(state, startOfEmptyParagraph(state))
  const pressed = press(state, 'Enter')
  assert.equal(shape(pressed.state.doc), 'doc(ordered_list(list_item(paragraph(一))) paragraph())')
  assertValid(pressed.state, 'Enter on the empty last item')
})

test('Enter on a written item still splits it', () => {
  let state = stateOf([bullets(item(para('一二')))])
  state = at(state, startOf(state, '一二') + 1)
  const pressed = press(state, 'Enter')
  assert.equal(
    shape(pressed.state.doc),
    'doc(bullet_list(list_item(paragraph(一)) list_item(paragraph(二))))'
  )
  assertValid(pressed.state, 'Enter inside a written item')
})

// ---------------------------------------------------------------------------
// b) Backspace at the start of a written item: out of the list, words kept
// ---------------------------------------------------------------------------

test('Backspace at the start of a non-first item leaves the list instead of joining the item above', () => {
  let state = stateOf([numbers(1, item(para('一')), item(para('二')), item(para('三')))])
  state = at(state, startOf(state, '二'))
  assert.equal(state.selection.$from.parentOffset, 0, 'the caret is at the item start')

  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true, 'the press is ours')
  assert.equal(
    shape(pressed.state.doc),
    'doc(ordered_list(list_item(paragraph(一))) paragraph(二) ordered_list(list_item(paragraph(三))))',
    '二 left the list as a paragraph; it was not merged into 一'
  )
  assert.deepEqual(numbersShown(pressed.state.doc), [{ text: '一', number: 1 }, { text: '三', number: 3 }])
  assert.equal(pressed.state.selection.$from.parent.textContent, '二', 'the caret stayed with the words')
  assert.equal(pressed.state.selection.$from.parentOffset, 0)
  assertValid(pressed.state, 'Backspace at a list item start')
})

test('Backspace on that paragraph then joins it with the paragraph above', () => {
  let state = stateOf([numbers(1, item(para('一')), item(para('二')))])
  state = at(state, startOf(state, '二'))
  state = press(state, 'Backspace').state
  assert.equal(
    shape(state.doc),
    'doc(ordered_list(list_item(paragraph(一))) paragraph(二))',
    'the first press only leaves the list'
  )

  const again = press(state, 'Backspace')
  assert.equal(again.handled, true)
  assert.equal(again.state.selection.$from.parentOffset, 2, 'the caret sits after the joined words')
  assert.equal(
    shape(again.state.doc),
    'doc(ordered_list(list_item(paragraph(一二))))',
    'the second press joins the words into the item above'
  )
})

// ---------------------------------------------------------------------------
// c) Backspace on the first item: the same, with nothing above it in the list
// ---------------------------------------------------------------------------

test('Backspace at the start of the first item leaves the list and the list below keeps counting', () => {
  let state = stateOf([para('前'), numbers(1, item(para('一')), item(para('二')), item(para('三')))])
  state = at(state, startOf(state, '一'))
  const pressed = press(state, 'Backspace')
  assert.equal(
    shape(pressed.state.doc),
    'doc(paragraph(前) paragraph(一) ordered_list(list_item(paragraph(二)) list_item(paragraph(三))))'
  )
  assert.deepEqual(numbersShown(pressed.state.doc), [{ text: '二', number: 2 }, { text: '三', number: 3 }])
  assertValid(pressed.state, 'Backspace on the first item')
})

// ---------------------------------------------------------------------------
// d) Backspace on an empty item: the item goes, the words above stay
// ---------------------------------------------------------------------------

test('Backspace at an empty item leaves the list without touching the item above', () => {
  let state = stateOf([bullets(item(para('一')), item(para()), item(para('三')))])
  state = at(state, startOfEmptyParagraph(state))
  const pressed = press(state, 'Backspace')
  assert.equal(
    shape(pressed.state.doc),
    'doc(bullet_list(list_item(paragraph(一))) paragraph() bullet_list(list_item(paragraph(三))))'
  )
  assert.equal(pressed.state.doc.textContent, '一三', 'the words of the other items are untouched')
  assert.equal(pressed.state.selection.$from.parent.content.size, 0, 'the caret is in the new paragraph')
  assertValid(pressed.state, 'Backspace at an empty item')
})

// ---------------------------------------------------------------------------
// e) The ordinary cases are not affected
// ---------------------------------------------------------------------------

test('Backspace inside a line is still left to the browser', () => {
  // No command handles a caret in the middle of a line: the browser deletes the
  // character, which is what keeps the input method and the spell checker working.
  let state = stateOf([para('abc')])
  state = at(state, 3)
  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, false)
  assert.equal(pressed.state.doc.textContent, 'abc', 'nothing was restructured')
})

test('Backspace at the start of a body paragraph still joins it with the one above', () => {
  let state = stateOf([para('甲'), para('乙')])
  state = at(state, startOf(state, '乙'))
  const pressed = press(state, 'Backspace')
  assert.equal(shape(pressed.state.doc), 'doc(paragraph(甲乙))')
})

test('Backspace with a selection still deletes the selection', () => {
  let state = stateOf([para('abc')])
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 3)))
  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true)
  assert.equal(pressed.state.doc.textContent, 'c')
})

test('a recording session keeps its own Backspace', () => {
  // Suggestion mode marks a deletion; the list edge must not take the key from it.
  const recording = manuscriptKeymap(schema, {
    isRecording: () => true,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  const doc = docOf([bullets(item(para('一')), item(para('二')))])
  let state = EditorState.create({ doc, plugins: [recording] })
  state = at(state, startOf(state, '二'))
  let transaction = null
  const handled = recording.props.handleKeyDown.call(
    recording,
    { state, dispatch: (tr) => (transaction = tr), composing: false },
    { key: 'Backspace', preventDefault() {} }
  )
  assert.equal(handled, true, 'the press is claimed, and nothing is marked as deleted')
  state = state.applyTransaction(transaction ?? state.tr).state
  assert.equal(
    shape(state.doc),
    'doc(bullet_list(list_item(paragraph(一))) paragraph(二))',
    'the list edge restructures in suggestion mode too'
  )
  let marked = false
  state.doc.descendants((child) => {
    if (child.marks.some((mark) => mark.type.name === 'suggestion_delete')) marked = true
    return true
  })
  assert.equal(marked, false, 'a structural key writes no suggestion mark')
})

// ---------------------------------------------------------------------------
// Nested lists: one level up, not out of the list
// ---------------------------------------------------------------------------

test('Enter on an empty second-level item steps up one level', () => {
  const doc = docOf([
    bullets(item(para('一'), bullets(item(para('甲')), item(para()))))
  ])
  let state = EditorState.create({ doc, plugins: keymaps })
  state = at(state, startOfEmptyParagraph(state))
  const pressed = press(state, 'Enter')
  assert.equal(pressed.handled, true)
  // The empty item is a top-level item now; the outer list is still one list.
  assert.equal(
    shape(pressed.state.doc),
    'doc(bullet_list(list_item(paragraph(一) bullet_list(list_item(paragraph(甲)))) list_item(paragraph())))',
    'the empty item stepped up one level and the inner list stayed'
  )
  assert.equal(state.doc.textContent, pressed.state.doc.textContent, 'no word was lost')
  assertValid(pressed.state, 'Enter on an empty second-level item')
})

test('Backspace at the start of a second-level item steps up one level', () => {
  const doc = docOf([bullets(item(para('一'), bullets(item(para('甲')))))])
  let state = EditorState.create({ doc, plugins: keymaps })
  state = at(state, startOf(state, '甲'))
  const pressed = press(state, 'Backspace')
  assert.equal(pressed.handled, true)
  assert.equal(
    shape(pressed.state.doc),
    'doc(bullet_list(list_item(paragraph(一)) list_item(paragraph(甲))))',
    '甲 became an item of the outer list; it did not join 一'
  )
  assert.equal(pressed.state.selection.$from.parent.textContent, '甲')
  assertValid(pressed.state, 'Backspace on a second-level item')
})
