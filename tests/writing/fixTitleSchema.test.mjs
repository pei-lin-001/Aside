/**
 * The manuscript's title is one node, at the top — and the document's default
 * block is a paragraph.
 *
 * Pins `docs/plan/writing-audit-*.md` text#5 / table#6 and the Enter-at-the-start
 * defect found in review:
 *
 * - `title` used to be a member of the `block` group, so ProseMirror's "which
 *   block belongs here?" (`defaultBlockAt` / `fillBefore`) answered *title*: Enter
 *   at the start of a paragraph, or deleting the last block, wrote a manuscript
 *   title into the middle of the page, and selecting everything and typing turned
 *   the paper into its own title.
 * - `heading` was the first textblock of the `block` group, so once the title was
 *   out of it that default would have become a section heading.
 * - Files already written that way have to keep opening: every title that is not
 *   the document's first child is read as a paragraph.
 *
 * State level only: real schema, real keymap, real commands, no DOM.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { Fragment, Node as PMNode, Schema } from 'prosemirror-model'
import { AllSelection, EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { history, redo, undo } from 'prosemirror-history'
import { deleteSelection } from 'prosemirror-commands'

import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { emptyDocument } from '../../src/shared/writing/manuscripts.ts'
import { migrateDocJson, parseManuscript, validate } from '../../src/shared/writing/schema/json.ts'
import { manuscriptKeymap } from '../../src/renderer/src/writing/editor/keymap.ts'
import { setTitle } from '../../src/renderer/src/writing/editor/commands.ts'

// --- builders --------------------------------------------------------------

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value, attrs = null) =>
  node('paragraph', attrs, typeof value === 'string' ? (value ? [text(value)] : []) : (value ?? []))
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)
const heading = (attrs, value) => node('heading', { level: 1, id: null, numbered: true, align: null, ...attrs }, value ? [text(value)] : [])
const title = (value, align = null) => node('title', { align }, value ? [text(value)] : [])

// --- readers ---------------------------------------------------------------

/** Positions of every `title` in the document, in document order. */
function titleIndexes(doc) {
  const found = []
  doc.descendants((child, pos) => {
    if (child.type.name !== 'title') return true
    found.push(pos)
    return false
  })
  return found
}

/** The document holds at most one title, and it is the first child (position 0). */
function assertOneTitleAtTop(doc, where) {
  const found = titleIndexes(doc)
  assert.ok(found.length <= 1, `${where}: the document has ${found.length} titles at ${JSON.stringify(found)}`)
  if (found.length) assert.equal(found[0], 0, `${where}: the title is not the document's first child`)
}

/** Every node's own content fits its content expression. */
function assertValidTree(parent, where = 'doc') {
  assert.equal(parent.type.validContent(parent.content), true, `${where}: ${parent.type.name} content does not fit its spec`)
  parent.forEach((child, offset) => {
    if (child.isTextblock || child.isLeaf) return
    assertValidTree(child, `${where}.${child.type.name}[${offset}]`)
  })
}

/** The types of the document's children, for a readable failure message. */
function shape(doc) {
  const blocks = []
  doc.forEach((child) => blocks.push(`${child.type.name}(${child.textContent})`))
  return blocks.join(' | ')
}

/** Caret position as `type(text)@offset`, plus its index in the document. */
function where(state) {
  const { $from } = state.selection
  return `${$from.parent.type.name}(${$from.parent.textContent})@${$from.parentOffset} top${$from.index(0)}`
}

function errorsOf(doc) {
  return validate(doc, { referenceIds: new Set(), assetNames: null }).errors
}

// --- pressing keys ---------------------------------------------------------

/**
 * Presses Enter through the keymap the view binds (`manuscriptKeymap`), not
 * `tr.split`: what a reader's key press does is the thing under test.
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

/** A state with the plugins the editor runs, and the caret where asked. */
function stateAt(doc, from, to = null) {
  const state = EditorState.create({ doc, plugins: [history()] })
  return state.apply(
    state.tr.setSelection(to === null ? TextSelection.create(doc, from) : TextSelection.create(doc, from, to))
  )
}

/** Undo once, returning the state after it. */
function undoOnce(state) {
  let undone = null
  undo(state, (tr) => {
    undone = tr
  })
  assert.ok(undone, 'precondition: there is something to undo')
  return state.applyTransaction(undone).state
}

/** A body: title, a paragraph above, and the block the tests stand in. */
const bodyWith = (block) => docOf([title('题目'), para('前文'), block])

// ---------------------------------------------------------------------------
// The schema: no title in the block group, and paragraph first in it
// ---------------------------------------------------------------------------

test('schema：title 不在 block 组里，默认块在 doc 顶层 / 列表项 / 单元格 / 引用块里都是 paragraph', () => {
  assert.equal(schema.nodes.title.spec.group, undefined, 'title 不是 block 组成员')
  assert.equal(schema.nodes.doc.validContent(Fragment.from(title('只有题目'))), false, '只有 title 的文档不再合法')
  assert.equal(
    schema.nodes.doc.validContent(Fragment.from([title('题目'), para('正文')])),
    true,
    'title + 正文才是文档'
  )

  // The default block of every position a caret can open a line in. This is the
  // order of the `block` group, so the assertion fails if `heading` is ever
  // declared before `paragraph` again.
  const doc = docOf([title('题目'), para('正文'), heading({}, '第一章')])
  assert.equal(doc.contentMatchAt(1).defaultType.name, 'paragraph', 'doc 顶层：title 之后')
  assert.equal(doc.contentMatchAt(3).defaultType.name, 'paragraph', 'doc 顶层：正文之后')
  for (const name of ['list_item', 'table_cell', 'table_header', 'blockquote']) {
    assert.equal(schema.nodes[name].contentMatch.defaultType.name, 'paragraph', `${name} 的默认块`)
  }
  assert.equal(schema.nodes.doc.contentMatch.fillBefore(Fragment.empty, true).firstChild.type.name, 'paragraph', '删空文档后补上的块')
})

// ---------------------------------------------------------------------------
// Reading a document an older build wrote
// ---------------------------------------------------------------------------

/**
 * A file from before the schema change: a manuscript title, an empty title in the
 * middle (Enter at the start of a line), a lone title left behind by deleting the
 * last block, a title inside a table cell, and a second title at the top level.
 */
function legacyFile() {
  const inline = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) })
  const emptyPara = { type: 'paragraph', attrs: { align: null, indentFirst: null, indentLeft: 0 } }
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', attrs: { align: null }, content: [inline('题目')] },
        { ...emptyPara, content: [inline('第一段')] },
        { type: 'title', attrs: { align: null } },
        { ...emptyPara, content: [inline('第二段')] },
        { type: 'title', attrs: { align: 'center' }, content: [inline('孤零零的一行', [{ type: 'strong' }])] },
        {
          type: 'table_block',
          attrs: { id: 't1', align: 'center' },
          content: [
            { type: 'table_caption' },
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
                      content: [
                        { type: 'title', attrs: { align: null }, content: [inline('格子里的题目')] },
                        { ...emptyPara, content: [inline('格子里的话')] }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        },
        { type: 'title', attrs: { align: null }, content: [inline('第二个题目')] }
      ]
    }
  }
}

/** Every piece of text in a document JSON, in document order. */
function textsOf(json) {
  const out = []
  const walk = (item) => {
    if (!item) return
    if (typeof item.text === 'string') out.push(item.text)
    for (const child of item.content ?? []) walk(child)
  }
  walk(json)
  return out
}

test('读盘迁移：文中的空 title、单元格里的 title、第二个 title 都读成 paragraph，文字一个不少', () => {
  const file = legacyFile()
  const before = JSON.stringify(file)
  const { doc } = parseManuscript(file, [])

  assert.equal(JSON.stringify(file), before, '读盘不修改传来的 JSON')
  assertOneTitleAtTop(doc, '读盘后')
  assert.equal(doc.child(0).type.name, 'title', '开头的题目还是题目')
  assert.equal(doc.child(0).textContent, '题目')
  assertValidTree(doc)
  assert.deepEqual(errorsOf(doc), [], 'validate 通过')

  // Not one word lost, in order — a title becomes the paragraph it was standing
  // in for, and nothing else moves.
  assert.deepEqual(textsOf(doc.toJSON()), textsOf(file.doc), '文字一个不少')

  // The lone title that had words and an alignment keeps both.
  const lone = doc.child(4)
  assert.equal(lone.type.name, 'paragraph')
  assert.equal(lone.textContent, '孤零零的一行')
  assert.equal(lone.attrs.align, 'center', '对齐留着')
  assert.deepEqual(lone.firstChild.marks.map((mark) => mark.type.name), ['strong'], '加粗也留着')

  // The empty title that Enter left in the middle is an empty paragraph: the
  // blank line the author saw is still a blank line they can type in.
  assert.equal(doc.child(2).type.name, 'paragraph', shape(doc))
  assert.equal(doc.child(2).content.size, 0)

  // The title inside the cell is a paragraph in the cell, above the cell's words.
  const cell = doc.child(5).child(1).child(0).child(0)
  assert.deepEqual(
    [...Array(cell.childCount).keys()].map((index) => cell.child(index).type.name),
    ['paragraph', 'paragraph']
  )
  assert.equal(cell.child(0).textContent, '格子里的题目')

  // The second title at the top level is body text now.
  assert.equal(doc.child(6).type.name, 'paragraph')
  assert.equal(doc.child(6).textContent, '第二个题目')
})

test('读盘迁移：渲染层那条路（先 migrateDocJson 再 fromJSON）得到同一份文档，且能编辑', () => {
  const file = legacyFile()
  const json = migrateDocJson(file.doc)
  assert.equal(JSON.stringify(file), JSON.stringify(legacyFile()), 'migrateDocJson 不修改入参')

  const fromParse = parseManuscript(file, []).doc
  const fromRenderer = PMNode.fromJSON(schema, json)
  assert.deepEqual(fromRenderer.toJSON(), fromParse.toJSON(), '两条路读出同一份文档')
  assertOneTitleAtTop(fromRenderer, '渲染层读入后')
  assertValidTree(fromRenderer)

  // Editable: a keystroke lands in the block the reader sees, and the document is
  // still one this schema can hold.
  const state = stateAt(fromRenderer, fromRenderer.child(0).nodeSize + 1)
  assert.equal(state.selection.$from.parent.textContent, '第一段', 'precondition: 光标在第一段里')
  const typed = state.apply(state.tr.insertText('改'))
  assert.equal(typed.doc.child(1).textContent, '改第一段')
  assertValidTree(typed.doc)
  assertOneTitleAtTop(typed.doc, '打字之后')
})

test('读盘迁移：没有迁移需要的文档原样返回', () => {
  const doc = docOf([title('题目'), para('正文'), heading({ id: 'h1' }, '第一章')])
  const json = doc.toJSON()
  assert.deepEqual(migrateDocJson(json), json, '干净的文档一个字节都不改')
  assert.deepEqual(parseManuscript({ schemaVersion: 1, doc: json }, []).doc.toJSON(), json)
})

// ---------------------------------------------------------------------------
// Enter at the start of a block: a line above it, the block untouched
// ---------------------------------------------------------------------------

test('顶层正文段开头按 Enter：上面多一个空 paragraph，原段（含对齐）不动，光标在原段开头', () => {
  const attrs = { align: 'center', indentFirst: true, indentLeft: 2 }
  const doc = bodyWith(para('正文', attrs))
  const before = JSON.stringify(doc.toJSON())
  const start = doc.child(2).nodeSize === 0 ? 0 : doc.child(0).nodeSize + doc.child(1).nodeSize + 1

  const outcome = pressEnter(stateAt(doc, start))
  const next = outcome.state.doc
  assertValidTree(next)
  assertOneTitleAtTop(next, 'Enter 之后')
  assert.deepEqual(
    [...Array(next.childCount).keys()].map((index) => next.child(index).textContent),
    ['题目', '前文', '', '正文'],
    shape(next)
  )
  assert.deepEqual({ ...next.child(3).attrs }, attrs, '原段的 attrs 一个都没丢')
  assert.equal(where(outcome.state), 'paragraph(正文)@0 top3', '光标留在原段开头')
  assert.deepEqual(errorsOf(next), [])

  assert.equal(outcome.transactions.length, 1, '一次按键一条事务')
  assert.equal(JSON.stringify(undoOnce(outcome.state).doc.toJSON()), before, '一次 ⌘Z 回到按键之前')
})

test('标题开头按 Enter：上面多一个空 paragraph，标题的 id / level / numbered / align 全都留着', () => {
  const attrs = { level: 2, id: 'h1', numbered: false, align: 'center' }
  const doc = bodyWith(heading(attrs, '第一章'))
  const before = JSON.stringify(doc.toJSON())
  const start = doc.child(0).nodeSize + doc.child(1).nodeSize + 1

  const outcome = pressEnter(stateAt(doc, start))
  const next = outcome.state.doc
  assertValidTree(next)
  assertOneTitleAtTop(next, 'Enter 之后')
  assert.deepEqual(
    [...Array(next.childCount).keys()].map((index) => next.child(index).type.name),
    ['title', 'paragraph', 'paragraph', 'heading'],
    shape(next)
  )
  assert.deepEqual({ ...next.child(3).attrs }, attrs, '标题还是那个标题')
  assert.equal(next.child(3).textContent, '第一章')
  assert.equal(where(outcome.state), 'heading(第一章)@0 top3', '光标留在标题开头')
  assert.deepEqual(errorsOf(next), [])

  assert.equal(JSON.stringify(undoOnce(outcome.state).doc.toJSON()), before, '一次 ⌘Z 回到按键之前')
})

test('选区从段首开始按 Enter：选区删掉，剩下的字留在原段，上面多一个空 paragraph', () => {
  // 正文段, with 正文 selected from the block's start.
  const doc = bodyWith(para('正文段'))
  const start = doc.child(0).nodeSize + doc.child(1).nodeSize + 1
  const outcome = pressEnter(stateAt(doc, start, start + 2))
  const next = outcome.state.doc

  assertValidTree(next)
  assertOneTitleAtTop(next, 'Enter 之后')
  assert.deepEqual(
    [...Array(next.childCount).keys()].map((index) => next.child(index).textContent),
    ['题目', '前文', '', '段'],
    shape(next)
  )
  assert.equal(where(outcome.state), 'paragraph(段)@0 top3')
})

test('选区从标题开头开始时按 Enter：标题留着 id 和 level，上面多一个空 paragraph', () => {
  const attrs = { level: 1, id: 'h1', numbered: true, align: null }
  const doc = bodyWith(heading(attrs, '第一章'))
  const start = doc.child(0).nodeSize + doc.child(1).nodeSize + 1
  const outcome = pressEnter(stateAt(doc, start, start + 2))
  const next = outcome.state.doc

  assertValidTree(next)
  assertOneTitleAtTop(next, 'Enter 之后')
  assert.deepEqual(
    [...Array(next.childCount).keys()].map((index) => next.child(index).type.name),
    ['title', 'paragraph', 'paragraph', 'heading'],
    shape(next)
  )
  assert.deepEqual({ ...next.child(3).attrs }, attrs)
  assert.equal(next.child(3).textContent, '章')
  assert.equal(where(outcome.state), 'heading(章)@0 top3')
})

// ---------------------------------------------------------------------------
// The other two paths the title-as-default-block broke
// ---------------------------------------------------------------------------

test('选中顶层 math_display 按 Enter：多出一个 paragraph，不出现 title', () => {
  const math = node('math_display', { id: 'e1', latex: 'x' })
  const doc = docOf([title('题目'), para('前文'), math, para('之后')])
  const mathPos = doc.child(0).nodeSize + doc.child(1).nodeSize
  const state = EditorState.create({ doc, plugins: [history()] })
  const selected = state.apply(state.tr.setSelection(NodeSelection.create(doc, mathPos)))

  const outcome = pressEnter(selected)
  const next = outcome.state.doc
  assertValidTree(next)
  assertOneTitleAtTop(next, 'Enter 之后')
  assert.deepEqual(
    [...Array(next.childCount).keys()].map((index) => next.child(index).type.name),
    ['title', 'paragraph', 'math_display', 'paragraph', 'paragraph'],
    shape(next)
  )
  assert.equal(next.child(2).attrs.id, 'e1', '公式没被改名，也没被拆开')
})

test('全选后打字：整篇变成一段正文，不是标题', () => {
  const doc = docOf([title('题目'), heading({ id: 'h1' }, '第一章'), para('正文')])
  const state = EditorState.create({ doc })
  const all = state.apply(state.tr.setSelection(new AllSelection(state.doc)))
  const typed = all.apply(all.tr.insertText('新字', all.selection.from, all.selection.to))

  assert.equal(shape(typed.doc), 'paragraph(新字)', 'words go into body text')
  assert.deepEqual(titleIndexes(typed.doc), [], 'no title is left behind')
  assertValidTree(typed.doc)
  assert.deepEqual(errorsOf(typed.doc), [])
})

test('删掉文档里唯一一张表：剩下的是 paragraph', () => {
  const table = node('table_block', { id: 't1' }, [
    node('table_caption'),
    node('table', null, [node('table_row', null, [node('table_cell', null, [para('甲')])])])
  ])
  const doc = docOf([table])
  const state = EditorState.create({ doc })
  const selected = state.apply(state.tr.setSelection(NodeSelection.create(doc, 0)))
  // The base keymap's Delete/Backspace on a selected block: exactly this command.
  let transaction = null
  deleteSelection(selected, (tr) => (transaction = tr))
  assert.ok(transaction, 'the selection was deleted')
  const next = selected.applyTransaction(transaction).state.doc

  assert.equal(shape(next), 'paragraph()', 'the line left behind is body text')
  assert.deepEqual(titleIndexes(next), [], 'and not a title')
  assertValidTree(next)
})

test('稿件标题自己按 Enter：现有行为不动，光标进下面的正文段，题目只有一个', () => {
  const doc = docOf([title('题目'), para('正文')])
  const before = JSON.stringify(doc.toJSON())

  const atStart = pressEnter(stateAt(doc, 1)).state
  assert.equal(JSON.stringify(atStart.doc.toJSON()), before, '题目开头回车不改文档')
  assert.equal(atStart.selection.$from.parent.textContent, '正文', '光标进正文段')

  const atEnd = pressEnter(stateAt(doc, 3)).state
  assert.equal(JSON.stringify(atEnd.doc.toJSON()), before, '题目末尾回车不改文档')
  assert.equal(atEnd.selection.$from.parent.textContent, '正文')
  assertOneTitleAtTop(atEnd.doc, '题目回车之后')
})

test('迁移后的 JSON 直接 fromJSON(...).check() 通过，原文字一个不少', () => {
  const file = legacyFile()
  const json = migrateDocJson(file.doc)

  // What the editor and the exporters do with it: build the node and check it.
  // `check()` walks every descendant and validates each content expression, so it
  // is the question "does this document fit the schema at all".
  const doc = PMNode.fromJSON(schema, json)
  assert.doesNotThrow(() => doc.check(), '迁移后的文档仍然装不进 schema')
  assertOneTitleAtTop(doc, '读入后')
  assert.deepEqual(textsOf(json), textsOf(file.doc), '文字一个不少')

  // And the migration is what makes the difference: the same file straight from
  // disk is a document this schema cannot hold.
  assert.throws(() => PMNode.fromJSON(schema, file.doc).check(), '未迁移的旧文档竟然也通过 check()')
})

// ---------------------------------------------------------------------------
// Enter at the start of a line: what `splitBlockAs` does, in our keymap
//
// The cases below are translated from prosemirror-commands' own test suite
// (`test/test-commands.ts`, `describe("splitBlock")`, read at
// ~/Dev/aside-refs/ProseMirror_prosemirror-commands). Each says which reference
// test it comes from; where our keymap deliberately answers differently, the
// comment says so.
// ---------------------------------------------------------------------------

/** Attribute defaults, so a tree shows only what a test actually set. */
const ATTR_DEFAULTS = {
  align: null,
  indentFirst: null,
  indentLeft: 0,
  lang: 'zh',
  headingNumbering: true,
  level: 2,
  id: null,
  numbered: true,
  colspan: 1,
  rowspan: 1,
  colwidth: null,
  order: 1,
  grid: null,
  latex: '',
  src: '',
  alt: '',
  width: 0,
  height: 0,
  ids: [],
  locator: null,
  target: null,
  form: 'label'
}

/** The document as indented lines, with every non-default attribute spelled out. */
function tree(node, indent = '') {
  if (node.isText) return [`${indent}text ${JSON.stringify(node.text)}`]
  const attrs = Object.entries(node.attrs ?? {})
    .filter(([name, value]) => !(name in ATTR_DEFAULTS) || ATTR_DEFAULTS[name] !== value)
    .map(([name, value]) => ` ${name}=${JSON.stringify(value)}`)
    .join('')
  const lines = [`${indent}${node.type.name}${attrs}`]
  node.forEach((child) => lines.push(...tree(child, `${indent}  `)))
  return lines
}

/** The whole node, indented, including its own line. */
const treeOf = (node) => tree(node).join('\n')

/** The document's own children, one line each, without the `doc` line. */
const shapeOf = (doc) => tree(doc).slice(1).map((line) => line.slice(2)).join('\n')

/** A one-paragraph heading, level 1, with an id unless a test names one. */
const sectionOf = (value, attrs = {}) => heading({ level: 1, id: 'h1', ...attrs }, value)

test('参考「splits a paragraph at the end」：段尾回车，新段在下面', () => {
  const doc = docOf([para('foo')])
  const next = pressEnter(stateAt(doc, 4)).state
  assert.equal(shapeOf(next.doc), ['paragraph', '  text "foo"', 'paragraph'].join('\n'))
  assert.equal(where(next), 'paragraph()@0 top1', 'the caret did not move into the new line')
})

test('参考「split a paragraph in the middle」：段中回车，拆成两段', () => {
  const doc = docOf([para('foobar')])
  const next = pressEnter(stateAt(doc, 4)).state
  assert.equal(shapeOf(next.doc), ['paragraph', '  text "foo"', 'paragraph', '  text "bar"'].join('\n'))
  assert.equal(where(next), 'paragraph(bar)@0 top1')
})

test('参考「splits a paragraph from a heading」：标题末尾回车，新段是正文', () => {
  const doc = docOf([sectionOf('foo')])
  const next = pressEnter(stateAt(doc, 4)).state
  assert.equal(shapeOf(next.doc), ['heading level=1 id="h1"', '  text "foo"', 'paragraph'].join('\n'))
  assert.equal(next.doc.child(0).attrs.id, 'h1', 'the heading lost its id')
})

test('参考「splits off a normal paragraph when splitting at the start of a textblock」：标题开头回车，上方是一个正文段', () => {
  const doc = docOf([sectionOf('foo')])
  const next = pressEnter(stateAt(doc, 1)).state
  assert.equal(shapeOf(next.doc), ['paragraph', 'heading level=1 id="h1"', '  text "foo"'].join('\n'))
  assert.equal(where(next), 'heading(foo)@0 top1', 'the caret left the heading it was in')
})

test('参考「deletes selected content」：选区被删掉，块在选区处拆开', () => {
  const doc = docOf([para('foobar')])
  const next = pressEnter(stateAt(doc, 3, 5)).state
  assert.equal(shapeOf(next.doc), ['paragraph', '  text "fo"', 'paragraph', '  text "ar"'].join('\n'))
})

test('参考「splits a heading in two when in the middle」：我们这版后半截是正文段，不是第二个标题', () => {
  // Deliberate difference: `splitBlockAs` names `paragraph` for the block that
  // keeps the words (`keymap.ts`), because a manuscript's sections are what the
  // numbering and the outline read. The reference leaves two headings here.
  const doc = docOf([sectionOf('foobar')])
  const next = pressEnter(stateAt(doc, 4)).state
  assert.equal(
    shapeOf(next.doc),
    ['heading level=1 id="h1"', '  text "foo"', 'paragraph', '  text "bar"'].join('\n')
  )
})

test('参考「splits off a normal paragraph …」的段落形态：正文段开头回车，上方多一个空段', () => {
  const doc = docOf([para('foo')])
  const next = pressEnter(stateAt(doc, 1)).state
  assert.equal(shapeOf(next.doc), ['paragraph', 'paragraph', '  text "foo"'].join('\n'))
  assert.equal(where(next), 'paragraph(foo)@0 top1')
})

test('空块：空段落回车不多出格式以外的东西；两段之间的空行回车只多一行空段', () => {
  const empty = docOf([para('')])
  const once = pressEnter(stateAt(empty, 1)).state
  assert.equal(shapeOf(once.doc), ['paragraph', 'paragraph'].join('\n'))

  const between = docOf([para('甲'), para(''), para('乙')])
  const twice = pressEnter(stateAt(between, 5)).state
  assert.equal(
    shapeOf(twice.doc),
    ['paragraph', '  text "甲"', 'paragraph', 'paragraph', 'paragraph', '  text "乙"'].join('\n')
  )
})

test('嵌套：引用块里段中回车，两段都在引用块里', () => {
  const doc = docOf([node('blockquote', null, [para('foobar')])])
  const next = pressEnter(stateAt(doc, 5)).state
  assert.equal(
    shapeOf(next.doc),
    ['blockquote', '  paragraph', '    text "foo"', '  paragraph', '    text "bar"'].join('\n')
  )
})

test('选区跨两段：文字被删掉，块在选区处合上再拆开', () => {
  const doc = docOf([para('甲段'), para('乙段')])
  const next = pressEnter(stateAt(doc, 2, 5)).state
  assert.equal(shapeOf(next.doc), ['paragraph', '  text "甲"', 'paragraph', '  text "乙段"'].join('\n'))
})

// ---------------------------------------------------------------------------
// The same rule one level down: a cell, a quote, a note
// ---------------------------------------------------------------------------

test('单元格里段首回车：原段的 align / indent 不变，上面多一个空段，光标在原段开头，⌘Z 一次复原', () => {
  const attrs = { align: 'center', indentFirst: true, indentLeft: 2 }
  const doc = docOf([
    node('table_block', { id: 't1' }, [
      node('table_caption'),
      node('table', null, [node('table_row', null, [node('table_cell', null, [para('甲', attrs)])])])
    ])
  ])
  const before = JSON.stringify(doc.toJSON())
  const paragraphPos = (() => {
    let found = -1
    doc.descendants((child, pos) => {
      if (found < 0 && child.type.name === 'paragraph') found = pos
      return found < 0
    })
    return found
  })()

  const outcome = pressEnter(stateAt(doc, paragraphPos + 1))
  const cell = outcome.state.doc.child(0).child(1).child(0).child(0)
  assert.equal(
    treeOf(cell),
    ['table_cell', '  paragraph', '  paragraph align="center" indentFirst=true indentLeft=2', '    text "甲"'].join('\n')
  )
  assert.deepEqual({ ...cell.child(1).attrs }, attrs, 'the paragraph lost its formatting')
  assert.equal(where(outcome.state), 'paragraph(甲)@0 top0', 'the caret left the paragraph it was in')
  assert.equal(outcome.transactions.length, 1, 'the key press was more than one transaction')
  assert.equal(JSON.stringify(undoOnce(outcome.state).doc.toJSON()), before, '一次 ⌘Z 没回到按键之前')
})

test('引用块里段首回车：原段的 align / indent 不变，上面多一个空段，光标在原段开头，⌘Z 一次复原', () => {
  const attrs = { align: 'right', indentFirst: false, indentLeft: 1 }
  const doc = docOf([para('前文'), node('blockquote', null, [para('引文', attrs), para('引文二')]), para('之后')])
  const before = JSON.stringify(doc.toJSON())
  const quoteStart = doc.child(0).nodeSize + 1

  const outcome = pressEnter(stateAt(doc, quoteStart + 1))
  const quote = outcome.state.doc.child(1)
  assert.equal(
    treeOf(quote),
    [
      'blockquote',
      '  paragraph',
      '  paragraph align="right" indentFirst=false indentLeft=1',
      '    text "引文"',
      '  paragraph',
      '    text "引文二"'
    ].join('\n')
  )
  assert.equal(where(outcome.state), 'paragraph(引文)@0 top1', 'the caret left the paragraph it was in')
  assert.equal(outcome.transactions.length, 1)
  assert.equal(JSON.stringify(undoOnce(outcome.state).doc.toJSON()), before, '一次 ⌘Z 没回到按键之前')
})

test('脚注里段首回车：原段的 align / indent 不变，上面多一个空段，光标在原段开头，⌘Z 一次复原', () => {
  const attrs = { align: 'justify', indentFirst: false, indentLeft: 3 }
  const doc = docOf([
    para([text('正文'), node('footnote', { id: 'fn1' }, [para('注', attrs)])]),
    para('之后')
  ])
  const before = JSON.stringify(doc.toJSON())
  const notePos = (() => {
    let found = -1
    doc.descendants((child, pos) => {
      if (found < 0 && child.type.name === 'footnote') found = pos
      return found < 0
    })
    return found
  })()

  const outcome = pressEnter(stateAt(doc, notePos + 2))
  const note = outcome.state.doc.child(0).child(1)
  assert.equal(
    treeOf(note),
    ['footnote id="fn1"', '  paragraph', '  paragraph align="justify" indentFirst=false indentLeft=3', '    text "注"'].join('\n')
  )
  assert.equal(where(outcome.state), 'paragraph(注)@0 top0', 'the caret left the paragraph it was in')
  assert.equal(outcome.transactions.length, 1)
  assert.equal(JSON.stringify(undoOnce(outcome.state).doc.toJSON()), before, '一次 ⌘Z 没回到按键之前')
})

test('列表项保持现状：段首回车在上面拆出一个空项，不是空段落', () => {
  const doc = docOf([node('bullet_list', null, [node('list_item', null, [para('项目')])])])
  const next = pressEnter(stateAt(doc, 3)).state
  assert.equal(
    shapeOf(next.doc),
    [
      'bullet_list',
      '  list_item',
      '    paragraph',
      '  list_item',
      '    paragraph',
      '      text "项目"'
    ].join('\n')
  )
})

test('父节点不接受默认块时，这条命令不处理，交给链上后面的命令', () => {
  // A container that holds exactly one paragraph: at the index before it there is
  // no default block, so opening a line above it is not this key's business.
  const narrow = new Schema({
    nodes: schema.spec.nodes.update('blockquote', { ...schema.spec.nodes.get('blockquote'), content: 'paragraph' }),
    marks: schema.spec.marks
  })
  const binding = manuscriptKeymap(narrow, {
    isRecording: () => false,
    suggestion: () => ({ author: '模型', time: 't' })
  })
  const quote = narrow.nodes.blockquote.create(null, narrow.nodes.paragraph.create(null, narrow.text('引文')))
  const doc = narrow.nodes.doc.create(null, [quote])
  const state = EditorState.create({ doc })
  const atStart = state.apply(state.tr.setSelection(TextSelection.create(doc, 2)))

  let transaction = null
  const handled = binding.props.handleKeyDown.call(
    binding,
    { state: atStart, dispatch: (tr) => (transaction = tr), composing: false },
    { key: 'Enter', preventDefault() {} }
  )
  assert.equal(handled, false, 'the key was claimed although the parent cannot hold a second block')
  assert.equal(transaction, null, 'something was dispatched')
  assert.equal(tree(doc).join('\n'), ['doc', '  blockquote', '    paragraph', '      text "引文"'].join('\n'))
})

// ---------------------------------------------------------------------------
// A document is its title plus at least one body block
// ---------------------------------------------------------------------------

/** A `title` node as the JSON a file holds, with or without words. */
const titleJson = (value) => ({ type: 'title', attrs: { align: null }, ...(value === null ? {} : { content: [{ type: 'text', text: value }] }) })

test('迁移：只有标题的旧文稿补一个空正文段，[] 补成一段正文，都能过 check()', () => {
  const cases = [
    ['[title]', [titleJson('题目')], true],
    ['[title(空)]', [titleJson(null)], true],
    ['[]', [], false]
  ]
  for (const [name, content, keepsTitle] of cases) {
    const json = { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content }

    // The reading path every open goes through.
    const parsed = parseManuscript({ schemaVersion: 1, doc: json }, []).doc
    assert.equal(parsed.childCount, keepsTitle ? 2 : 1, `${name}: 迁移后不是「标题 + 一段正文」`)
    assert.equal(parsed.lastChild.type.name, 'paragraph', `${name}: 补的不是正文段`)
    assert.equal(parsed.lastChild.content.size, 0, `${name}: 补的正文段不是空的`)
    assert.doesNotThrow(() => parsed.check(), `${name}: 迁移后仍装不进 schema`)
    if (keepsTitle) {
      assert.equal(parsed.firstChild.type.name, 'title', `${name}: 题目没了`)
      assert.equal(parsed.firstChild.textContent, name === '[title]' ? '题目' : '')
    }

    // The renderer path: the same JSON, migrated, then built by hand.
    const fromJson = PMNode.fromJSON(schema, migrateDocJson(json))
    assert.deepEqual(fromJson.toJSON(), parsed.toJSON(), `${name}: 两条路读出的文档不一致`)
    assert.doesNotThrow(() => fromJson.check(), `${name}: 渲染层那条路装不进 schema`)
  }
})

test('setTitle：文稿只有一段时，同一事务里补一个空正文段，光标留在标题里，⌘Z 一次复原', () => {
  const doc = docOf([para('旧稿的题目')])
  const before = JSON.stringify(doc.toJSON())
  const state = stateAt(doc, 3)
  assert.equal(state.selection.$from.parent.textContent, '旧稿的题目', 'precondition: the caret is in the paragraph')

  const transaction = setTitle(state)
  assert.ok(transaction, 'setTitle gave no transaction')
  const outcome = state.applyTransaction(transaction)
  assert.equal(
    shapeOf(outcome.state.doc),
    ['title', '  text "旧稿的题目"', 'paragraph'].join('\n'),
    'the document is not the title plus one empty body block'
  )
  assert.equal(where(outcome.state), 'title(旧稿的题目)@2 top0', 'the caret did not stay in the title')
  assert.equal(outcome.transactions.length, 1, 'the press was more than one transaction')
  assertValidTree(outcome.state.doc)
  assert.equal(JSON.stringify(undoOnce(outcome.state).doc.toJSON()), before, '一次 ⌘Z 没回到改之前')
})

test('setTitle：正文不止一段时不多补空段', () => {
  const doc = docOf([para('旧稿的题目'), para('正文')])
  const state = stateAt(doc, 1)
  const next = state.applyTransaction(setTitle(state)).state.doc
  assert.equal(
    shapeOf(next),
    ['title', '  text "旧稿的题目"', 'paragraph', '  text "正文"'].join('\n')
  )
  assertValidTree(next)
})

// ---------------------------------------------------------------------------
// Nowhere else can make a document without a body block
// ---------------------------------------------------------------------------

test('自查：全选删除后仍是一个合法文档', () => {
  for (const [name, doc] of [
    ['标题 + 一段正文', docOf([title('题目'), para('正文')])],
    ['只有一段正文', docOf([para('正文')])]
  ]) {
    const state = EditorState.create({ doc, plugins: [history()] })
    const all = state.apply(state.tr.setSelection(new AllSelection(state.doc)))
    let transaction = null
    deleteSelection(all, (tr) => (transaction = tr))
    assert.ok(transaction, `${name}: the selection was not deleted`)
    const next = all.applyTransaction(transaction).state.doc
    assert.ok(next.childCount >= 1, `${name}: 删除后没有块`)
    assert.equal(schema.nodes.doc.validContent(next.content), true, `${name}: 删除后文档不合法`)
    assert.equal(next.firstChild.type.name !== 'title' || next.childCount > 1, true, `${name}: 只剩标题`)
  }
})

test('自查：删掉唯一的正文块，ProseMirror 补回一个空段落', () => {
  const doc = docOf([title('题目'), para('正文')])
  const state = EditorState.create({ doc, plugins: [history()] })
  const selected = state.apply(state.tr.setSelection(NodeSelection.create(doc, doc.child(0).nodeSize)))
  let transaction = null
  deleteSelection(selected, (tr) => (transaction = tr))
  assert.ok(transaction, 'the block was not deleted')
  const next = selected.applyTransaction(transaction).state.doc
  assert.equal(shapeOf(next), ['title', '  text "题目"', 'paragraph'].join('\n'))
  assertValidTree(next)
})

test('自查：新建文稿的初始文档就是标题加一段正文', () => {
  const file = emptyDocument()
  const doc = parseManuscript(file, []).doc
  assert.equal(shapeOf(doc), ['title', 'paragraph'].join('\n'))
  assert.doesNotThrow(() => doc.check())
  assertValidTree(doc)
})

test('自查：setTitle 之后撤销、重做都仍是合法文档', () => {
  const doc = docOf([para('旧稿的题目')])
  const state = stateAt(doc, 1)
  const titled = state.applyTransaction(setTitle(state)).state
  const undone = undoOnce(titled)
  assert.equal(shapeOf(undone.doc), shapeOf(doc), '撤销没有回到原样')
  assertValidTree(undone.doc)

  let redone = null
  redo(undone, (tr) => (redone = tr))
  assert.ok(redone, 'precondition: there is something to redo')
  const again = undone.applyTransaction(redone).state.doc
  assert.equal(shapeOf(again), shapeOf(titled.doc))
  assertValidTree(again)
})
