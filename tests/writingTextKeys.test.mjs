/**
 * The text group's keys and input rules, without a DOM.
 *
 * Each case drives the plugin's own handler with the arguments the view would
 * give it (`handleKeyDown`, `handleTextInput`, `handleTripleClick`), so what is
 * pinned down here is the behaviour the reader gets, not a description of it.
 * The end-to-end file `e2e/writing-text.e2e.mjs` covers the same rules with real
 * keys and a real mouse.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { baseKeymap } from 'prosemirror-commands'
import { GapCursor } from 'prosemirror-gapcursor'
import { history, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../src/shared/writing/schema/schema.ts'
import { insertFootnote, insertTable } from '../src/renderer/src/writing/editor/commands.ts'
import { manuscriptKeymap } from '../src/renderer/src/writing/editor/keymap.ts'
import {
  footnoteExit,
  footnoteKeysPlugin,
  noteStartAt,
  listTabPlugin,
  mathRulePlugin,
  textPlugins,
  tripleClickPlugin
} from '../src/renderer/src/writing/editor/text/keys.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value === '' ? ' ' : value)
const para = (value) =>
  node('paragraph', null, typeof value === 'string' ? (value ? [text(value)] : []) : value)
const item = (value, extra = []) => node('list_item', null, [para(value), ...extra])
const bullets = (...items) => node('bullet_list', null, items)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)
const stateOf = (children) => EditorState.create({ doc: docOf(children) })

/** A view stub: the plugin reads and dispatches, nothing else. */
function viewOf(state) {
  const view = {
    state,
    composing: false,
    dispatched: [],
    dispatch(transaction) {
      view.dispatched.push(transaction)
      view.state = view.state.applyTransaction(transaction).state
    },
    focus() {}
  }
  return view
}

/** The position of the first character of `needle`, inside a collapsed caret. */
function caretIn(state, needle) {
  let pos = -1
  state.doc.descendants((current, at) => {
    if (pos >= 0) return false
    if (current.isText && current.text.includes(needle)) {
      pos = at + current.text.indexOf(needle)
      return false
    }
    return true
  })
  assert.ok(pos > 0, `文档里没有「${needle}」`)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** A key event as `keymap` reads it, with the modifiers of an ordinary press. */
function keyEvent(key, extra = {}) {
  return {
    key,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    preventDefault() {},
    ...extra
  }
}

/** True when the binding claimed the key; the transaction is in `view.dispatched`. */
function press(plugin, view, key, extra = {}) {
  return plugin.props.handleKeyDown.call(plugin, view, keyEvent(key, extra)) === true
}

// ---------------------------------------------------------------------------
// Tab and ⇧Tab in a list
// ---------------------------------------------------------------------------

test('Tab sinks the list item the caret is in', () => {
  const plugin = listTabPlugin(schema)
  const view = viewOf(caretIn(stateOf([bullets(item('第一项'), item('第二项'))]), '第二项'))

  const handled = press(plugin, view, 'Tab')
  assert.equal(handled, true, 'the key was not claimed')
  assert.equal(view.dispatched.length, 1, 'nothing was applied')

  const list = view.state.doc.child(0)
  assert.equal(list.childCount, 1, '第二项 is no longer a sibling of 第一项')
  const nested = list.child(0).child(1)
  assert.equal(nested.type.name, 'bullet_list', '第一项 did not grow a nested list')
  assert.equal(nested.textContent, '第二项')
  assert.equal(view.state.selection.$from.parent.textContent, '第二项', 'the caret stayed with the words')
})

test('⇧Tab lifts the item back out of the nested list', () => {
  const plugin = listTabPlugin(schema)
  const nested = bullets(item('第一项', [bullets(item('第二项'))]))
  const view = viewOf(caretIn(stateOf([nested]), '第二项'))

  const handled = press(plugin, view, 'Tab', { shiftKey: true })
  assert.equal(handled, true)
  const list = view.state.doc.child(0)
  assert.equal(list.childCount, 2, '第二项 did not come back to the first level')
  assert.equal(list.child(1).textContent, '第二项')
})

test('Tab outside a list inserts nothing, dispatchless, and keeps the focus in the page', () => {
  const plugin = listTabPlugin(schema)
  const view = viewOf(caretIn(stateOf([para('正文一句')]), '正文一句'))
  const before = view.state.doc.toJSON()

  // Claimed (`true`) so Chromium does not walk the focus to the next control;
  // nothing dispatched, because the page has no indent of its own.
  assert.equal(press(plugin, view, 'Tab'), true)
  assert.equal(press(plugin, view, 'Tab', { shiftKey: true }), true)
  assert.equal(view.dispatched.length, 0)
  assert.deepEqual(view.state.doc.toJSON(), before)
})

test('Tab inside a table cell is left to the table binding, which still advances', () => {
  let state = caretIn(stateOf([para('正文')]), '正文')
  state = state.apply(insertTable(state, 2, 2))
  // The first cell of the header row, an empty paragraph inside it.
  let cell = -1
  state.doc.descendants((current, at) => {
    if (cell >= 0) return false
    if (current.type.name === 'table_header') {
      cell = at + 2
      return false
    }
    return true
  })
  assert.ok(cell > 0, 'the document has a table')
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cell)))

  const plugin = listTabPlugin(schema)
  const view = viewOf(state)
  assert.equal(press(plugin, view, 'Tab'), false, 'the text group took a table cell’s Tab')
  assert.equal(view.dispatched.length, 0)

  // The manuscript keymap still owns it: Tab advances to the next cell.
  const keymap = manuscriptKeymap(schema, {
    isRecording: () => false,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  /** The column of the row the caret is in. */
  const column = (current) => {
    const $from = current.selection.$from
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type.name === 'table_row') return $from.index(depth)
    }
    return -1
  }
  assert.equal(column(view.state), 0, 'not in the first cell to begin with')
  const handled = keymap.props.handleKeyDown.call(keymap, view, keyEvent('Tab'))
  assert.equal(handled, true, 'the table lost its Tab')
  assert.equal(column(view.state), 1, 'the caret did not move to the next cell')
})

// ---------------------------------------------------------------------------
// `$…$` → math_inline
// ---------------------------------------------------------------------------

/** Types `input` one character at a time through the plugin's own handler. */
function typeInto(plugins, input) {
  let state = EditorState.create({ doc: docOf([para('')]), plugins })
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)))
  const view = viewOf(state)
  for (const character of input) {
    const rule = plugins[0]
    const from = view.state.selection.from
    const handled = rule.props.handleTextInput?.call(rule, view, from, from, character)
    if (!handled) view.dispatch(view.state.tr.insertText(character))
  }
  return view.state
}

test('a closed `$…$` becomes an inline formula and keeps the words around it', () => {
  const state = typeInto([mathRulePlugin(schema)], '质能方程 $E=mc^2$ 就这样')
  const block = state.doc.child(0)
  assert.deepEqual(
    block.content.content.map((child) => child.type.name),
    ['text', 'math_inline', 'text']
  )
  const formula = block.child(1)
  assert.equal(formula.attrs.latex, 'E=mc^2')
  assert.equal(block.child(0).text, '质能方程 ')
  assert.equal(block.child(2).text, ' 就这样')

  // The markers are gone and the caret sits right after the formula, so the
  // rest of the sentence is typed outside it.
  const alone = typeInto([mathRulePlugin(schema)], '$E=mc^2$')
  assert.equal(alone.selection.from, 1 + alone.doc.child(0).child(0).nodeSize)
})

test('`$$` and an empty middle do not make a formula', () => {
  const state = typeInto([mathRulePlugin(schema)], '$$')
  assert.equal(state.doc.child(0).textContent, '$$')
  assert.equal(state.doc.child(0).childCount, 1, '`$$` became a node')

  const empty = typeInto([mathRulePlugin(schema)], '$$$')
  assert.equal(empty.doc.child(0).textContent, '$$$')

  const spaces = typeInto([mathRulePlugin(schema)], '$  $')
  assert.equal(spaces.doc.child(0).textContent, '$  $', 'a formula of spaces is not a formula')
})

test('the full-width ￥ is not a formula marker', () => {
  const state = typeInto([mathRulePlugin(schema)], '总价 ￥12￥ 元')
  assert.equal(state.doc.child(0).textContent, '总价 ￥12￥ 元')
  assert.equal(state.doc.child(0).childCount, 1, '￥…￥ became a formula')
})

test('⌘Z right after the conversion brings the typed markers back', () => {
  const keymap = manuscriptKeymap(schema, {
    isRecording: () => false,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  const plugins = [mathRulePlugin(schema), history(), keymap]
  const state = typeInto(plugins, '$E=mc^2$')
  assert.equal(state.doc.child(0).child(0).type.name, 'math_inline')

  // The real binding: an input rule that has just fired is undone by
  // `undoInputRule`, which writes the typed characters back.
  const view = viewOf(state)
  const handled = keymap.props.handleKeyDown.call(view, view, keyEvent('z', { metaKey: true }))
  assert.equal(handled, true, '⌘Z was not claimed')
  assert.equal(view.state.doc.child(0).textContent, '$E=mc^2$', 'the typed markers did not come back')
  assert.equal(view.state.doc.child(0).childCount, 1)
})

// ---------------------------------------------------------------------------
// Footnoting: the caret goes in, Esc and → come out
// ---------------------------------------------------------------------------

test('inserting a footnote leaves the caret inside its own paragraph', () => {
  const state = caretIn(stateOf([para('正文提到一句')]), '正文')
  const next = state.apply(insertFootnote(state))
  const $from = next.selection.$from
  assert.equal($from.parent.type.name, 'paragraph', 'the caret is not in a paragraph')
  assert.equal($from.parent.textContent, '', 'the caret is in the wrong paragraph')
  assert.equal($from.node($from.depth - 1).type.name, 'footnote', 'the paragraph is not the note’s')
  assert.equal($from.parentOffset, 0)
})

test('Esc leaves the footnote, and so does → at its end', () => {
  const state = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = state.apply(insertFootnote(state, '脚注内容'))
  // The caret is at the start of the note's text after the insertion; +4 puts
  // it at the end of 脚注内容.
  const atEnd = withNote.apply(
    withNote.tr.setSelection(TextSelection.create(withNote.doc, withNote.selection.from + 4))
  )
  assert.equal(atEnd.selection.$from.parent.textContent, '脚注内容', 'the caret is not in the note')

  const plugin = footnoteKeysPlugin()
  const view = viewOf(atEnd)
  assert.equal(press(plugin, view, 'Escape'), true, 'Esc was not claimed')
  const $after = view.state.selection.$from
  assert.equal($after.depth, 1, 'Esc left the caret inside a note or a nested block')
  assert.equal($after.parent.type.name, 'paragraph', 'the caret is not back on the sentence')

  // What the reader sees: the next character belongs to the sentence, not to
  // the note.
  view.dispatch(view.state.tr.insertText('X'))
  const outer = view.state.doc.child(0)
  assert.equal(outer.textContent, '脚注内容X正文提到一句', 'the character did not land after the marker')
  let noteText = null
  view.state.doc.descendants((current) => {
    if (current.type.name === 'footnote') noteText = current.textContent
    return true
  })
  assert.equal(noteText, '脚注内容', 'the note lost or gained words')
})

test('→ in the middle of a note stays in it; at the end it steps out', () => {
  const start = caretIn(stateOf([para('甲')]), '甲')
  const withNote = start.apply(insertFootnote(start, '脚注'))
  const plugin = footnoteKeysPlugin()

  // The insertion leaves the caret at the start of the note.
  const middle = viewOf(withNote)
  assert.equal(press(plugin, middle, 'ArrowRight'), false, '→ claimed a key in the middle of a note')

  const atEnd = withNote.apply(
    withNote.tr.setSelection(TextSelection.create(withNote.doc, withNote.selection.from + 2))
  )
  assert.equal(atEnd.selection.$from.parent.textContent, '脚注')
  assert.equal(atEnd.selection.$from.parentOffset, 2, 'not at the end of the note’s text')

  const endView = viewOf(atEnd)
  assert.equal(press(plugin, endView, 'ArrowRight'), true, '→ did not leave the note at its end')
  assert.equal(endView.state.selection.$from.depth, 1, 'the caret is still inside the note')
  endView.dispatch(endView.state.tr.insertText('乙'))
  assert.equal(endView.state.doc.child(0).textContent, '脚注乙甲', 'the character did not land after the marker')
})

// Chromium has no editing position at the note's first character: it snaps it
// to the end of the sentence before the marker, so the keys that mean something
// there are applied to the editor's own selection instead. The e2e file
// (`e2e/writing-footnote.e2e.mjs`) proves the same thing with real keys; these
// pin the positions the plugin decides on.

test('the note’s first position is recognised, and only that one', () => {
  const base = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = base.apply(insertFootnote(base, '脚注内容'))
  // The caret is at the note's first character after the insertion.
  const atStart = withNote.apply(
    withNote.tr.setSelection(TextSelection.near(withNote.doc.resolve(withNote.selection.from)))
  )
  const notePos = noteStartAt(atStart)
  assert.equal(typeof notePos, 'number', 'the note’s start was not recognised')
  assert.equal(atStart.doc.nodeAt(notePos).type.name, 'footnote', 'that is not where the note is')

  // One character in, or in the sentence before it, it is not the note's start.
  const oneIn = withNote.apply(
    withNote.tr.setSelection(TextSelection.create(withNote.doc, withNote.selection.from + 1))
  )
  assert.equal(noteStartAt(oneIn), null, 'one character into the note is not its start')
  assert.equal(noteStartAt(base), null, 'a caret in the sentence was taken for the note’s start')
})

test('Backspace at the note’s start moves the caret out and deletes nothing', () => {
  const base = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = base.apply(insertFootnote(base, '脚注内容'))
  const plugin = footnoteKeysPlugin()
  const view = viewOf(withNote)

  assert.equal(press(plugin, view, 'Backspace'), true, 'Backspace was not claimed')
  assert.equal(view.state.doc.eq(withNote.doc), true, 'Backspace changed the document')
  const $from = view.state.selection.$from
  assert.equal($from.depth, 1, 'the caret is still inside the note')
  assert.equal($from.nodeAfter?.type.name, 'footnote', 'the caret is not right before the marker')
})

test('← one character into the note stays in it; ← at its start steps out', () => {
  const base = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = base.apply(insertFootnote(base, '脚注内容'))
  const plugin = footnoteKeysPlugin()

  const oneIn = withNote.apply(
    withNote.tr.setSelection(TextSelection.create(withNote.doc, withNote.selection.from + 1))
  )
  const inView = viewOf(oneIn)
  assert.equal(press(plugin, inView, 'ArrowLeft'), true, '← was not claimed one character in')
  assert.equal(inView.state.selection.$from.parent.type.name, 'paragraph')
  assert.equal(inView.state.selection.$from.parent.textContent, '脚注内容', '← left the note')
  assert.equal(inView.state.selection.$from.parentOffset, 0, '← did not stop at the note’s start')

  const atStart = oneIn.apply(
    oneIn.tr.setSelection(TextSelection.create(oneIn.doc, oneIn.selection.from - 1))
  )
  const outView = viewOf(atStart)
  assert.equal(press(plugin, outView, 'ArrowLeft'), true, '← at the note’s start was not claimed')
  assert.equal(outView.state.selection.$from.depth, 1, '← at the note’s start stayed inside it')
  assert.equal(outView.state.selection.$from.nodeAfter?.type.name, 'footnote', 'the caret is not before the marker')
})

test('typing at the note’s start, and right before its marker, is applied by the editor', () => {
  const base = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = base.apply(insertFootnote(base, '脚注内容'))
  const plugin = footnoteKeysPlugin()

  const atStartView = viewOf(withNote)
  const claimed = plugin.props.handleTextInput.call(plugin, atStartView, 0, 0, '补')
  assert.equal(claimed, true, 'typing at the note’s start was left to the browser')
  let noteText = null
  atStartView.state.doc.descendants((current) => {
    if (current.type.name === 'footnote') noteText = current.textContent
    return true
  })
  assert.equal(noteText, '补脚注内容', 'the character did not land at the note’s start')

  // The position just before the marker is the sentence's, not the note's.
  const beforeView = viewOf(
    withNote.apply(
      withNote.tr.setSelection(TextSelection.near(withNote.doc.resolve(noteStartAt(withNote) ?? 0)))
    )
  )
  assert.equal(plugin.props.handleTextInput.call(plugin, beforeView, 0, 0, '前'), true, 'typing before the marker was left to the browser')
  // The note was inserted at the caret, so the sentence's own run is what the
  // character has to join — not the note that follows it.
  assert.equal(beforeView.state.doc.child(0).child(0).text, '前', 'the character did not land in the sentence')
  assert.equal(beforeView.state.doc.child(0).child(1).textContent, '脚注内容', 'the note gained the character')
})

test('Backspace in an empty note removes it whole, and ⌘Z brings it back', () => {
  const base = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = base.apply(insertFootnote(base))
  const plugin = footnoteKeysPlugin()

  // The insertion left the caret at the note's first position; the note it
  // made has nothing in it, so one Backspace takes it away like a typo.
  let created = null
  withNote.doc.descendants((current, pos) => {
    if (current.type.name !== 'footnote') return true
    created = { pos, node: current }
    return false
  })
  assert.ok(created, 'the document has no footnote')
  const noteText = (state) => {
    let text = null
    state.doc.descendants((current) => {
      if (current.type.name === 'footnote') text = current.textContent
      return true
    })
    return text
  }

  const state = EditorState.create({ doc: withNote.doc, selection: withNote.selection, plugins: [history()] })
  const view = viewOf(state)
  assert.equal(press(plugin, view, 'Backspace'), true, 'Backspace was not claimed')
  assert.equal(noteText(view.state), null, 'the empty note survived')
  assert.equal(view.state.doc.child(0).textContent, '正文提到一句', 'the sentence changed')
  assert.equal(view.state.selection.$from.depth, 1, 'the caret is not back on the sentence')

  // One ⌘Z, and the note the reader did not mean to insert is there again.
  let undone = null
  undo(view.state, (transaction) => (undone = transaction))
  assert.ok(undone, 'undo did nothing')
  const restored = view.state.apply(undone)
  assert.equal(noteText(restored), '', '⌘Z did not bring the empty note back')
  assert.equal(restored.doc.child(0).textContent, '正文提到一句', '⌘Z changed the sentence')
})

test('deleting the marker takes the note with it, and ⌘Z brings both back', () => {
  const base = caretIn(stateOf([para('正文提到一句')]), '正文')
  const withNote = base.apply(insertFootnote(base, '脚注内容'))
  // A selection across the marker is how a reader deletes a footnote: the note
  // is inline, so its own range is the thing under the pointer.
  let start = -1
  let end = -1
  withNote.doc.descendants((current, pos) => {
    if (current.type.name !== 'footnote') return true
    start = pos
    end = pos + current.nodeSize
    return false
  })
  assert.ok(start > 0 && end > start, 'the document has no footnote')
  let state = EditorState.create({ doc: withNote.doc, plugins: [history()] })
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start, end)))
  const removed = state.apply(state.tr.delete(start, end))

  let notes = 0
  removed.doc.descendants((current) => {
    if (current.type.name === 'footnote') notes += 1
    return true
  })
  assert.equal(notes, 0, 'the footnote survived its marker')
  assert.equal(removed.doc.child(0).textContent, '正文提到一句', 'the note’s words stayed behind')

  let undone = null
  undo(removed, (transaction) => (undone = transaction))
  assert.ok(undone, 'undo did nothing')
  const restored = removed.apply(undone)
  let text = null
  restored.doc.descendants((current) => {
    if (current.type.name === 'footnote') text = current.textContent
    return true
  })
  assert.equal(text, '脚注内容', '⌘Z did not bring the note back')
})

// ---------------------------------------------------------------------------
// Triple click
// ---------------------------------------------------------------------------

test('a triple click selects the whole paragraph under the pointer', () => {
  const state = caretIn(stateOf([para('第一段'), para('第二段正文一句')]), '正文')
  const view = viewOf(state)
  const plugin = tripleClickPlugin()
  // ProseMirror hands the plugin the document position under the pointer.
  const pos = state.selection.from

  assert.equal(plugin.props.handleTripleClick.call(plugin, view, pos), true)
  const { from, to, empty } = view.state.selection
  assert.equal(empty, false, 'the selection is still a caret')
  assert.equal(view.state.doc.textBetween(from, to), '第二段正文一句')
})

test('the triple click falls through on a paragraph with no words to select', () => {
  const state = stateOf([node('paragraph'), para('正文')])
  const view = viewOf(state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1))))
  const plugin = tripleClickPlugin()
  assert.equal(plugin.props.handleTripleClick.call(plugin, view, 1), false)
})

// ---------------------------------------------------------------------------
// The input-method edges the audit left open
// ---------------------------------------------------------------------------

/** The editor's own order: the manuscript keymap, then the base keymap. */
function editorBindings() {
  return [
    manuscriptKeymap(schema, {
      isRecording: () => false,
      suggestion: () => ({ author: '模型', time: 't' })
    }),
    keymap(baseKeymap)
  ]
}

/** Presses `key` through every binding in order, as the view does. */
function pressAll(bindings, state, key) {
  let current = state
  const view = {
    get state() {
      return current
    },
    dispatch(transaction) {
      current = current.apply(transaction)
    },
    composing: false,
    // The base keymap asks whether the caret is at the block edge; every case
    // below is exactly that.
    endOfTextblock: () => true,
    posAtDOM: () => 1
  }
  for (const binding of bindings) {
    if (binding.props.handleKeyDown.call(binding, view, keyEvent(key))) return { handled: true, state: current }
  }
  return { handled: false, state: current }
}

const figureNode = (caption) =>
  node('figure', { id: 'f1' }, [
    node('image', { src: 'a.png', alt: '图', width: 10, height: 10 }),
    ...(caption ? [node('figure_caption', null, [text(caption)])] : [])
  ])

const tableNode = () =>
  node('table_block', { id: 't1' }, [
    node('table_caption', null, [text('表的题注')]),
    node('table', null, [
      node('table_row', null, [node('table_header', null, [para('甲')])])
    ])
  ])

/** The start of the block at `index`, one position in. */
function blockStart(doc, index) {
  let pos = 0
  for (let before = 0; before < index; before += 1) pos += doc.child(before).nodeSize
  return pos + 1
}

test('Enter in the gap beside an empty title reaches the body, not a second title', () => {
  const doc = docOf([node('title'), para('正文')])
  // The gap on the empty title line, which is where a click on a blank first
  // line leaves the caret (`gapCursor` is in the editor's plugin list).
  const state = EditorState.create({ doc }).apply(
    EditorState.create({ doc }).tr.setSelection(new GapCursor(doc.resolve(2)))
  )
  const { handled, state: next } = pressAll(editorBindings(), state, 'Enter')
  assert.equal(handled, true, 'Enter was not claimed')
  assert.deepEqual(
    next.doc.toJSON().content.map((child) => child.type),
    ['title', 'paragraph'],
    'a second title block was made'
  )
  assert.equal(next.selection.$from.parent.type.name, 'paragraph', 'the caret did not reach the body')
})

test('Backspace at a caption’s start or after an object never loses a word', () => {
  const doc = docOf([node('title', null, [text('题目')]), para('正文'), figureNode('图的题注'), para('图后段落'), tableNode(), para('表后段落')])
  const captionStart = blockStart(doc, 2) + 1 + node('image', { src: 'a.png' }).nodeSize
  const cases = [
    ['start of a figure caption', captionStart],
    ['start of the paragraph after a figure', blockStart(doc, 3)],
    ['start of the paragraph after a table', blockStart(doc, 5)]
  ]
  for (const [name, pos] of cases) {
    const state = EditorState.create({ doc }).apply(
      EditorState.create({ doc }).tr.setSelection(TextSelection.create(doc, pos))
    )
    const { handled, state: next } = pressAll(editorBindings(), state, 'Backspace')
    assert.equal(handled, true, `${name}: nothing claimed the key`)
    assert.equal(next.doc.textContent, doc.textContent, `${name}: words were lost`)
    assert.deepEqual(
      next.doc.toJSON().content.map((child) => child.type),
      doc.toJSON().content.map((child) => child.type),
      `${name}: the document was restructured`
    )
  }
})

// ---------------------------------------------------------------------------
// The set the group hands the editor
// ---------------------------------------------------------------------------

test('the group hands back its plugins in one array', () => {
  const plugins = textPlugins(schema)
  assert.ok(Array.isArray(plugins))
  assert.ok(plugins.length >= 4, 'a plugin is missing')
  // Every one of them is a plugin with props, which is what the editor folds in.
  for (const plugin of plugins) assert.equal(typeof plugin.props, 'object')
})
