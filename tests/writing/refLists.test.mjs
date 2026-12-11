/**
 * The list tests of the reference implementations, run against our editor.
 *
 * `docs/references.md` §3 lists the two places list behaviour was figured out
 * before: `ProseMirror_prosemirror-schema-list` (wrapInList / splitListItem /
 * liftListItem / sinkListItem, and its `test/test-commands.ts`) and tiptap's
 * `extension-list` keymap (Tab, Delete, Backspace at a list's edges, and its
 * `tests/integration/listKeymap*.test.ts`). Every case below names the reference
 * case it was translated from, so a difference from the reference can be read
 * as a decision rather than an accident.
 *
 * Same shape as `fixLists.test.mjs`: the real schema, a real `EditorState`, and
 * the plugins' own `handleKeyDown` — the key a reader presses, not the library
 * function underneath it (`text/keys.ts` owns Tab and ⇧Tab, `keymap.ts` the
 * rest).
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { validate } from '../../src/shared/writing/schema/json.ts'
import { base, manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { listTabPlugin } from '../../src/renderer/src/writing/editor/text/keys.ts'
import { toggleList } from '../../src/renderer/src/writing/editor/commands.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (value) => node('paragraph', null, value ? [schema.text(value)] : [])
const item = (...blocks) => node('list_item', null, blocks)
const bullets = (...items) => node('bullet_list', null, items)
const numbers = (order, ...items) => node('ordered_list', { order }, items)
const quote = (...blocks) => node('blockquote', null, blocks)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

/** The plugins in the order `extensions.ts` runs them: text group, then the editor's own keys. */
const plugins = [
  listTabPlugin(schema),
  manuscriptKeymap(schema, { isRecording: () => false, suggestion: () => ({ author: '模型', time: 't' }) }),
  base()
]

function stateOf(children, selection) {
  const doc = docOf(children)
  let state = EditorState.create({ doc, plugins })
  if (selection && selection.at != null) {
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, selection.at, selection.to ?? selection.at))
    )
  }
  return state
}

/**
 * Presses `key` the way the view does — the first plugin that claims it wins —
 * with `endOfTextblock` answered from the selection, which is what the base
 * keymap asks before it joins a block to its neighbour.
 */
function press(state, key, modifiers = {}) {
  let current = state
  const event = {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() {},
    ...modifiers
  }
  const view = {
    get state() {
      return current
    },
    dispatch(tr) {
      current = current.applyTransaction(tr).state
    },
    composing: false,
    endOfTextblock(direction, current) {
      const { $head, empty } = current.selection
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
  return { state: current, handled }
}

/** Runs a command the way a toolbar item does: state in, transaction out. */
function run(state, command) {
  let applied = state
  const handled = command(state, (tr) => {
    applied = applied.applyTransaction(tr).state
  })
  return { handled, state: applied }
}

/** A document shape as readable text: `type(text)` per block, nested. */
function shape(current) {
  if (current.isText) return current.text
  const kids = []
  current.forEach((child) => kids.push(shape(child)))
  return `${current.type.name}(${kids.join(' ')})`
}

const shown = (state) => shape(state.doc)

/** The position of the start (or end) of the first text node that reads `text`. */
function findText(state, text, edge = 'start') {
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found < 0 && child.isText && child.text === text) {
      found = edge === 'start' ? pos : pos + text.length
    }
    return true
  })
  assert.ok(found >= 0, `the fixture has no "${text}"`)
  return found
}

/** The caret in the first empty paragraph of the document. */
function emptyParagraphAt(state) {
  let found = -1
  state.doc.descendants((child, pos) => {
    if (found < 0 && child.type.name === 'paragraph' && child.content.size === 0) found = pos + 1
    return true
  })
  assert.ok(found > 0, 'the fixture has no empty paragraph')
  return found
}

/** Presses a key with the caret somewhere inside `blocks`. */
function pressIn(blocks, key, where, modifiers) {
  const state = stateOf(blocks, where)
  return press(state, key, modifiers)
}

function assertValid(state, message) {
  const result = validate(state.doc, { referenceIds: new Set(), assetNames: null })
  assert.deepEqual(result.errors, [], `${message}: the document must stay saveable`)
}

// ---------------------------------------------------------------------------
// wrapInList — ⌘⇧8 / ⌘⇧7, the toolbar's own commands
// (prosemirror-schema-list test-commands.ts › wrapInList)
// ---------------------------------------------------------------------------

test('wrapInList: can wrap a paragraph', () => {
  const pressed = pressIn([para('foo')], '8', { at: 1 }, { metaKey: true, shiftKey: true })
  assert.equal(pressed.handled, true)
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(foo))))')
  assertValid(pressed.state, 'wrap a paragraph')
})

// 我们的 `blockquote` 只放段落（`content: 'paragraph+'`），列表不能成为它的子节点；
// 参考实现的 quote 是 `block+` 容器，所以那个用例在它那里成立、在我们这里没有对应的
// 文档形状。要补这一条得先改 blockquote 的内容表达式（会牵动导入、导出与分页），
// 不属于本轮修订模式的范围。
test.todo('wrapInList: can wrap a nested paragraph（blockquote 只放段落，列表在 schema 里进不去）')

test('wrapInList: can wrap multiple paragraphs', () => {
  const pressed = pressIn(
    [para('foo'), para('bar'), para('baz')],
    '8',
    { at: 5, to: 12 },
    { metaKey: true, shiftKey: true }
  )
  assert.equal(pressed.handled, true)
  assert.equal(shown(pressed.state), 'doc(paragraph(foo) bullet_list(list_item(paragraph(bar)) list_item(paragraph(baz))))')
  assertValid(pressed.state, 'wrap two paragraphs')
})

test('wrapInList: doesn’t wrap the first paragraph in a list item', () => {
  const blocks = [bullets(item(para('foo')))]
  const pressed = pressIn(blocks, '8', { at: findText(stateOf(blocks), 'foo') }, { metaKey: true, shiftKey: true })
  assert.equal(pressed.handled, false, 'the command had nothing to wrap')
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(foo))))')
})

test('wrapInList: doesn’t wrap the first para in a different type of list item', () => {
  const blocks = [numbers(1, item(para('foo')))]
  const pressed = pressIn(blocks, '7', { at: findText(stateOf(blocks), 'foo') }, { metaKey: true, shiftKey: true })
  assert.equal(pressed.handled, false)
  assert.equal(shown(pressed.state), 'doc(ordered_list(list_item(paragraph(foo))))')
})

test('wrapInList: does wrap the second paragraph in a list item', () => {
  const blocks = [bullets(item(para('foo'), para('bar')))]
  const state = stateOf(blocks)
  const caret = findText(state, 'bar')
  const pressed = press(stateOf(blocks, { at: caret }), '8', { metaKey: true, shiftKey: true })
  assert.equal(pressed.handled, true)
  assert.equal(
    shown(pressed.state),
    'doc(bullet_list(list_item(paragraph(foo) bullet_list(list_item(paragraph(bar))))))'
  )
  assertValid(pressed.state, 'wrap the second paragraph of an item')
})

test('wrapInList: joins with the list item above when wrapping its first paragraph', () => {
  const blocks = [bullets(item(para('foo')), item(para('bar')), item(para('baz')))]
  const state = stateOf(blocks)
  const pressed = press(stateOf(blocks, { at: findText(state, 'bar') }), '7', {
    metaKey: true,
    shiftKey: true
  })
  assert.equal(pressed.handled, true)
  assert.equal(
    shown(pressed.state),
    'doc(bullet_list(list_item(paragraph(foo) ordered_list(list_item(paragraph(bar)))) list_item(paragraph(baz))))'
  )
  assertValid(pressed.state, 'wrap an item’s first paragraph in a second list')
})

test('wrapInList: only splits items where valid', () => {
  const blocks = [para('one'), numbers(1, item(para('two'))), para('three')]
  const state = stateOf(blocks)
  const from = findText(state, 'one')
  const to = findText(state, 'three', 'end')
  const pressed = press(stateOf(blocks, { at: from, to }), '7', { metaKey: true, shiftKey: true })
  assert.equal(pressed.handled, true)
  assert.equal(
    shown(pressed.state),
    'doc(ordered_list(list_item(paragraph(one) ordered_list(list_item(paragraph(two)))) list_item(paragraph(three))))'
  )
  assertValid(pressed.state, 'wrap a range across a list')
})

// ---------------------------------------------------------------------------
// splitListItem — Enter
// (prosemirror-schema-list test-commands.ts › splitListItem)
// ---------------------------------------------------------------------------

test('splitListItem: has no effect outside of a list', () => {
  const pressed = pressIn([para('foobar')], 'Enter', { at: 4 })
  assert.equal(shown(pressed.state), 'doc(paragraph(foo) paragraph(bar))', 'Enter split the paragraph, no list was made')
})

test('splitListItem: can split a list item', () => {
  const blocks = [bullets(item(para('foobar')))]
  const pressed = pressIn(blocks, 'Enter', { at: findText(stateOf(blocks), 'foobar') + 3 })
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(foo)) list_item(paragraph(bar))))')
  assertValid(pressed.state, 'Enter inside an item')
})

test('splitListItem: can split a list item at the end', () => {
  const blocks = [bullets(item(para('foobar')))]
  const pressed = pressIn(blocks, 'Enter', { at: findText(stateOf(blocks), 'foobar', 'end') })
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(foobar)) list_item(paragraph())))')
  assertValid(pressed.state, 'Enter at the end of an item')
})

test('splitListItem: deletes selected content', () => {
  const blocks = [bullets(item(para('foobar')))]
  const caret = findText(stateOf(blocks), 'foobar')
  const pressed = pressIn(blocks, 'Enter', { at: caret + 3, to: caret + 5 })
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(foo)) list_item(paragraph(r))))')
})

test('splitListItem: splits when lifting from a nested list', () => {
  const blocks = [bullets(item(para('a'), bullets(item(para('b')), item(para())))), para('x')]
  const pressed = pressIn(blocks, 'Enter', { at: emptyParagraphAt(stateOf(blocks)) })
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(a) bullet_list(list_item(paragraph(b)))) list_item(paragraph())) paragraph(x))')
})

test('splitListItem: can lift from a continued nested list item', () => {
  const blocks = [bullets(item(para('a'), bullets(item(para('b')), item(para('ok'), para()))))]
  const pressed = pressIn(blocks, 'Enter', { at: emptyParagraphAt(stateOf(blocks)) })
  assert.equal(
    shown(pressed.state),
    'doc(bullet_list(list_item(paragraph(a) bullet_list(list_item(paragraph(b)) list_item(paragraph(ok)))) list_item(paragraph())))'
  )
})

test('splitListItem: correctly lifts an entirely empty sublist', () => {
  const blocks = [bullets(item(para('one'), bullets(item(para())), para('two')))]
  const pressed = pressIn(blocks, 'Enter', { at: emptyParagraphAt(stateOf(blocks)) })
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(one)) list_item(paragraph()) list_item(paragraph(two))))')
})

// ---------------------------------------------------------------------------
// liftListItem — ⌘[ and ⇧Tab
// (prosemirror-schema-list test-commands.ts › liftListItem)
// ---------------------------------------------------------------------------

const lift = (blocks, where) => press(stateOf(blocks, where), '[', { metaKey: true })

test('liftListItem: can lift from a nested list', () => {
  const blocks = [bullets(item(para('hello'), bullets(item(para('one')), item(para('two')))))]
  const lifted = lift(blocks, { at: findText(stateOf(blocks), 'one') })
  assert.equal(lifted.handled, true)
  assert.equal(
    shown(lifted.state),
    'doc(bullet_list(list_item(paragraph(hello)) list_item(paragraph(one) bullet_list(list_item(paragraph(two))))))'
  )
})

test('liftListItem: can lift an item out of a list', () => {
  const blocks = [para('a'), bullets(item(para('b'))), para('c')]
  const lifted = lift(blocks, { at: findText(stateOf(blocks), 'b') })
  assert.equal(shown(lifted.state), 'doc(paragraph(a) paragraph(b) paragraph(c))')
})

test('liftListItem: can lift the first item from a list', () => {
  const blocks = [bullets(item(para('a')), item(para('b')), item(para('c')))]
  const lifted = lift(blocks, { at: findText(stateOf(blocks), 'a') })
  assert.equal(shown(lifted.state), 'doc(paragraph(a) bullet_list(list_item(paragraph(b)) list_item(paragraph(c))))')
})

test('liftListItem: can lift the last item from a list', () => {
  const blocks = [bullets(item(para('a')), item(para('b')), item(para('c')))]
  const lifted = lift(blocks, { at: findText(stateOf(blocks), 'c') })
  assert.equal(shown(lifted.state), 'doc(bullet_list(list_item(paragraph(a)) list_item(paragraph(b))) paragraph(c))')
})

test('liftListItem: joins adjacent lists when lifting an item with subitems', () => {
  const blocks = [
    numbers(1, item(para('a'), numbers(1, item(para('b'), numbers(1, item(para('c')))), item(para('d')))), item(para('e')))
  ]
  const lifted = lift(blocks, { at: findText(stateOf(blocks), 'b') })
  assert.equal(
    shown(lifted.state),
    'doc(ordered_list(list_item(paragraph(a)) list_item(paragraph(b) ordered_list(list_item(paragraph(c)) list_item(paragraph(d)))) list_item(paragraph(e))))'
  )
})

test('liftListItem: only joins adjacent lists when lifting if their types match', () => {
  const blocks = [numbers(1, item(para('a'), bullets(item(para('b'), numbers(1, item(para('c')))), item(para('d')))))]
  const lifted = lift(blocks, { at: findText(stateOf(blocks), 'b') })
  assert.equal(
    shown(lifted.state),
    'doc(ordered_list(list_item(paragraph(a)) list_item(paragraph(b) ordered_list(list_item(paragraph(c))) bullet_list(list_item(paragraph(d))))))'
  )
})

test('⇧Tab lifts an item one level, the same as ⌘[', () => {
  const blocks = [bullets(item(para('hello'), bullets(item(para('one')), item(para('two')))))]
  const lifted = pressIn(blocks, 'Tab', { at: findText(stateOf(blocks), 'one') }, { shiftKey: true })
  assert.equal(lifted.handled, true)
  assert.equal(
    shown(lifted.state),
    'doc(bullet_list(list_item(paragraph(hello)) list_item(paragraph(one) bullet_list(list_item(paragraph(two))))))'
  )
})

// ---------------------------------------------------------------------------
// sinkListItem — Tab and ⌘]
// (prosemirror-schema-list test-commands.ts › sinkListItem)
// ---------------------------------------------------------------------------

test('sinkListItem: can wrap a simple item in a list', () => {
  const blocks = [bullets(item(para('one')), item(para('two')), item(para('three')))]
  const sunk = pressIn(blocks, 'Tab', { at: findText(stateOf(blocks), 'two') })
  assert.equal(sunk.handled, true)
  assert.equal(
    shown(sunk.state),
    'doc(bullet_list(list_item(paragraph(one) bullet_list(list_item(paragraph(two)))) list_item(paragraph(three))))'
  )
})

test('sinkListItem: won’t wrap the first item in a sublist', () => {
  const blocks = [bullets(item(para('one')), item(para('two')))]
  const sunk = pressIn(blocks, 'Tab', { at: findText(stateOf(blocks), 'one') })
  assert.equal(sunk.handled, true, 'Tab stays in the page even when nothing sinks')
  assert.equal(shown(sunk.state), 'doc(bullet_list(list_item(paragraph(one)) list_item(paragraph(two))))', 'nothing moved')
})

test('sinkListItem: will move an item’s content into the item above', () => {
  const blocks = [
    bullets(item(para('one')), item(para('...'), bullets(item(para('two')))), item(para('three')))
  ]
  const sunk = pressIn(blocks, 'Tab', { at: findText(stateOf(blocks), 'three') })
  assert.equal(
    shown(sunk.state),
    'doc(bullet_list(list_item(paragraph(one)) list_item(paragraph(...) bullet_list(list_item(paragraph(two)) list_item(paragraph(three))))))'
  )
})

test('Mod-] sinks one level, the keyboard form of Tab', () => {
  const blocks = [bullets(item(para('one')), item(para('two')))]
  const sunk = press(stateOf(blocks, { at: findText(stateOf(blocks), 'two') }), ']', { metaKey: true })
  assert.equal(sunk.handled, true)
  assert.equal(
    shown(sunk.state),
    'doc(bullet_list(list_item(paragraph(one) bullet_list(list_item(paragraph(two))))))'
  )
})

// ---------------------------------------------------------------------------
// tiptap extension-list › listKeymapTab.test.ts
// ---------------------------------------------------------------------------

test('listKeymapTab: does nothing at a gap cursor position', () => {
  // The caret beside an empty block is a gap cursor, not a position inside a
  // textblock. Tab must not sink anything and must not change the document.
  const blocks = [para(), para('B')]
  const state = stateOf(blocks, { at: 0 })
  const pressed = press(state, 'Tab')
  assert.equal(shown(pressed.state), shown(state), 'Tab moved something')
})

test('listKeymapTab: a paragraph after a list keeps its place (intentionally unlike the reference)', () => {
  // tiptap moves a paragraph that starts right after a list into the list's last
  // item. Word does not: Tab in body text is a first-line indent, and this page
  // has no paragraph indent, so the key is claimed and nothing moves — the same
  // decision `writingTextKeys.test.mjs` pins.
  const blocks = [bullets(item(para('A'))), para('B')]
  const state = stateOf(blocks, { at: findText(stateOf(blocks), 'B') })
  const pressed = press(state, 'Tab')
  assert.equal(pressed.handled, true, 'the key stays in the page')
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(A))) paragraph(B))')
})

// ---------------------------------------------------------------------------
// tiptap extension-list › listKeymapSelectionDelete.test.ts
// ---------------------------------------------------------------------------

test('listKeymapSelectionDelete: deletes the selection that starts at the end of an item', () => {
  const blocks = [bullets(item(para('one')), item(para('two')))]
  const state0 = stateOf(blocks)
  const from = findText(state0, 'one', 'end')
  const to = findText(state0, 'two') + 1
  const pressed = press(stateOf(blocks, { at: from, to }), 'Delete')
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(onewo))))', 'the two items became one')
  assertValid(pressed.state, 'Delete across an item boundary')
})

// ---------------------------------------------------------------------------
// tiptap extension-list › listKeymapPartialJoin.test.ts
// ---------------------------------------------------------------------------

test('listKeymapPartialJoin: keeps the caret in the paragraph moved into the list by Backspace', () => {
  const blocks = [bullets(item(para('one'))), para('after')]
  const pressed = pressIn(blocks, 'Backspace', { at: findText(stateOf(blocks), 'after') })
  assert.equal(pressed.handled, true)
  assert.equal(shown(pressed.state), 'doc(bullet_list(list_item(paragraph(oneafter))))')
  assert.deepEqual(
    { parent: pressed.state.selection.$from.parent.textContent, offset: pressed.state.selection.$from.parentOffset },
    { parent: 'oneafter', offset: 8 },
    'the caret sits at the end of the joined words'
  )
})

test('listKeymapPartialJoin: joins the next outer item onto the last nested item with Delete', () => {
  const blocks = [bullets(item(para('one'), bullets(item(para('sub')))), item(para('two')), item(para('three')))]
  const pressed = pressIn(blocks, 'Delete', { at: findText(stateOf(blocks), 'sub', 'end') })
  assert.equal(pressed.handled, true)
  assert.equal(
    shown(pressed.state),
    'doc(bullet_list(list_item(paragraph(one) bullet_list(list_item(paragraph(subtwo)))) list_item(paragraph(three))))'
  )
  assert.deepEqual(
    { parent: pressed.state.selection.$from.parent.textContent, offset: pressed.state.selection.$from.parentOffset },
    { parent: 'subtwo', offset: 3 },
    'the caret stays between the two words'
  )
})

// ---------------------------------------------------------------------------
// tiptap extension-list › listKeymapIsolatingDelete.test.ts
// (the reference frames the list in an isolating node; we have no such node, so
// the case is translated to the document's own flow)
// ---------------------------------------------------------------------------

test('listKeymapIsolatingDelete: Delete at the end of a list item joins the paragraph after the list', () => {
  const blocks = [numbers(1, item(para('hello'))), para('world')]
  const pressed = pressIn(blocks, 'Delete', { at: findText(stateOf(blocks), 'hello', 'end') })
  assert.equal(pressed.handled, true)
  assert.equal(shown(pressed.state), 'doc(ordered_list(list_item(paragraph(helloworld))))', 'one item, one line')
  assertValid(pressed.state, 'Delete at the end of the document’s list')
})

// ---------------------------------------------------------------------------
// The toolbar's toggle, which is what the list buttons run
// ---------------------------------------------------------------------------

test('toggleList: the list button wraps a paragraph and unwraps it again', () => {
  const wrapped = run(stateOf([para('foo')], { at: 1 }), (state, dispatch) => toggleList(state, true, dispatch))
  assert.equal(wrapped.handled, true)
  assert.equal(shown(wrapped.state), 'doc(ordered_list(list_item(paragraph(foo))))')

  const unwrapped = run(wrapped.state, (state, dispatch) => toggleList(state, true, dispatch))
  assert.equal(unwrapped.handled, true)
  assert.equal(shown(unwrapped.state), 'doc(paragraph(foo))')
  assertValid(unwrapped.state, 'toggle an ordered list off')
})
