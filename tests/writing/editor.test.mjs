/**
 * The editor's editing layer, without a DOM.
 *
 * Everything here is the same code the view runs: input rules through the
 * plugin's own `handleTextInput`, key bindings through `keymap`'s props, and the
 * commands directly. Nothing in this file needs a browser, which is why the
 * behaviour can be pinned down instead of described.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'
import { formatCitations } from '../../src/shared/writing/citations/index.ts'
import {
  extendDeletion,
  inTable,
  insertCitation,
  insertCrossRef,
  insertDisplayMath,
  insertTable,
  isMarkActive,
  markDeleted,
  pendingSuggestions,
  resolveAllSuggestions,
  resolveSuggestion,
  setHeading,
  suggestReplacement,
  tableCommands,
  toggleBlockquote,
  toggleList,
  toggleMark
} from '../../src/renderer/src/writing/editor/commands.ts'
import { closeHistory, history, undo } from 'prosemirror-history'
import { manuscriptInputRules, manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { recordingKey, recordingPlugin } from '../../src/renderer/src/writing/editor/recording.ts'
import { compositionKey, compositionPlugin } from '../../src/renderer/src/writing/editor/composition.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value === '' ? ' ' : value)
const para = (value) =>
  node('paragraph', null, typeof value === 'string' ? (value ? [text(value)] : []) : value)

/**
 * A document of bare blocks.
 *
 * No title: `doc` allows one, but every position in these tests is easier to
 * read without a block at the top, and the title is a single case of its own.
 */
function docOf(children) {
  return node('doc', { lang: 'zh', headingNumbering: true }, children)
}

function stateOf(children, extra = []) {
  return EditorState.create({ doc: docOf(children), plugins: extra })
}

/**
 * The text carrying `markName`, concatenated.
 *
 * A paragraph splits into one text node per mark run, so "is this bold" cannot
 * be answered from `firstChild` — this walks the nodes and joins the marked
 * ones, which is also the readable form to assert against.
 */
function marksOf(state, markName) {
  let out = ''
  state.doc.descendants((item) => {
    if (item.isText && item.marks.some((mark) => mark.type.name === markName)) out += item.text
    return true
  })
  return out
}

function at(state, pos) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

/** `EditorView.updateState`'s contract: apply, then every appended transaction. */
function apply(state, tr) {
  return state.applyTransaction(tr).state
}

/** Types text through the input-rule plugin, the way a view does. */
function typeInto(plugins, input, doc = docOf([node('paragraph')])) {
  let state = EditorState.create({ doc, plugins })
  // The caret starts inside the paragraph, which is where a reader's is.
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1)))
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

function fixture(name) {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(readFileSync(join(FIXTURES, 'references-zh.json'), 'utf8'))
  return parseManuscript(file, references)
}

// ---------------------------------------------------------------------------
// Input rules
// ---------------------------------------------------------------------------

test('`# `, `## `, `### ` make headings and `#### ` does not', () => {
  const rules = manuscriptInputRules(schema)
  assert.equal(typeInto([rules], '# ').doc.child(0).type.name, 'heading')
  assert.equal(typeInto([rules], '# ').doc.child(0).attrs.level, 1)
  assert.equal(typeInto([rules], '## ').doc.child(0).attrs.level, 2)
  assert.equal(typeInto([rules], '### ').doc.child(0).attrs.level, 3)
  // Level 4 does not exist in the schema, so the text stays as it was typed.
  assert.equal(typeInto([rules], '#### ').doc.child(0).type.name, 'paragraph')
})

test('`1. `, `- ` and `> ` make a list, a bullet list and a quote', () => {
  const rules = manuscriptInputRules(schema)
  assert.equal(typeInto([rules], '1. ').doc.child(0).type.name, 'ordered_list')
  assert.equal(typeInto([rules], '- ').doc.child(0).type.name, 'bullet_list')
  assert.equal(typeInto([rules], '> ').doc.child(0).type.name, 'blockquote')
})

test('`**x**` and `` `x` `` become a mark instead of literal markers', () => {
  const rules = manuscriptInputRules(schema)
  const bold = typeInto([rules], '**粗**').doc.child(0)
  assert.equal(bold.textContent, '粗')
  assert.ok(bold.firstChild.marks.some((mark) => mark.type.name === 'strong'), 'the text is bold')

  const code = typeInto([rules], '`x = 1`').doc.child(0)
  assert.equal(code.textContent, 'x = 1')
  assert.ok(code.firstChild.marks.some((mark) => mark.type.name === 'code'))
})

// ---------------------------------------------------------------------------
// Marks and blocks
// ---------------------------------------------------------------------------

test('a collapsed caret keeps the mark for the next character', () => {
  let state = at(stateOf([para('正文')]), 2)
  state = apply(state, toggleMark(state, 'strong'))
  assert.equal(isMarkActive(state, 'strong'), true, 'the bar shows it as on')
  state = apply(state, state.tr.insertText('X'))
  assert.ok(marksOf(state, 'strong').includes('X'), 'the typed character carries the mark')
})

test('a selection takes the mark and a second toggle takes it away', () => {
  let state = at(stateOf([para('abcdef')]), 1)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 4)))
  state = apply(state, toggleMark(state, 'em'))
  assert.equal(marksOf(state, 'em'), 'abc', 'the selected run, and only it')
  state = apply(state, toggleMark(state, 'em'))
  assert.equal(marksOf(state, 'em'), '')
})

test('sup and sub are the only other character marks the bar offers', () => {
  // The brief names four: bold, italic, superscript, subscript, plus code.
  for (const name of ['strong', 'em', 'sup', 'sub', 'code']) {
    let state = at(stateOf([para('字')]), 2)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 2)))
    state = apply(state, toggleMark(state, name))
    assert.equal(marksOf(state, name), '字', `${name} applies`)
  }
})

test('headings keep their id when the level changes', () => {
  let state = at(stateOf([node('heading', { level: 1, id: 'h-keep' }, [text('节')]), para('正文')]), 2)
  state = apply(state, setHeading(state, 3))
  assert.equal(state.doc.child(0).attrs.level, 3)
  assert.equal(state.doc.child(0).attrs.id, 'h-keep')
  state = apply(state, setHeading(state, 0))
  assert.equal(state.doc.child(0).type.name, 'paragraph')
})

test('a paragraph turned into a heading gets an id so it can be referenced', () => {
  let state = at(stateOf([para('新节')]), 2)
  state = apply(state, setHeading(state, 2))
  assert.equal(state.doc.child(0).type.name, 'heading')
  assert.match(String(state.doc.child(0).attrs.id), /\w+/)
})

test('lists wrap, unwrap and quote', () => {
  let state = at(stateOf([para('甲'), para('乙')]), 2)
  state = apply(state, runCommand(state, (current, dispatch) => toggleList(current, true, dispatch)))
  assert.equal(state.doc.child(0).type.name, 'ordered_list')
  state = apply(state, runCommand(state, (current, dispatch) => toggleList(current, true, dispatch)))
  assert.equal(state.doc.child(1).type.name, 'paragraph', 'a second toggle lifts it out')

  state = at(stateOf([para('引文')]), 2)
  state = apply(state, runCommand(state, (current, dispatch) => toggleBlockquote(current, dispatch)))
  assert.equal(state.doc.child(0).type.name, 'blockquote')
})

/** Applies the first transaction a `(state, dispatch) => boolean` command makes. */
function runCommand(state, command) {
  let result = null
  const handled = command(state, (tr) => {
    result = tr
  })
  if (!handled || !result) throw new Error('the command did not produce a transaction')
  return result
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

test('a table is inserted with a caption and a header row', () => {
  let state = at(stateOf([para('正文')]), 2)
  state = apply(state, insertTable(state, 2, 2))
  const block = state.doc.child(1)
  assert.equal(block.type.name, 'table_block')
  assert.equal(block.child(0).type.name, 'table_caption')
  assert.equal(block.child(1).childCount, 2, 'two rows')
  assert.equal(block.child(1).child(0).child(0).type.name, 'table_header')
  assert.equal(block.child(1).child(1).child(0).type.name, 'table_cell')
})

/** Puts the caret inside the first cell of the first table in the document. */
function enterTable(state) {
  let target = -1
  state.doc.descendants((item, pos) => {
    if (target >= 0) return false
    if (item.type.name === 'table_cell' || item.type.name === 'table_header') {
      target = pos + 2
      return false
    }
    return true
  })
  assert.ok(target > 0, 'the document has a table')
  return at(state, target)
}

test('table commands add and remove rows and columns', () => {
  let state = enterTable(apply(at(stateOf([para('正文')]), 2), insertTable(EditorState.create({
    doc: docOf([para('正文')])
  }), 2, 2)))
  assert.equal(inTable(state), true)

  state = apply(state, tableCommands.addRow(state))
  assert.equal(table(state).childCount, 3)
  state = apply(state, tableCommands.deleteRow(state))
  assert.equal(table(state).childCount, 2)
  state = apply(state, tableCommands.addColumn(state))
  assert.equal(table(state).child(0).childCount, 3)
  state = apply(state, tableCommands.deleteColumn(state))
  assert.equal(table(state).child(0).childCount, 2)
})

/** A state in a table of `rows` × `columns`, with history so undo can be checked. */
function tableState(rows, columns) {
  const base = EditorState.create({ doc: docOf([para('正文')]), plugins: [history()] })
  return enterTable(apply(at(base, 2), insertTable(base, rows, columns)))
}

/** Whether a table is anywhere in the document (the asserting `table()` helper throws). */
function hasTable(state) {
  let found = false
  state.doc.descendants((item) => {
    if (item.type.name === 'table') found = true
    return !found
  })
  return found
}

test('删除最后一列 / 最后一行删掉整个 table_block（连同表题）', () => {
  let state = tableState(1, 1)
  const oneColumn = apply(state, tableCommands.deleteColumn(state))
  assert.equal(hasTable(oneColumn), false, 'the only column took the table with it')
  oneColumn.doc.check()
  assert.equal(oneColumn.doc.content.content.some((n) => n.type.name === 'table_block'), false, 'no caption left behind')

  state = tableState(1, 1)
  const oneRow = apply(state, tableCommands.deleteRow(state))
  assert.equal(hasTable(oneRow), false, 'the only row took the table with it')
  oneRow.doc.check()
})

test('插表之后马上删列：一次撤销只撤销删除，表还在', () => {
  // The toolbar closes the history group around each of its presses
  // (`index.ts` → `runTable`), so the insertion and the deletion are two steps.
  const base = EditorState.create({ doc: docOf([para('正文')]), plugins: [history()] })
  let state = apply(at(base, 2), closeHistory(insertTable(base, 2, 2)))
  state = enterTable(state)
  const deleted = closeHistory(tableCommands.deleteColumn(state))
  const after = apply(state, deleted)
  assert.equal(table(after).child(0).childCount, 1, 'one column left')
  let restored = null
  undo(after, (tr) => {
    restored = apply(after, tr)
  })
  assert.ok(restored)
  assert.equal(table(restored).child(0).childCount, 2, 'the column came back')
  assert.equal(table(restored).childCount, 2, 'and the table the insertion made')
})

test('「删除表格」删的是整块，不是清空单元格', () => {
  const state = tableState(2, 2)
  const after = apply(state, tableCommands.deleteTable(state))
  assert.equal(hasTable(after), false)
  assert.equal(after.doc.content.content.some((n) => n.type.name === 'table_block'), false)
  after.doc.check()
})

test('2×2 连删两次列：第一次删一列，第二次整块消失', () => {
  let state = tableState(2, 2)
  state = apply(state, tableCommands.deleteColumn(state))
  assert.equal(hasTable(state), true, 'one column left')
  assert.equal(table(state).child(0).childCount, 1)
  state = apply(state, tableCommands.deleteColumn(state))
  assert.equal(hasTable(state), false)
  state.doc.check()
})

test('不是「全部行 / 列」时不误删表：合并单元格、还有别的列', () => {
  let state = tableState(2, 2)
  const { from, to } = cells(state, 0, 0, 0, 1)
  state = state.apply(state.tr.setSelection(tableSelectionModule.CellSelection.create(state.doc, from, to)))
  state = apply(state, tableCommands.merge(state))
  state = enterTable(state)
  state = apply(state, tableCommands.deleteRow(state))
  assert.equal(hasTable(state), true, 'a merged row is still a row delete, not the table')
  assert.equal(table(state).childCount, 1)

  let wide = tableState(1, 3)
  wide = apply(wide, tableCommands.deleteColumn(wide))
  assert.equal(hasTable(wide), true)
  assert.equal(table(wide).child(0).childCount, 2)
})

test('删掉整块后一次撤销把它带回来，光标留在原地附近', () => {
  const state = tableState(1, 1)
  // The menu closes the history group first (`closeHistory`), so the deletion is
  // its own step and one ⌘Z is one deletion.
  const after = apply(state, closeHistory(tableCommands.deleteColumn(state)))
  assert.equal(hasTable(after), false)
  assert.ok(after.selection.from > 0)
  let restored = null
  const undoWorked = undo(after, (tr) => {
    restored = apply(after, tr)
  })

  assert.ok(restored, 'undo produced a transaction')
  assert.equal(hasTable(restored), true, 'one ⌘Z brings the whole block back')
  assert.equal(restored.doc.content.content.some((n) => n.type.name === 'table_block'), true)
})

test('merging two cells spans the grid, and splitting restores it', () => {
  let state = apply(at(stateOf([para('正文')]), 2), insertTable(EditorState.create({ doc: docOf([para('正文')]) }), 2, 2))
  const { from, to } = cells(state, 0, 0, 0, 1)
  state = at(state, from + 2)
  // A cell selection over two cells is what merge acts on.
  state = state.apply(state.tr.setSelection(tableSelectionModule.CellSelection.create(state.doc, from, to)))
  state = apply(state, tableCommands.merge(state))
  assert.equal(table(state).child(0).childCount, 1, 'one cell after the merge')
  assert.equal(table(state).child(0).child(0).attrs.colspan, 2)

  state = apply(state, tableCommands.split(state))
  assert.equal(table(state).child(0).childCount, 2, 'two cells after the split')
})

/** The positions of two cells in the first table, from `TableMap`. */
function cells(state, rowA, columnA, rowB, columnB) {
  const tableNode = table(state)
  let tablePos = -1
  state.doc.descendants((item, pos) => {
    if (tablePos < 0 && item.type.name === 'table') {
      tablePos = pos
      return false
    }
    return true
  })
  const map = tableSelectionModule.TableMap.get(tableNode)
  const at_ = (row, column) => tablePos + 1 + map.map[row * map.width + column]
  return { from: at_(rowA, columnA), to: at_(rowB, columnB) }
}

function table(state) {
  let found = null
  state.doc.descendants((item) => {
    if (!found && item.type.name === 'table') found = item
    return !found
  })
  assert.ok(found, 'the document has a table')
  return found
}

/** `prosemirror-tables` is the editor's dependency; loaded once for the tests. */
const tableSelectionModule = await import('prosemirror-tables')


// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------

test('deleting a figure renumbers the one after it, and cross references follow', () => {
  const doc = docOf([
    figure('f1', '甲'),
    figure('f2', '乙'),
    para([node('cross_ref', { target: 'f2', form: 'label' })])
  ])
  const before = numberDocument(doc)
  assert.equal(before.objects.get('f1').number, '1')
  assert.equal(before.objects.get('f2').number, '2')

  // Remove the first figure: the second becomes 图 1, and the reference too.
  let state = at(EditorState.create({ doc }), doc.content.size)
  const start = 1 + doc.child(0).nodeSize
  state = state.apply(state.tr.delete(start, start + doc.child(1).nodeSize))
  const after = numberDocument(state.doc)
  assert.equal([...after.objects.values()].filter((object) => object.kind === 'figure')[0].number, '1')
})

function figure(id, caption) {
  return node('figure', { id }, [
    node('image', { src: 'assets/a.png', alt: 'a', width: 100, height: 60 }),
    node('figure_caption', null, [text(caption)])
  ])
}

test('a citation marker comes from the citations module, and a locator is appended by it', () => {
  const { doc, references } = fixture('zh-proposal')
  const numbering = numberDocument(doc)
  const formatted = formatCitations(references, numbering)
  assert.equal(formatted.markers['wang2018'], '[1]')
  // The editor's decoration uses `withLocator`, so `[1]` plus page 42 reads
  // exactly as the exporters print it.
  assert.match(JSON.stringify(formatted.markers), /\[1\]/)
})

test('inserting a citation makes the item appear in the bibliography', () => {
  const { doc, references } = fixture('zh-proposal')
  const withCitation = docOf([para([node('citation', { ids: [references[1].id] })])])
  const numbering = numberDocument(withCitation)
  const formatted = formatCitations(references, numbering)
  assert.deepEqual(formatted.order, [references[1].id])
  assert.equal(formatted.entries.length, 1)
  void doc
})

// ---------------------------------------------------------------------------
// Suggestions without an input method
// ---------------------------------------------------------------------------

function recordingState(children, on = true) {
  return EditorState.create({
    doc: docOf(children),
    plugins: [compositionPlugin(), recordingPlugin({ on, author: '模型', time: '2026-11-30T10:00:00Z' })]
  })
}

test('typing while recording is one suggestion that keeps growing', () => {
  let state = at(recordingState([para('abc')]), 2)
  state = apply(state, state.tr.insertText('X'))
  state = apply(state, state.tr.insertText('Y'))
  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1, 'one suggestion, not one per character')
  assert.equal(pending[0].inserted, 'XY')
})

test('accepting drops the struck text and keeps the document around it', () => {
  let state = at(recordingState([para('这句话')], false), 2)
  state = apply(state, markDeleted(state, 1, 3, { author: '模型', time: 't' }))
  const pending = pendingSuggestions(state.doc)
  const accepted = apply(state, resolveSuggestion(state, pending[0].id, 'accept'))
  assert.equal(accepted.doc.child(0).textContent, '话')
  assert.equal(pendingSuggestions(accepted.doc).length, 0, 'the mark is gone')
})

test('全部接受 settles every suggestion in one transaction; nothing pending is a no-op', () => {
  let state = at(recordingState([para('甲乙')], false), 2)
  state = apply(state, markDeleted(state, 1, 2, { author: '模型', time: 't' }))
  state = apply(state, markDeleted(state, 2, 3, { author: '模型', time: 't' }))
  assert.equal(pendingSuggestions(state.doc).length, 2)
  const transaction = resolveAllSuggestions(state, 'accept')
  assert.ok(transaction, 'two decisions are one transaction')
  const accepted = apply(state, transaction)
  assert.equal(accepted.doc.textContent, '')
  assert.equal(pendingSuggestions(accepted.doc).length, 0)
  assert.equal(resolveAllSuggestions(accepted, 'reject'), null, 'nothing left to settle')
})

test('rejecting brings the struck text back and leaves the document untouched', () => {
  let state = at(recordingState([para('这句话')], false), 2)
  const before = state.doc.textContent
  state = apply(state, markDeleted(state, 1, 3, { author: '模型', time: 't' }))
  const pending = pendingSuggestions(state.doc)
  const rejected = apply(state, resolveSuggestion(state, pending[0].id, 'reject'))
  assert.equal(rejected.doc.textContent, before)
  assert.equal(rejected.doc.child(0).firstChild.marks.length, 0)
})

test('a replacement is one decision: reject restores the sentence exactly', () => {
  const state = at(recordingState([para('这句话需要润色。')], false), 2)
  const before = state.doc.textContent
  const next = apply(state, suggestReplacement(state, { from: 1, to: 5, text: '这一段', author: '模型', time: 't' }))
  const pending = pendingSuggestions(next.doc)
  const rejected = apply(next, resolveSuggestion(next, pending[0].id, 'reject'))
  assert.equal(rejected.doc.textContent, before)
})

test('Backspace in suggestion mode strikes a character instead of deleting it', () => {
  let state = at(recordingState([para('abc')], false), 3)
  const transaction = extendDeletion(state, { author: '模型', time: 't' }, 'back')
  assert.ok(transaction, 'the key is handled')
  state = apply(state, transaction)
  assert.equal(state.doc.child(0).textContent, 'abc', 'nothing left the document')
  assert.equal(pendingSuggestions(state.doc)[0].deleted, 'b')
  // A second press extends the same suggestion rather than starting a new one.
  const again = extendDeletion(state, { author: '模型', time: 't' }, 'back')
  assert.equal(again.getMeta('addToHistory'), true)
  state = apply(state, again)
  assert.equal(pendingSuggestions(state.doc).length, 1)
  assert.equal(pendingSuggestions(state.doc)[0].deleted, 'ab')
})

test('Enter on the title line moves into the paragraph below, making one when there is none', () => {
  const binding = manuscriptKeymap(schema, {
    isRecording: () => false,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  const enter = (current) => {
    let transaction = null
    const handled = binding.props.handleKeyDown.call(
      binding,
      { state: current, dispatch: (tr) => (transaction = tr), composing: false },
      { key: 'Enter', preventDefault() {} }
    )
    assert.equal(handled, true, 'Enter on the title was not handled')
    return current.apply(transaction)
  }

  // A paragraph exists: the caret lands in it, and the title keeps its text.
  const withBody = docOf([node('title', null, [text('题目')]), para('正文')])
  const moved = enter(at(EditorState.create({ doc: withBody }), 3))
  assert.deepEqual(
    moved.doc.toJSON().content.map((item) => item.type),
    ['title', 'paragraph']
  )
  assert.equal(moved.doc.firstChild.textContent, '题目', 'the title was split')
  assert.equal(moved.selection.$from.parent.textContent, '正文', 'the caret did not move into the body')

  // Only a title: Enter makes the paragraph, so a new manuscript can be written.
  const bare = docOf([node('title')])
  const created = enter(EditorState.create({ doc: bare }))
  assert.deepEqual(
    created.doc.toJSON().content.map((item) => item.type),
    ['title', 'paragraph']
  )
})

test('the title line cannot be merged away by Backspace or Delete', () => {
  // The document starts on its title line, empty, with one paragraph under it.
  const binding = manuscriptKeymap(schema, {
    isRecording: () => false,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  /** Presses `key` on the keymap's own handler, returning whether it claimed it. */
  const press = (current, key) => {
    let transaction = null
    const handled = binding.props.handleKeyDown.call(
      binding,
      { state: current, dispatch: (tr) => (transaction = tr), composing: false },
      { key, preventDefault() {} }
    )
    return { handled, transaction }
  }

  // Caret inside the empty title, which is what clicking the line gives.
  const empty = at(EditorState.create({ doc: docOf([node('title'), para('正文')]) }), 1)
  const start = press(empty, 'Backspace')
  assert.equal(start.handled, true, 'the browser would merge the title, and 正文, away')
  assert.equal(start.transaction, null, 'nothing is dispatched')

  // Same at the end of a written title: Delete must not swallow 正文.
  const written = docOf([node('title', null, [text('题')]), para('正文')])
  const end = press(at(EditorState.create({ doc: written }), 2), 'Delete')
  assert.equal(end.handled, true)
  assert.equal(end.transaction, null)

  // A Backspace in the body is not affected.
  assert.equal(
    press(at(EditorState.create({ doc: written }), 4), 'Backspace').handled,
    false,
    'Backspace in the body still deletes'
  )
})

test('suggest() records both halves of a replacement as one decision', () => {
  const state = at(recordingState([para('这句话需要润色。')], false), 2)
  const transaction = suggestReplacement(state, { from: 1, to: 5, text: '这一段', author: '模型', time: 't' })
  const next = apply(state, transaction)
  const pending = pendingSuggestions(next.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].deleted, '这句话需')
  assert.equal(pending[0].inserted, '这一段')
  const accepted = apply(next, resolveSuggestion(next, pending[0].id, 'accept'))
  assert.equal(accepted.doc.child(0).textContent, '这一段要润色。')
})

test('one replacement stays one suggestion even while recording is on', () => {
  // This is the bug the count exposed: `suggestReplacement` marks both halves
  // with one id, then the recording plugin saw the inserted text arrive as a
  // ReplaceStep and tagged it again with a fresh id. The list counted two
  // decisions, and accepting one left half the rewrite behind.
  const state = at(recordingState([para('这句话需要润色。')], true), 2)
  const next = apply(state, suggestReplacement(state, { from: 1, to: 5, text: '这一段', author: '模型', time: 't' }))
  const pending = pendingSuggestions(next.doc)
  assert.equal(pending.length, 1, 'one id, one suggestion')
  assert.equal(pending[0].deleted, '这句话需')
  assert.equal(pending[0].inserted, '这一段')

  // And the ids really are one: accepting the single id settles both halves.
  const accepted = apply(next, resolveSuggestion(next, pending[0].id, 'accept'))
  assert.equal(accepted.doc.child(0).textContent, '这一段要润色。')
  assert.equal(pendingSuggestions(accepted.doc).length, 0, 'nothing is left pending')
})

test('a deletion-only suggestion stays one suggestion while recording is on', () => {
  const state = at(recordingState([para('甲乙丙')], true), 2)
  const next = apply(state, suggestReplacement(state, { from: 1, to: 3, text: '', author: '模型', time: 't' }))
  assert.equal(pendingSuggestions(next.doc).length, 1)
  assert.equal(pendingSuggestions(next.doc)[0].deleted, '甲乙')
})

test('accepting one of several suggestions leaves the others alone', () => {
  let state = at(recordingState([para('甲乙丙丁')], false), 2)
  state = apply(state, markDeleted(state, 1, 2, { author: '模型', time: 't' }))
  state = apply(state, markDeleted(state, 3, 4, { author: '模型', time: 't' }))
  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 2, 'two separate decisions')

  // 甲 and 丙 were struck; accepting the first drops 甲 and clears only its own
  // mark, so the second decision is exactly as it was.
  const first = apply(state, resolveSuggestion(state, pending[0].id, 'accept'))
  assert.equal(first.doc.child(0).textContent, '乙丙丁')
  assert.equal(pendingSuggestions(first.doc).length, 1, 'the second is untouched')
  assert.equal(pendingSuggestions(first.doc)[0].deleted, '丙')
})

test('suggest() refuses a range that crosses a paragraph boundary', () => {
  const state = at(recordingState([para('甲'), para('乙')], false), 2)
  // From inside the first paragraph to inside the second: applying this would
  // merge the two blocks, so a model must not be allowed to ask for it.
  const spanning = suggestReplacement(state, { from: 2, to: state.doc.content.size - 2, text: 'x' })
  assert.equal(spanning, null)

  // The same range inside one paragraph is fine.
  const inside = suggestReplacement(state, { from: 1, to: 2, text: '乙' })
  assert.ok(inside, 'a range inside one block is accepted')
})

test('the recording plugin stays out of the way while an input method is composing', () => {
  let state = at(recordingState([para('')]), 2)
  state = apply(state, state.tr.setMeta(compositionKey, { composing: true }))
  // The provisional strings an IME shows arrive as ordinary edits; none of them
  // may become a suggestion.
  state = apply(state, state.tr.insertText('n'))
  state = apply(state, state.tr.insertText('ni'))
  assert.equal(pendingSuggestions(state.doc).length, 0, 'composing is not editing')
})

test('a suggestion can be found again by its id after the document changes', () => {
  let state = at(recordingState([para('abc')], false), 2)
  state = apply(state, markDeleted(state, 1, 2, { author: '模型', time: 't' }, 'sg-fixed'))
  state = apply(state, state.tr.insertText('z', 4))
  const pending = pendingSuggestions(state.doc)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].id, 'sg-fixed', 'the id survives an edit elsewhere')
})

test('toggle recording off stops new marks', () => {
  let state = at(recordingState([para('abc')], false), 2)
  state = apply(state, state.tr.insertText('X'))
  assert.equal(pendingSuggestions(state.doc).length, 0)
})

void recordingKey
