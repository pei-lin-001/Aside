/**
 * Where an inserted object goes, and the ids that make it addressable.
 *
 * Pins `docs/plan/writing-audit-objects.md` 7 / 10 / 12 and
 * `docs/plan/writing-audit-table.md` 7 / 8 / 12:
 *
 * - A figure or a display equation belongs to the cell or list item the caret is
 *   in, after its paragraph (Word's rule); it used to be dropped after the whole
 *   table or list, where the author was not looking.
 * - A table belongs to the list item the caret is in, but never inside another
 *   table. With a selection it replaces it: the paragraph is split at the
 *   selection's start and the words after it stay below the table.
 * - A figure, table or display equation with no id (or a shared one) gets an id
 *   of its own, out of the undo history, and one that is already unique keeps
 *   its name so a `cross_ref` stays valid.
 *
 * State level only: real schema, real commands, real numbering, no DOM.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history, redo, undo } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'
import { Fragment, Slice } from 'prosemirror-model'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { validate } from '../../src/shared/writing/schema/json.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'
import { insertDisplayMath, insertFigure } from '../../src/renderer/src/writing/editor/commands.ts'
import { headingIdsToRepair, mayBringHeadingIds, objectsWithoutIds } from '../../src/renderer/src/writing/editor/headingIds.ts'
import { footnoteIdsPlugin, headingIdsPlugin } from '../../src/renderer/src/writing/editor/decorations.ts'
import { manuscriptInputRules, manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { pasteTransaction } from '../../src/renderer/src/writing/editor/text/paste.ts'
import { insertTableBlock } from '../../src/renderer/src/writing/editor/table/edits.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value) =>
  node('paragraph', null, typeof value === 'string' ? (value ? [text(value)] : []) : (value ?? []))
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)
const stateOfDoc = (doc, plugins = []) => EditorState.create({ doc, plugins })
const at = (state, pos) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
const apply = (state, tr) => state.applyTransaction(tr).state
const type = (state, value) => apply(state, state.tr.insertText(value))

// --- fixtures --------------------------------------------------------------

const cell = (value) => node('table_cell', null, [para(value)])
const row = (...cells) => node('table_row', null, cells)
/** A one-cell grid with a caption — enough to be a real `table_block`. */
const tableBlock = (id, value = '') =>
  node('table_block', { id }, [node('table_caption'), node('table', null, [row(cell(value))])])
const figure = (id) =>
  node('figure', { id }, [
    node('image', { src: 'assets/a.png', alt: '', width: 10, height: 10 }),
    node('figure_caption', null, [text('题注')])
  ])
const item = (...blocks) => node('list_item', null, blocks)
const bullets = (...items) => node('bullet_list', null, items)
const figureAttrs = (src) => ({ src, alt: '', width: 10, height: 10 })

/** A paragraph, a table holding 甲 | 乙, and a paragraph after it. */
const cellFixture = () =>
  docOf([
    para('正文'),
    node('table_block', { id: 't1' }, [
      node('table_caption'),
      node('table', null, [row(cell('甲'), cell('乙'))])
    ]),
    para('之后')
  ])

/** A paragraph, a bullet holding one item, and a paragraph after it. */
const itemFixture = () => docOf([para('正文'), bullets(item(para('项目'))), para('之后')])

// --- readers ---------------------------------------------------------------

/** The position of the first node `match` accepts. */
function findPos(doc, match) {
  let found = -1
  doc.descendants((child, pos) => {
    if (found < 0 && match(child)) found = pos
    return found < 0
  })
  assert.ok(found >= 0, 'the fixture holds that node')
  return found
}

/** The caret at the start of the paragraph whose text is `value`. */
function caretIn(state, value) {
  const pos = findPos(state.doc, (child) => child.type.name === 'paragraph' && child.textContent === value)
  return at(state, pos + 1)
}

/** True when the caret sits somewhere inside a node of that type. */
function inside(state, name) {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === name) return true
  }
  return false
}

/** The types of a node's children, in document order. */
function childTypes(parent) {
  const out = []
  for (let index = 0; index < parent.childCount; index += 1) out.push(parent.child(index).type.name)
  return out
}

/** How many nodes of a type the document holds, at any depth. */
function count(doc, name) {
  let total = 0
  doc.descendants((child) => {
    if (child.type.name === name) total += 1
    return true
  })
  return total
}

/** The text in the first cell of every `table_block`, in document order. */
function firstCellTexts(doc) {
  const out = []
  doc.descendants((child) => {
    if (child.type.name !== 'table_block') return true
    // table_block → table → first row → first cell → its paragraph
    out.push(child.child(1).child(0).child(0).child(0).textContent)
    return true
  })
  return out
}

const OBJECTS = new Set(['figure', 'table_block', 'math_display'])

/** The id of every figure, table and display equation, in document order. */
function objectIds(doc) {
  const ids = []
  doc.descendants((child) => {
    if (OBJECTS.has(child.type.name)) ids.push(child.attrs.id)
    return true
  })
  return ids
}

function errorsOf(doc) {
  return validate(doc, { referenceIds: new Set(), assetNames: null }).errors
}

/**
 * How many whole-document walks `run` starts.
 *
 * A repair pass begins at the document itself — reading every block, whichever
 * of the two ways it is written — so counting those two entry points is the way
 * to tell "returned null" from "returned null after reading every block of a
 * fifty-page manuscript", which is the whole point of the gate.
 */
function docWalks(run) {
  const prototype = Object.getPrototypeOf(stateOfDoc(docOf([para('甲')])).doc)
  const originals = { forEach: prototype.forEach, descendants: prototype.descendants }
  let walks = 0
  for (const name of ['forEach', 'descendants']) {
    prototype[name] = function (...args) {
      if (this.type.name === 'doc') walks += 1
      return originals[name].apply(this, args)
    }
  }
  try {
    run()
  } finally {
    Object.assign(prototype, originals)
  }
  return walks
}

/**
 * Typing into an empty paragraph through the input rules, the way the view does
 * it, with the transactions it dispatched.
 */
function typeInto(plugins, input) {
  let state = EditorState.create({ doc: docOf([node('paragraph')]), plugins })
  state = at(state, 1)
  const dispatched = []
  const view = {
    get state() {
      return state
    },
    dispatch(tr) {
      dispatched.push(tr)
      state = state.applyTransaction(tr).state
    },
    composing: false,
    posAtDOM: () => 1
  }
  for (const character of input) {
    const rules = plugins[0]
    const handled = rules.props.handleTextInput?.call(rules, view, state.selection.from, state.selection.from, character)
    if (!handled) view.dispatch(state.tr.insertText(character))
  }
  return { state, dispatched }
}

// ---------------------------------------------------------------------------
// objects#7 — a figure or a display equation goes into the cell / list item
// ---------------------------------------------------------------------------

test('objects#7 单元格里插图：图进这个单元格、在光标段落之后，光标留在原处', () => {
  const state = caretIn(stateOfDoc(cellFixture()), '甲')
  assert.equal(inside(state, 'table_cell'), true, 'precondition: the caret is in a cell')

  const next = apply(state, insertFigure(state, figureAttrs('assets/b.png')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'table_block', 'paragraph'], 'nothing new at the top level')
  const rowNode = next.doc.child(1).child(1).child(0)
  const firstCell = rowNode.child(0)
  assert.deepEqual(childTypes(firstCell), ['paragraph', 'figure'], 'the figure belongs to that cell')
  assert.equal(firstCell.child(0).textContent, '甲')
  assert.equal(firstCell.child(1).child(1).type.name, 'figure_caption', 'the caption comes with it')
  assert.deepEqual(childTypes(rowNode.child(1)), ['paragraph'], 'the other cell is untouched')

  assert.deepEqual(errorsOf(next.doc), [], 'the document still validates')
  assert.equal(next.selection.$from.parent.textContent, '甲', 'the caret stays with the words it was in')
  assert.equal(inside(next, 'table_cell'), true, 'and stays inside the cell')
})

test('objects#7 单元格里插独立公式：公式进这个单元格、在光标段落之后', () => {
  const state = caretIn(stateOfDoc(cellFixture()), '乙')
  const next = apply(state, insertDisplayMath(state, 'x^2'))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'table_block', 'paragraph'])
  const secondCell = next.doc.child(1).child(1).child(0).child(1)
  assert.deepEqual(childTypes(secondCell), ['paragraph', 'math_display'])
  assert.equal(secondCell.child(1).attrs.latex, 'x^2')
  assert.equal(inside(next, 'table_cell'), true, 'the caret stays in the cell')
})

test('objects#7 列表项里插独立公式：公式进这个列表项、在光标段落之后', () => {
  const state = caretIn(stateOfDoc(itemFixture()), '项目')
  const next = apply(state, insertDisplayMath(state, 'y = 1'))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'bullet_list', 'paragraph'], 'nothing new at the top level')
  const itemNode = next.doc.child(1).child(0)
  assert.deepEqual(childTypes(itemNode), ['paragraph', 'math_display'], 'the equation belongs to the item')
  assert.equal(itemNode.child(0).textContent, '项目')
})

test('objects#7 列表项里插图：图进这个列表项，光标留在原段落', () => {
  const state = caretIn(stateOfDoc(itemFixture()), '项目')
  const next = apply(state, insertFigure(state, figureAttrs('assets/b.png')))
  next.doc.check()

  const itemNode = next.doc.child(1).child(0)
  assert.deepEqual(childTypes(itemNode), ['paragraph', 'figure'])
  assert.equal(next.selection.$from.parent.textContent, '项目')
})

test('objects#7 三层列表：对象进最里面那个列表项', () => {
  const doc = docOf([para('正文'), bullets(item(para('外'), bullets(item(para('内')))))])
  const state = caretIn(stateOfDoc(doc), '内')
  const next = apply(state, insertFigure(state, figureAttrs('assets/c.png')))
  next.doc.check()

  const outerItem = next.doc.child(1).child(0)
  assert.deepEqual(childTypes(outerItem), ['paragraph', 'bullet_list'], 'the outer item is untouched')
  const innerItem = outerItem.child(1).child(0)
  assert.deepEqual(childTypes(innerItem), ['paragraph', 'figure'], 'the figure is in the item the caret was in')
})

test('objects#7 回归：光标在顶层正文段落时，图 / 公式仍然插在段落之后', () => {
  const figureState = at(stateOfDoc(docOf([para('正文'), para('之后')])), 2)
  const withFigure = apply(figureState, insertFigure(figureState, figureAttrs('assets/a.png')))
  assert.deepEqual(childTypes(withFigure.doc), ['paragraph', 'figure', 'paragraph'])
  assert.equal(withFigure.doc.child(0).textContent, '正文')

  const mathState = at(stateOfDoc(docOf([para('正文'), para('之后')])), 2)
  const withMath = apply(mathState, insertDisplayMath(mathState, 'z'))
  assert.deepEqual(childTypes(withMath.doc), ['paragraph', 'math_display', 'paragraph'])
})

test('objects#7 块引用只收段落：对象越过它，落到它后面', () => {
  const doc = docOf([para('正文'), node('blockquote', null, [para('引文')]), para('之后')])
  const state = caretIn(stateOfDoc(doc), '引文')
  const next = apply(state, insertFigure(state, figureAttrs('assets/a.png')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'blockquote', 'figure', 'paragraph'])
  assert.deepEqual(childTypes(next.doc.child(1)), ['paragraph'], 'the quote still holds only paragraphs')
})

// ---------------------------------------------------------------------------
// table#8 — a table goes into the list item (table#7's cell case unchanged)
// ---------------------------------------------------------------------------

test('table#8 列表项里插表：表进这个列表项，光标在新表 A1', () => {
  const state = caretIn(stateOfDoc(itemFixture()), '项目')
  const tr = insertTableBlock(state, tableBlock('t2'))
  assert.ok(tr, 'the command produced a transaction')
  const next = apply(state, tr)
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'bullet_list', 'paragraph'], 'nothing new at the top level')
  const itemNode = next.doc.child(1).child(0)
  assert.deepEqual(childTypes(itemNode), ['paragraph', 'table_block'], 'the table belongs to the item')
  assert.equal(itemNode.child(0).textContent, '项目', 'the item keeps its words above the table')

  const typed = type(next, 'x')
  assert.deepEqual(firstCellTexts(typed.doc), ['x'], 'the next words land in A1')
  assert.equal(count(typed.doc, 'table_block'), 1, 'one table, and it is the new one')
  assert.equal(inside(typed, 'list_item'), true, 'still inside the item')
})

test('table#7 单元格里插表：维持现状，表在外层表之后，光标在新表 A1', () => {
  const state = caretIn(stateOfDoc(cellFixture()), '乙')
  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'table_block', 'table_block', 'paragraph'])
  assert.equal(count(next.doc, 'table_block'), 2, 'the new table is a sibling, not a nested one')
  assert.deepEqual(childTypes(next.doc.child(1).child(1).child(0).child(1)), ['paragraph'], 'the cell is untouched')

  const typed = type(next, 'x')
  assert.deepEqual(firstCellTexts(typed.doc), ['甲', 'x'], 'the words land in A1 of the new table')
})

test('table#7 单元格里有选区时插表：选区删掉，表仍在外层表之后', () => {
  let state = caretIn(stateOfDoc(cellFixture()), '乙')
  // table_cell content starts one past its opening token, so 乙 is +2..+3.
  const cellPos = findPos(state.doc, (child) => child.type.name === 'table_cell' && child.textContent === '乙')
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cellPos + 2, cellPos + 3)))
  assert.equal(state.selection.empty, false, 'precondition: something is selected')

  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()
  assert.equal(count(next.doc, 'table_block'), 2, 'still no nested table')
  assert.equal(next.doc.child(1).child(1).child(0).child(1).child(0).textContent, '', 'the selected word is gone')
  assert.deepEqual(firstCellTexts(next.doc), ['甲', ''], 'the new table is the second one')
})

// ---------------------------------------------------------------------------
// table#12 — a selection is replaced: the table sits between the two halves
// ---------------------------------------------------------------------------

test('table#12 段中选区插表：选区删掉、段落拆开、表在两截之间，光标在新表 A1', () => {
  let state = at(stateOfDoc(docOf([para('前中后')])), 2)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, 3)))
  assert.equal(state.doc.textContent, '前中后', 'precondition')
  assert.equal(state.selection.from, 2, 'precondition: 中 is selected')

  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'table_block', 'paragraph'])
  assert.equal(next.doc.child(0).textContent, '前', 'what was before the selection stays above')
  assert.equal(next.doc.child(2).textContent, '后', 'and what was after it is below the table')

  const typed = type(next, 'x')
  assert.deepEqual(firstCellTexts(typed.doc), ['x'], 'the next words land in A1')
})

test('table#12 选区从段落开头开始：表上方不多出一个空段落', () => {
  let state = at(stateOfDoc(docOf([para('前中'), para('后段')])), 1)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 3)))
  assert.equal(state.selection.from, 1, 'precondition: the selection starts the paragraph')

  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['table_block', 'paragraph', 'paragraph'])
  assert.equal(next.doc.child(1).textContent, '', 'the paragraph mark of the replaced text stays below the table')
  assert.equal(next.doc.child(2).textContent, '后段')
})

test('table#12 列表项里选区从段落开头开始：列表项的第一个孩子仍是段落', () => {
  let state = caretIn(stateOfDoc(itemFixture()), '项目')
  const paraPos = findPos(state.doc, (child) => child.type.name === 'paragraph' && child.textContent === '项目')
  // 项 is selected, 目 is what is left: the selection starts the paragraph.
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, paraPos + 1, paraPos + 2)))

  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()

  const itemNode = next.doc.child(1).child(0)
  assert.deepEqual(childTypes(itemNode), ['paragraph', 'table_block', 'paragraph'], 'paragraph block* keeps a paragraph first')
  assert.equal(itemNode.child(0).textContent, '', 'the emptied paragraph stays above the table')
  assert.equal(itemNode.child(2).textContent, '目', 'the words after the selection are below it')
})

test('table#12 跨两个段落的选区：表插在两截之间，剩下的字在表下', () => {
  let state = at(stateOfDoc(docOf([para('一段'), para('二段')])), 2)
  // From between 一 and 段 through the paragraph break to before the last 段.
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2, 6)))
  assert.equal(state.selection.$from.parent.textContent, '一段', 'precondition: the selection starts in the first paragraph')

  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'table_block', 'paragraph'])
  assert.equal(next.doc.child(0).textContent, '一')
  assert.equal(next.doc.child(2).textContent, '段')
})

test('table#12 回归：没有选区时表仍插在光标段落之后、光标在 A1', () => {
  const state = at(stateOfDoc(docOf([para('正文'), para('之后')])), 2)
  const next = apply(state, insertTableBlock(state, tableBlock('t2')))
  next.doc.check()

  assert.deepEqual(childTypes(next.doc), ['paragraph', 'table_block', 'paragraph'])
  assert.equal(next.doc.child(0).textContent, '正文')
  const typed = type(next, 'x')
  assert.deepEqual(firstCellTexts(typed.doc), ['x'])
})

// ---------------------------------------------------------------------------
// objects#10 / #12 — a figure, table or equation gets an id of its own
// ---------------------------------------------------------------------------

test('objects#10 没有 id 的图 / 表 / 公式补上新 id，编号与引用都能落地', () => {
  const doc = docOf([
    figure(null),
    figure(null),
    node('math_display', { id: null, latex: 'x' }),
    tableBlock(null)
  ])
  let state = stateOfDoc(doc, [footnoteIdsPlugin()])
  assert.deepEqual(objectIds(state.doc), [null, null, null, null], 'precondition: none of them has an id')

  state = apply(state, state.tr.insert(state.doc.content.size, para('改了一下')))
  const ids = objectIds(state.doc)
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0), `an object still has no id: ${JSON.stringify(ids)}`)
  assert.equal(new Set(ids).size, 4, `ids must be unique: ${JSON.stringify(ids)}`)
  assert.equal(ids[0].startsWith('f'), true, `a figure gets a figure id: ${ids[0]}`)
  assert.equal(ids[2].startsWith('e'), true, `an equation gets an equation id: ${ids[2]}`)
  assert.equal(ids[3].startsWith('t'), true, `a table gets a table id: ${ids[3]}`)

  const numbering = numberDocument(state.doc)
  assert.equal(numbering.objects.get(ids[0]).number, '1')
  assert.equal(numbering.objects.get(ids[1]).number, '2')
  assert.equal(numbering.objects.get(ids[2]).number, '1', 'equations are numbered on their own')
  assert.equal(numbering.objects.get(ids[3]).number, '1', 'so are tables')
  assert.deepEqual(errorsOf(state.doc), [], 'the document saves: no "has no id" left')
})

test('objects#12 重复 id 只换后面的那个，已有且唯一的 id 不动', () => {
  const doc = docOf([figure('同一'), figure('同一'), figure('独一份'), figure(null)])
  let state = stateOfDoc(doc, [footnoteIdsPlugin()])
  assert.deepEqual(objectIds(state.doc), ['同一', '同一', '独一份', null], 'precondition')

  state = apply(state, state.tr.insert(state.doc.content.size, para('改了一下')))
  const ids = objectIds(state.doc)
  assert.equal(ids[0], '同一', 'the id a cross_ref points at keeps its name')
  assert.equal(ids[2], '独一份', 'a unique id is never rewritten')
  assert.notEqual(ids[1], '同一', 'the second object with that id gets a new one')
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0), `an id is missing: ${JSON.stringify(ids)}`)
  assert.equal(new Set(ids).size, 4, `ids must be unique: ${JSON.stringify(ids)}`)
  assert.deepEqual(errorsOf(state.doc), [], 'no "duplicate id" left')
})

test('objects#12 补 id 的 pass 不碰标题与脚注的 id', () => {
  const doc = docOf([
    node('heading', { level: 1, id: 'h1' }, [text('第一章')]),
    para([text('正文'), node('footnote', { id: 'fn1' }, [para('注')])]),
    figure(null)
  ])
  let state = stateOfDoc(doc, [footnoteIdsPlugin()])
  state = apply(state, state.tr.insert(state.doc.content.size, para('改了一下')))

  assert.equal(findPos(state.doc, (child) => child.type.name === 'heading' && child.attrs.id === 'h1') >= 0, true)
  assert.equal(findPos(state.doc, (child) => child.type.name === 'footnote' && child.attrs.id === 'fn1') >= 0, true)
  const ids = objectIds(state.doc)
  assert.equal(ids.length, 1)
  assert.ok(typeof ids[0] === 'string' && ids[0].startsWith('f'), `a figure id was made: ${ids[0]}`)
  assert.deepEqual(errorsOf(state.doc), [], 'heading, note and figure all still have a place')
})

test('objects#10 纯函数：缺 id / 撞 id 的节点按文档顺序得到新 id，前缀按类型', () => {
  const shared = figure('dup')
  const doc = docOf([figure(null), shared, shared, node('math_display', { id: null, latex: '' })])
  const figurePositions = []
  doc.descendants((child, pos) => {
    if (child.type.name === 'figure') figurePositions.push(pos)
    return true
  })
  let serial = 0
  const found = objectsWithoutIds(doc, (prefix) => `${prefix}${(serial += 1)}`)
  assert.deepEqual(found, [
    { pos: figurePositions[0], id: 'f1' },
    { pos: figurePositions[2], id: 'f2' },
    { pos: findPos(doc, (child) => child.type.name === 'math_display'), id: 'e3' }
  ])
})

test('objects#10 纯函数：id 都合法时候选列表为空', () => {
  const doc = docOf([figure('f1'), tableBlock('t1'), node('math_display', { id: 'e1', latex: '' })])
  assert.deepEqual(objectsWithoutIds(doc, (prefix) => `${prefix}new`), [])
})

test('objects#10 补 id 的事务不进撤销栈', () => {
  const state = stateOfDoc(docOf([figure(null), para('正文')]), [history(), footnoteIdsPlugin()])
  const outcome = state.applyTransaction(state.tr.insert(state.doc.content.size, para('改了一下')))
  const repairs = outcome.transactions.slice(1)
  assert.equal(repairs.length, 1, 'the id pass appended one transaction')
  assert.equal(repairs[0].getMeta('addToHistory'), false, 'and it is outside the undo history')
  assert.ok(objectIds(outcome.state.doc)[0], 'the figure got its id')
})

test('objects#10 id 都齐了的时候不产生事务', () => {
  const state = stateOfDoc(docOf([figure('f1'), tableBlock('t1'), para('正文')]), [footnoteIdsPlugin()])
  const outcome = state.applyTransaction(state.tr.insert(state.doc.content.size, para('改了一下')))
  assert.equal(outcome.transactions.length, 1, 'nothing to repair, nothing appended')
})

// ---------------------------------------------------------------------------
// objects#10 / #12 — a name that is taken is handed out again, once
// ---------------------------------------------------------------------------

test('objects#12 拖进来 / 撤销重做带进来的一张同 id 的图：换成新 id，原有的不动', () => {
  const state = stateOfDoc(docOf([figure('同一'), para('正文')]), [footnoteIdsPlugin()])
  // What a drop, or the redo of a paste, inserts: the source JSON with its id.
  const tr = state.tr.insert(state.doc.child(0).nodeSize, figure('同一'))
  assert.equal(tr.steps.length, 1, 'precondition: one replace step')
  const next = apply(state, tr)

  const ids = objectIds(next.doc)
  assert.equal(ids.length, 2)
  assert.equal(ids[0], '同一', 'the figure a cross_ref points at keeps its name')
  assert.notEqual(ids[1], '同一', `the copy got the same name again: ${JSON.stringify(ids)}`)
  assert.deepEqual(errorsOf(next.doc), [], 'the document still saves')
})

test('objects#12 从剪贴板粘贴一张同 id 的图：落进文稿后 id 唯一', () => {
  const state = caretIn(stateOfDoc(docOf([figure('同一'), para('正文')]), [footnoteIdsPlugin()]), '正文')
  const tr = pasteTransaction(state, new Slice(Fragment.from(figure('同一')), 0, 0))
  assert.ok(tr, 'precondition: a block slice goes through the paste path')
  const next = apply(state, tr)

  const ids = objectIds(next.doc)
  assert.equal(ids.length, 2)
  assert.equal(ids[0], '同一')
  assert.equal(new Set(ids).size, 2, `ids must be unique: ${JSON.stringify(ids)}`)
  assert.deepEqual(errorsOf(next.doc), [], 'the document still saves')
})

test('objects#12 撤销再重做：重新带回来的那张图又拿到自己的 id', () => {
  let state = stateOfDoc(docOf([figure('同一'), para('正文')]), [history(), footnoteIdsPlugin()])
  state = apply(state, state.tr.insert(state.doc.child(0).nodeSize, figure('同一')))
  assert.equal(new Set(objectIds(state.doc)).size, 2, 'precondition: the insertion was repaired')

  let undone = null
  undo(state, (tr) => {
    undone = tr
  })
  assert.ok(undone, 'precondition: there is something to undo')
  const back = apply(state, undone)
  assert.deepEqual(objectIds(back.doc), ['同一'], 'undo takes the copy away')

  let redone = null
  redo(back, (tr) => {
    redone = tr
  })
  assert.ok(redone, 'precondition: there is something to redo')
  const again = apply(back, redone)
  const ids = objectIds(again.doc)
  assert.equal(ids.length, 2, 'redo brings the copy back')
  assert.equal(ids[0], '同一', 'and the original keeps its name')
  assert.equal(new Set(ids).size, 2, `ids must be unique after redo: ${JSON.stringify(ids)}`)
  assert.deepEqual(errorsOf(again.doc), [], 'the document still saves')
})

// ---------------------------------------------------------------------------
// The heading id gate: what `# ` produces is a block type change
// ---------------------------------------------------------------------------

test('headings `# ` 生成的标题当场就有 id', () => {
  const { state, dispatched } = typeInto([manuscriptInputRules(schema), headingIdsPlugin()], '# ')
  assert.equal(state.doc.child(0).type.name, 'heading', 'precondition: the rule made a heading')
  assert.equal(state.doc.child(0).attrs.level, 1)

  // The gate must let this through: `# ` changes a block's type, which is a
  // `ReplaceAroundStep` around the new heading node, not a replace of a range.
  const rule = dispatched[dispatched.length - 1]
  assert.equal(mayBringHeadingIds(rule), true, '`# ` 的步骤里应当带着标题节点')

  const id = state.doc.child(0).attrs.id
  assert.ok(typeof id === 'string' && id.startsWith('h'), `the heading has no id: ${JSON.stringify(id)}`)
})

// ---------------------------------------------------------------------------
// The gate: ordinary typing never reads the document
// ---------------------------------------------------------------------------

test('普通打字、删字、加粗：两个补 id 的 plugin 都不看文档，也不产生事务', () => {
  const plugins = [headingIdsPlugin(), footnoteIdsPlugin()]
  const state = stateOfDoc(
    docOf([
      node('heading', { level: 1, id: 'h1' }, [text('第一章')]),
      figure('f1'),
      para('正文'),
      node('math_display', { id: 'e1', latex: 'x' })
    ]),
    plugins
  )
  assert.deepEqual(objectIds(state.doc), ['f1', 'e1'], 'precondition: every object has its id')

  const edits = {
    打字: (current) => current.tr.insertText('x', 1),
    删字: (current) => current.tr.delete(1, 2),
    加粗: (current) => current.tr.addMark(1, 2, schema.marks.strong.create())
  }
  for (const [name, make] of Object.entries(edits)) {
    let transactions = 0
    const walks = docWalks(() => {
      transactions = state.applyTransaction(make(state)).transactions.length
    })
    assert.equal(transactions, 1, `${name}：没有补 id 的事务`)
    assert.equal(walks, 0, `${name} 不该走全文`)
  }

  // And the plugins say so themselves, on the transaction the view would hand
  // them: a transaction they see is a transaction they must answer for.
  const typed = state.tr.insertText('x', 1)
  const next = state.apply(typed)
  for (const plugin of plugins) {
    assert.equal(
      plugin.spec.appendTransaction.call(plugin, [typed], state, next),
      null,
      'nothing to repair, so nothing appended'
    )
  }

  // The counter is not blind: a step whose slice holds a figure does walk, once,
  // and the repair is what follows. A walk written the other way is counted too,
  // so an implementation that reads the document through `descendants` cannot
  // slip past this test.
  assert.equal(docWalks(() => state.doc.descendants(() => true)), 1, 'the counter sees a walk from the root')
  const base = stateOfDoc(docOf([figure('f1'), para('正文')]), plugins)
  let appended = 0
  const walks = docWalks(() => {
    appended = base.applyTransaction(base.tr.insert(base.doc.child(0).nodeSize, figure('f1'))).transactions.length
  })
  assert.equal(walks, 1, '一张图进 slice：走一遍全文就够了')
  assert.equal(appended, 2, 'and the repair is appended')
})

test('objects#12 脚注和图恰好同名：两种名字各管各的，谁也不被改写', () => {
  const doc = docOf([
    figure('同一'),
    para([text('正文'), node('footnote', { id: '同一' }, [para('注')])])
  ])
  const state = stateOfDoc(doc, [footnoteIdsPlugin()])
  // A step that makes the pass look, so "untouched" means something.
  const next = apply(state, state.tr.insert(state.doc.child(0).nodeSize, figure('同一')))
  assert.equal(objectIds(next.doc)[1] !== '同一', true, 'precondition: the copy was renamed')

  const notes = []
  next.doc.descendants((child) => {
    if (child.type.name === 'footnote') notes.push(child.attrs.id)
    return true
  })
  assert.deepEqual(notes, ['同一'], 'validate does not compare a note id with an object id')
  assert.deepEqual(objectIds(next.doc)[0], '同一', 'and the figure a cross_ref points at keeps its name')
  assert.deepEqual(errorsOf(next.doc), [], 'the document still saves')
})

// ---------------------------------------------------------------------------
// headings — one id per heading, and what Enter in a heading really does
// ---------------------------------------------------------------------------

/**
 * Presses Enter through the keymap the view binds (`manuscriptKeymap`), not
 * `tr.split`: what a reader's key press does is the thing under test, and the
 * two are not the same command chain.
 */
function pressEnter(state) {
  const binding = manuscriptKeymap(schema, {
    isRecording: () => false,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  let transaction = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state, dispatch: (tr) => (transaction = tr), composing: false },
    { key: 'Enter', preventDefault() {} }
  )
  assert.equal(handled, true, 'Enter was not handled')
  assert.ok(transaction, 'Enter dispatched nothing')
  return state.applyTransaction(transaction)
}

/** Every block id in the document, in document order. */
function blockIds(doc) {
  const ids = []
  doc.descendants((child) => {
    if (typeof child.attrs.id === 'string' && child.attrs.id) ids.push(child.attrs.id)
    return true
  })
  return ids
}

/** A manuscript body with one section heading in the middle of it. */
const headingFixture = () =>
  docOf([para('前文'), node('heading', { level: 1, id: 'h1' }, [text('第一章')]), para('正文')])

test('headings 标题中间按 Enter：前半段保留原 id，后半段是正文段落，文稿仍能保存', () => {
  const doc = headingFixture()
  const headingPos = findPos(doc, (child) => child.type.name === 'heading')
  // 第一章 at offset 2: the caret stands between 二 and 章.
  const state = at(stateOfDoc(doc, [history(), headingIdsPlugin(), footnoteIdsPlugin()]), headingPos + 3)
  assert.equal(state.selection.$from.parent.textContent, '第一章', 'precondition: the caret is in the heading')

  const next = pressEnter(state).state
  next.doc.check()

  assert.deepEqual(
    childTypes(next.doc),
    ['paragraph', 'heading', 'paragraph', 'paragraph'],
    'the heading was split into a heading and a paragraph, not into two headings'
  )
  assert.equal(next.doc.child(1).attrs.id, 'h1', 'the first half is the section a cross_ref points at, so it keeps the id')
  assert.equal(next.doc.child(1).textContent, '第一')
  assert.equal(next.doc.child(2).type.name, 'paragraph', 'the second half is body text')
  assert.equal(next.doc.child(2).textContent, '章')

  assert.deepEqual(blockIds(next.doc), ['h1'], 'no two blocks share an id')
  assert.deepEqual(errorsOf(next.doc), [], 'the manuscript still saves')
})

test('headings 标题中间按 Enter 后，⌘Z 一次回到拆分之前', () => {
  const doc = headingFixture()
  const headingPos = findPos(doc, (child) => child.type.name === 'heading')
  const state = at(stateOfDoc(doc, [history(), headingIdsPlugin(), footnoteIdsPlugin()]), headingPos + 3)
  const before = JSON.stringify(state.doc.toJSON())

  const outcome = pressEnter(state)
  assert.notEqual(JSON.stringify(outcome.state.doc.toJSON()), before, 'precondition: Enter changed the document')
  assert.equal(outcome.transactions.length, 1, 'the split was one transaction, and nothing had to be repaired')

  let undone = null
  undo(outcome.state, (tr) => {
    undone = tr
  })
  assert.ok(undone, 'precondition: there is something to undo')
  const back = apply(outcome.state, undone)
  assert.equal(JSON.stringify(back.doc.toJSON()), before, '一次 ⌘Z 就回到拆分之前')
})

test('headings 标题中间按 Enter 时，补 id 的 pass 不多占一步撤销', () => {
  // The gate opens on a split (its slice holds the heading), so the pass does
  // look — and must still append nothing, because no id needs repairing.
  const doc = headingFixture()
  const headingPos = findPos(doc, (child) => child.type.name === 'heading')
  const state = at(stateOfDoc(doc, [history(), headingIdsPlugin(), footnoteIdsPlugin()]), headingPos + 3)
  const outcome = pressEnter(state)

  const split = outcome.transactions[0]
  assert.equal(mayBringHeadingIds(split), true, 'a split is a step the heading pass looks at')
  assert.deepEqual(outcome.transactions.length, 1, 'and it finds nothing to repair, so nothing is appended')

  let undone = null
  undo(outcome.state, (tr) => {
    undone = tr
  })
  assert.ok(undone, 'precondition: there is something to undo')
  assert.equal(JSON.stringify(apply(outcome.state, undone).doc.toJSON()), JSON.stringify(state.doc.toJSON()))
})

test('headings 带进来的同 id 标题：先出现的那节保留原名，后出现的换成新 id，文稿仍能保存', () => {
  const doc = headingFixture()
  let state = stateOfDoc(doc, [headingIdsPlugin()])
  // What a paste, a drop or a redo hands the document: a second section wearing
  // the first one's id. The step's slice holds a heading, which is what the gate
  // reads, so this is the path a copy actually takes.
  const copy = node('heading', { level: 2, id: 'h1' }, [text('副本')])
  const tr = state.tr.insert(state.doc.content.size, copy)
  assert.equal(mayBringHeadingIds(tr), true, 'the gate lets a heading in')
  const outcome = state.applyTransaction(tr)
  state = outcome.state

  const headings = []
  state.doc.descendants((child) => {
    if (child.type.name === 'heading') headings.push(child.attrs.id)
    return true
  })
  assert.equal(headings.length, 2, 'precondition: two headings')
  assert.equal(headings[0], 'h1', 'the section a cross_ref points at keeps its name')
  assert.notEqual(headings[1], 'h1', `the copy got the same name again: ${JSON.stringify(headings)}`)
  assert.equal(String(headings[1]).startsWith('h'), true, `a heading id still reads like one: ${headings[1]}`)
  assert.deepEqual(errorsOf(state.doc), [], 'no "duplicate id" left')

  const repairs = outcome.transactions.slice(1)
  assert.equal(repairs.length, 1, 'the id pass appended one transaction')
  assert.equal(repairs[0].getMeta('addToHistory'), false, 'and it is outside the undo history')
})

test('headings 纯函数：缺 id 或与前面重复的标题按文档顺序得到新 id', () => {
  const doc = docOf([
    node('heading', { level: 1, id: 'h1' }, [text('一')]),
    node('heading', { level: 1, id: 'h1' }, [text('一又一遍')]),
    node('heading', { level: 2, id: null }, [text('二')]),
    node('heading', { level: 2, id: 'h9' }, [text('三')])
  ])
  const positions = []
  doc.descendants((child, pos) => {
    if (child.type.name === 'heading') positions.push(pos)
    return true
  })
  let serial = 0
  // h1 is taken, so the first repair is offered h2; the missing one after it gets h3.
  assert.deepEqual(headingIdsToRepair(doc, (prefix) => `${prefix}${(serial += 1)}`), [
    { pos: positions[1], id: 'h2' },
    { pos: positions[2], id: 'h3' }
  ])

  const clean = docOf([node('heading', { level: 1, id: 'h1' }, [text('一')]), node('heading', { level: 2, id: 'h2' }, [text('二')])])
  assert.deepEqual(headingIdsToRepair(clean, (prefix) => `${prefix}new`), [], 'unique ids are never rewritten')
})

// ---------------------------------------------------------------------------
// objects#12 — Enter cannot split an object into two of the same id
// ---------------------------------------------------------------------------

test('objects#12 图 / 表的题注里按 Enter：不会拆出第二个同 id 的对象', () => {
  // Both are isolating: Enter in a caption is the caption rule's (leave the
  // object, start a paragraph after it), so the object is never split. Pinned
  // anyway — an object that *did* come out twice would be caught by the same
  // pass, but only if the key path really goes through it.
  const figures = docOf([para('前文'), figure('f1'), figure('f2'), para('之后')])
  const figureCaret = findPos(figures, (child) => child.type.name === 'figure_caption') + 1 + 2
  const figureState = at(stateOfDoc(figures, [history(), footnoteIdsPlugin()]), figureCaret)
  assert.equal(figureState.selection.$from.parent.type.name, 'figure_caption', 'precondition: the caret is in the caption')
  const afterFigure = pressEnter(figureState).state
  afterFigure.doc.check()
  assert.deepEqual(objectIds(afterFigure.doc), ['f1', 'f2'], 'neither figure was split, and no id was renamed')
  assert.deepEqual(errorsOf(afterFigure.doc), [], 'the document still saves')

  const tables = docOf([para('前文'), tableBlock('t1', '甲'), tableBlock('t2', '乙'), para('之后')])
  const tableCaret = findPos(tables, (child) => child.type.name === 'table_caption') + 1
  const tableState = at(stateOfDoc(tables, [history(), footnoteIdsPlugin()]), tableCaret)
  assert.equal(tableState.selection.$from.parent.type.name, 'table_caption', 'precondition: the caret is in the caption')
  const afterTable = pressEnter(tableState).state
  afterTable.doc.check()
  assert.deepEqual(objectIds(afterTable.doc), ['t1', 't2'], 'the table was not split, and no id was renamed')
  assert.deepEqual(errorsOf(afterTable.doc), [], 'the document still saves')
})
