/**
 * Character marks and block styles over a *range*, the way Word applies them.
 *
 * Three findings of docs/plan/writing-audit-text.md are pinned down here:
 *
 * 6. A partly bold selection lost its bold: `rangeHasMark` answers "is the mark
 *    anywhere in the range", so the command removed it instead of adding it.
 *    Word's rule is the opposite — one unformatted character and the whole
 *    selection takes the mark; only a wholly marked selection loses it.
 * 9. A block style applied to a multi-paragraph selection changed only the
 *    paragraph the caret was in.
 * 10. Superscript and subscript could sit on the same text.
 *
 * Same shape as `editor.test.mjs` and `fixLists.test.mjs`: the real schema, a
 * real `EditorState`, and the keymap plugin's own `handleKeyDown` — no DOM.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { validate } from '../../src/shared/writing/schema/json.ts'
import { base, manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { setHeading, toggleMark } from '../../src/renderer/src/writing/editor/commands.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const marked = (value, name) => schema.text(value, [schema.marks[name].create()])
const para = (...content) => node('paragraph', null, content)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

const keymaps = [
  manuscriptKeymap(schema, { isRecording: () => false, suggestion: () => ({ author: '模型', time: 't' }) }),
  base()
]

function stateOf(children) {
  return EditorState.create({ doc: docOf(children), plugins: keymaps })
}

function at(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

function select(state, from, to) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))
}

/** `EditorView.updateState`'s contract: apply, then every appended transaction. */
function apply(state, tr) {
  assert.ok(tr, 'the command produced no transaction')
  return state.applyTransaction(tr).state
}

/**
 * The text carrying `markName`, concatenated over the whole document.
 *
 * A marked run is its own text node, so the whole document is walked rather
 * than one child.
 */
function marksOf(state, markName) {
  let out = ''
  state.doc.descendants((item) => {
    if (item.isText && item.marks.some((mark) => mark.type.name === markName)) out += item.text
    return true
  })
  return out
}

/** A document shape as readable JSON: `type{level}(text)` per block, nested. */
function shape(item) {
  if (item.isText) return item.text
  const level = item.attrs.level !== undefined && item.attrs.level !== null ? `{${item.attrs.level}}` : ''
  const kids = []
  item.forEach((child) => kids.push(shape(child)))
  return `${item.type.name}${level}(${kids.join(' ')})`
}

function assertValid(state) {
  const result = validate(state.doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.errors.length, 0, `the document stayed schema-valid: ${JSON.stringify(result.errors)}`)
}

/** A document of `type(text)` blocks, one per string. */
function paragraphs(...values) {
  return values.map((value) => para(text(value)))
}

/**
 * The `KeyboardEvent` a key spec like `'Mod-Alt-1'` produces on macOS: the
 * keymap plugin reads the modifiers off the event (`Mod` is ⌘ here, which is
 * also what `prosemirror-keymap` resolves it to on this platform), so the
 * modifier cannot be part of `key`.
 */
function eventOf(spec) {
  const parts = spec.split('-')
  const event = {
    key: parts.pop(),
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() {}
  }
  for (const part of parts) {
    if (/^(mod|cmd|meta|m)$/i.test(part)) event.metaKey = true
    else if (/^a(lt)?$/i.test(part)) event.altKey = true
    else if (/^(c|ctrl|control)$/i.test(part)) event.ctrlKey = true
    else if (/^s(hift)?$/i.test(part)) event.shiftKey = true
    else throw new Error(`unrecognized modifier in ${spec}`)
  }
  return event
}

/**
 * Presses `spec` the way the view does: the first handler that claims it wins.
 * `endOfTextblock` answers from the selection, as in `fixLists.test.mjs`.
 */
function press(state, spec) {
  let current = state
  let transaction = null
  const event = eventOf(spec)
  const view = {
    get state() {
      return current
    },
    dispatch(tr) {
      transaction = tr
      current = current.applyTransaction(tr).state
    },
    composing: false,
    endOfTextblock(direction, viewState) {
      const { $head, empty } = viewState.selection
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

// ---------------------------------------------------------------------------
// 6. A mixed selection takes the mark; only a wholly marked one loses it
// ---------------------------------------------------------------------------

test('⌘B on a partly bold selection bolds all of it', () => {
  // "ab" plain, "cd" bold: one press used to strip the bold off "cd".
  const state = select(stateOf([para(text('ab'), marked('cd', 'strong'))]), 1, 5)
  const pressed = press(state, 'Mod-b')
  assert.equal(pressed.handled, true, 'the keymap claims ⌘B')
  assert.equal(marksOf(pressed.state, 'strong'), 'abcd', 'the whole selection is bold')
  assert.equal(pressed.state.doc.textContent, 'abcd', 'and no text was lost')
  assertValid(pressed.state)
})

test('⌘B on a wholly bold selection still takes the bold away', () => {
  // Regression: the second press must keep switching the mark off.
  const state = select(stateOf([para(marked('abcd', 'strong'))]), 1, 5)
  const pressed = press(state, 'Mod-b')
  assert.equal(pressed.handled, true)
  assert.equal(marksOf(pressed.state, 'strong'), '', 'the mark is gone')
  assert.equal(pressed.state.doc.textContent, 'abcd')
})

test('the toolbar’s bold command follows the same rule', () => {
  // `runAction('bold')` in index.ts is `toggleMark(state, 'strong')`.
  const state = select(stateOf([para(text('ab'), marked('cd', 'strong'))]), 1, 5)
  const bolded = apply(state, toggleMark(state, 'strong'))
  assert.equal(marksOf(bolded, 'strong'), 'abcd')
  const plain = apply(bolded, toggleMark(bolded, 'strong'))
  assert.equal(marksOf(plain, 'strong'), '')
})

test('⌘I on a partly italic selection italicises all of it, twice turns it off', () => {
  const state = select(stateOf([para(text('ab'), marked('cd', 'em'))]), 1, 5)
  const once = press(state, 'Mod-i')
  assert.equal(once.handled, true)
  assert.equal(marksOf(once.state, 'em'), 'abcd', 'every character is italic')
  const twice = press(once.state, 'Mod-i')
  assert.equal(marksOf(twice.state, 'em'), '', 'the second press takes it away')
})

test('a selection that starts inside a marked run only judges the selection', () => {
  // "ab" bold, "cd" plain; selecting "bcd" leaves both runs in the selection.
  const state = select(stateOf([para(marked('ab', 'strong'), text('cd'))]), 2, 5)
  const pressed = press(state, 'Mod-b')
  assert.equal(marksOf(pressed.state, 'strong'), 'abcd', 'the half that was plain is bold now')
})

test('a selection covering whole paragraphs bolds both of them', () => {
  // Word applies the mark to every paragraph the range touches.
  const state = select(stateOf([para(text('ab')), para(text('cd'))]), 1, 7)
  const pressed = press(state, 'Mod-b')
  assert.equal(marksOf(pressed.state, 'strong'), 'abcd')
})

test('a collapsed caret still stores the mark for the next character', () => {
  // Regression: the selection rule must not reach the stored-mark path.
  let state = at(stateOf([para(text('正文'))]), 2)
  state = apply(state, toggleMark(state, 'strong'))
  assert.equal(Boolean(state.storedMarks?.some((mark) => mark.type.name === 'strong')), true, 'the bar shows it as on')
  state = apply(state, state.tr.insertText('X'))
  assert.equal(marksOf(state, 'strong'), 'X', 'the typed character carries the mark')
  // And a second press turns it off again, for the *next* character only.
  let again = at(stateOf([para(text('正文'))]), 2)
  again = apply(again, toggleMark(again, 'strong'))
  const off = apply(again, toggleMark(again, 'strong'))
  assert.equal(Boolean(off.storedMarks?.some((mark) => mark.type.name === 'strong')), false)
  assert.equal(marksOf(off, 'strong'), '', 'the text already typed is untouched')
})

// ---------------------------------------------------------------------------
// 9. A heading level applies to every top-level block the selection touches
// ---------------------------------------------------------------------------

test('⌥⌘1 makes every paragraph of a multi-paragraph selection a heading', () => {
  const state = select(stateOf(paragraphs('甲', '乙', '丙')), 1, 5)
  const pressed = press(state, 'Mod-Alt-1')
  assert.equal(pressed.handled, true, 'the keymap claims ⌥⌘1')
  assert.equal(
    shape(pressed.state.doc),
    'doc(heading{1}(甲) heading{1}(乙) paragraph(丙))',
    'the two covered paragraphs became headings, the third did not'
  )
  const ids = []
  pressed.state.doc.forEach((child) => {
    if (child.type.name === 'heading') ids.push(String(child.attrs.id))
  })
  assert.equal(ids.length, 2)
  assert.ok(ids.every((id) => /\w+/.test(id)), 'each new heading got an id so it can be referenced')
  assert.notEqual(ids[0], ids[1], 'the ids are distinct')
  assert.deepEqual(
    [pressed.state.selection.from, pressed.state.selection.to],
    [1, 5],
    'the reader still has the same words selected, to pick another style'
  )
  assertValid(pressed.state)
})

test('the toolbar’s 标题 1 does the same through setHeading', () => {
  const state = select(stateOf([para(text('甲')), node('heading', { level: 2, id: 'h-old' }, [text('乙')])]), 1, 5)
  const applied = apply(state, setHeading(state, 1))
  assert.equal(shape(applied.doc), 'doc(heading{1}(甲) heading{1}(乙))')
  assert.equal(applied.doc.child(1).attrs.id, 'h-old', 'the existing heading kept its id')
})

test('正文 turns every heading of the selection back into a paragraph', () => {
  const state = select(
    stateOf([
      node('heading', { level: 1, id: 'h-a' }, [text('甲')]),
      para(text('乙')),
      node('heading', { level: 2, id: 'h-b' }, [text('丙')])
    ]),
    1,
    9
  )
  const pressed = press(state, 'Mod-Alt-0')
  assert.equal(pressed.handled, true)
  assert.equal(shape(pressed.state.doc), 'doc(paragraph(甲) paragraph(乙) paragraph(丙))')
})

test('正文 over a selection with no heading leaves the document alone', () => {
  // Regression: the single-block command returns null there, and so must this.
  const state = select(stateOf(paragraphs('甲', '乙')), 1, 5)
  assert.equal(setHeading(state, 0), null)
  const pressed = press(state, 'Mod-Alt-0')
  assert.equal(pressed.handled, false, 'nothing claims the key, as before')
})

test('blocks that are not body paragraphs are left as they are', () => {
  // A quote is a top-level block, but neither a paragraph nor a heading: the
  // audit keeps it out of scope, so only the paragraph before it changes.
  const state = select(
    stateOf([para(text('甲')), node('blockquote', null, [para(text('引文'))]), para(text('乙'))]),
    1,
    6
  )
  const applied = apply(state, setHeading(state, 2))
  assert.equal(
    shape(applied.doc),
    'doc(heading{2}(甲) blockquote(paragraph(引文)) paragraph(乙))'
  )
  assertValid(applied)
})

test('the manuscript title keeps its own rule', () => {
  // Regression: a caret in the title still turns the title itself into a
  // heading (and 正文 turns it into a paragraph) — unchanged.
  let state = at(stateOf([node('title', null, [text('题')]), para(text('甲'))]), 2)
  state = apply(state, setHeading(state, 1))
  assert.equal(shape(state.doc), 'doc(heading{1}(题) paragraph(甲))')
  let back = at(stateOf([node('title', null, [text('题')]), para(text('甲'))]), 2)
  back = apply(back, setHeading(back, 0))
  assert.equal(shape(back.doc), 'doc(paragraph(题) paragraph(甲))')
})

test('paragraphs inside list items keep their own rule', () => {
  // Regression: a list item's paragraph is the list's shape, not a body block —
  // `list_item` requires a paragraph first, so the command leaves it alone. A
  // selection over two items must not reach into them.
  const item = (...blocks) => node('list_item', null, blocks)
  const state = select(
    stateOf([node('bullet_list', null, [item(para(text('一'))), item(para(text('二')))])]),
    3,
    9
  )
  const applied = apply(state, setHeading(state, 1))
  assert.equal(
    shape(applied.doc),
    'doc(bullet_list(list_item(paragraph(一)) list_item(paragraph(二))))'
  )
  assertValid(applied)
})

test('a caret in one paragraph still changes just that paragraph', () => {
  // Regression: the plain caret case the command always handled.
  const state = select(stateOf(paragraphs('甲', '乙')), 2, 2)
  const applied = apply(state, setHeading(state, 3))
  assert.equal(shape(applied.doc), 'doc(heading{3}(甲) paragraph(乙))')
})

// ---------------------------------------------------------------------------
// 10. Superscript and subscript are one slot
// ---------------------------------------------------------------------------

test('上标 takes 下标 away and the other way round', () => {
  const start = select(stateOf([para(text('x'))]), 1, 2)
  const sup = apply(start, toggleMark(start, 'sup'))
  assert.equal(marksOf(sup, 'sup'), 'x', '上标 applied')
  const sub = apply(sup, toggleMark(sup, 'sub'))
  assert.equal(marksOf(sub, 'sub'), 'x', '下标 applied')
  assert.equal(marksOf(sub, 'sup'), '', 'and 上标 is gone')

  const backAgain = apply(sub, toggleMark(sub, 'sup'))
  assert.equal(marksOf(backAgain, 'sup'), 'x')
  assert.equal(marksOf(backAgain, 'sub'), '', 'and 下标 is gone')
})

test('上标 removes 下标 from the whole selection, not only where it is', () => {
  const state = select(stateOf([para(text('ab'), marked('cd', 'sub'))]), 1, 5)
  const applied = apply(state, toggleMark(state, 'sup'))
  assert.equal(marksOf(applied, 'sup'), 'abcd')
  assert.equal(marksOf(applied, 'sub'), '')
})

test('a collapsed caret does not stack 上标 and 下标 either', () => {
  let state = at(stateOf([para(text('x'))]), 2)
  state = apply(state, toggleMark(state, 'sub'))
  state = apply(state, toggleMark(state, 'sup'))
  state = apply(state, state.tr.insertText('y'))
  assert.equal(marksOf(state, 'sup'), 'y')
  assert.equal(marksOf(state, 'sub'), '', 'the two marks never coexist')
})

test('bold and italic still stack, and off is still off', () => {
  // Regression: the exclusion is between 上标 and 下标 only.
  let state = select(stateOf([para(text('x'))]), 1, 2)
  state = apply(state, toggleMark(state, 'strong'))
  state = apply(state, toggleMark(state, 'em'))
  assert.equal(marksOf(state, 'strong'), 'x')
  assert.equal(marksOf(state, 'em'), 'x')
  state = apply(state, toggleMark(state, 'em'))
  assert.equal(marksOf(state, 'em'), '')
  assert.equal(marksOf(state, 'strong'), 'x', 'turning italic off left bold alone')
})
