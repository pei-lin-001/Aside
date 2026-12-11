/**
 * 文字与粘贴: what survives a paste, where a paste and a drop land, and a list's
 * numbering rows.
 *
 * The HTML half is checked as text: `cleanPastedHtml` is the function the editor
 * gives ProseMirror's `transformPastedHTML`, so its exact output is the whole
 * contract between a foreign clipboard and the schema. The document half is
 * checked as a document: the same transactions a paste, a drop and a menu row
 * dispatch are applied to a bare `EditorState` here, and the JSON is read back.
 * Both halves are also driven through the real editor in
 * `e2e/writing-text.e2e.mjs` — that is where the clipboard's HTML meets
 * Chromium's parser, which node does not have.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { Fragment, Slice } from 'prosemirror-model'
import { history, undo } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../src/shared/writing/schema/schema.ts'
import {
  cleanPastedHtml,
  cleanStyle,
  headingTag,
  pasteTransaction,
  plainTextTransaction,
  dropTransaction
} from '../src/renderer/src/writing/editor/text/paste.ts'
import {
  continuedOrder,
  listContextMenu,
  numberingTransaction,
  orderedListAt,
  previousOrderedList
} from '../src/renderer/src/writing/editor/text/listNumbering.ts'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const paragraph = (text, attrs = {}, marks = null) =>
  schema.nodes.paragraph.create(
    attrs,
    text ? [marks ? schema.text(text, marks) : schema.text(text)] : []
  )

const list = (type, items, attrs = {}) =>
  schema.nodes[type].create(attrs, items.map((text) => schema.nodes.list_item.create(null, paragraph(text))))

/** A title and one paragraph, which is where a paste starts. */
function baseDoc() {
  return schema.nodes.doc.create(null, [
    schema.nodes.title.create(null, schema.text('文稿')),
    paragraph('第一段正文')
  ])
}

/** A state on the document with the caret at `pos` (or the selection `from`–`to`). */
function stateAt(doc, from, to = from) {
  return EditorState.create({ doc, schema, selection: TextSelection.create(doc, from, to) })
}

/** Where the words of the last paragraph end. */
function endOf(doc) {
  return doc.content.size - 1
}

/** Position of the first character of the `index`-th top-level block. */
function startOfBlock(doc, index) {
  let pos = 0
  for (let i = 0; i < index; i += 1) pos += doc.child(i).nodeSize
  return pos + 1
}

const blocks = (...nodes) => new Slice(Fragment.fromArray(nodes), 0, 0)

/** A document as JSON with plain objects, so that a fixture can be compared to it. */
const plain = (node) => JSON.parse(JSON.stringify(node.toJSON()))

// ---------------------------------------------------------------------------
// What survives a paste
// ---------------------------------------------------------------------------

/** A Word paragraph as it lands on the clipboard: mso vocabulary, colour, centred. */
const WORD_HTML = [
  '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head>',
  '<meta name=Generator content="Microsoft Word 15">',
  '<style><!-- p.MsoNormal {mso-style-name:Normal; font-size:10.5pt;} --></style></head>',
  '<body lang=ZH-CN><div class=WordSection1>',
  "<p class=MsoNormal style='mso-pagination:widow-orphan;font-size:10.5pt;font-family:宋体;color:#c00000'>",
  "<b>加粗的</b><span style='mso-spacerun:yes'>&nbsp;</span>",
  "<span style='font-family:宋体;font-weight:bold'>粗体文字</span><o:p></o:p></p>",
  "<p class=MsoNormal align=center style='text-align:center;line-height:150%'>",
  "<span style='font-size:14pt;color:#1F4E79'>居中的字</span></p>",
  "<h1 style='mso-outline-level:1'><span lang=EN-US>标题一</span></h1>",
  '<ol start=5><li class=MsoListParagraph>第五项</li></ol>',
  '</div></body></html>'
].join('')

test('Word 的粘贴只留下加粗、居中和标题层级', () => {
  // Written out in full on purpose: every surviving character is a decision
  // (the bold run, the centred paragraph, the heading one level in, the list's
  // start number), and every missing one is a decision too (the colour, the
  // font, the size, the line height, `<o:p>`, `<style>`, `class`, `lang`).
  assert.equal(
    cleanPastedHtml(WORD_HTML),
    '<div><p><b>加粗的</b>\u00a0<span style="font-weight: bold">粗体文字</span></p>' +
      '<p style="text-align: center">居中的字</p>' +
      '<h2>标题一</h2>' +
      '<ol start="5"><li>第五项</li></ol></div>'
  )
})

test('网页的粘贴丢掉 class 和其余样式，留下居中、斜体、链接和列表', () => {
  const html =
    '<div class="article" style="font-family: Georgia; font-size: 18px; line-height: 1.8; color: #222">' +
    '<p class="lead" style="text-align: center; background: #fff">一段<em>斜体</em>与<strong>粗</strong>，' +
    '还有<sup>上标</sup>和<a href="https://example.com/x" class="lnk" target="_blank">链接</a>。<br>换行</p>' +
    '<span style="color: red">&nbsp;</span>' +
    '<ul><li class="i">一</li><li>二</li></ul></div>'
  assert.equal(
    cleanPastedHtml(html),
    '<div><p style="text-align: center">一段<em>斜体</em>与<strong>粗</strong>，' +
      '还有<sup>上标</sup>和<a href="https://example.com/x">链接</a>。<br>换行</p>\u00a0' +
      '<ul><li>一</li><li>二</li></ul></div>'
  )
})

test('从本编辑器复制的 HTML 和表格的 HTML 原样交给它自己的主人', () => {
  // Our own copy carries ProseMirror's slice markup, the ids of formulas,
  // footnotes and citations, and a picture's width.
  const own = '<div data-pm-slice="1 1 []"><p>带<span data-math-inline data-latex="E=mc^2">公式</span></p></div>'
  assert.equal(cleanPastedHtml(own), own)
  // A table is read by the table group's plugin before this one runs.
  const table = '<table><tr><td class=a style="color:red">x</td></tr></table>'
  assert.equal(cleanPastedHtml(table), table)
})

test('样式的取舍：留下版式组读得回的，丢掉画不出来的一切', () => {
  assert.equal(
    cleanStyle(
      'text-align: center; mso-line-height-rule:exactly; color: rgb(0,0,0); font-size: 10.5pt; ' +
        'text-indent: 21pt; padding-left: 2em; font-weight: bold; font-style: italic; ' +
        'page-break-before: always; background: yellow; letter-spacing: 1px'
    ),
    'text-align: center; text-indent: 21pt; padding-left: 2em; font-weight: bold; ' +
      'font-style: italic; page-break-before: always'
  )
  // `!important` is a hint to this browser, not a value.
  assert.equal(cleanStyle('text-align: right !important'), 'text-align: right')
  // A normal weight is not bold.
  assert.equal(cleanStyle('font-weight: normal'), '')
})

test('标题层级：Word 的 h1 是这里的标题 1，最深到三级', () => {
  assert.equal(headingTag('h1'), 'h2')
  assert.equal(headingTag('h2'), 'h3')
  assert.equal(headingTag('h3'), 'h4')
  assert.equal(headingTag('h5'), 'h4')
  assert.equal(headingTag('p'), 'p')
})

// ---------------------------------------------------------------------------
// Where a paste lands
// ---------------------------------------------------------------------------

test('⇧⌘V：按行拆成段落，不带任何标记', () => {
  const doc = baseDoc()
  const state = stateAt(doc, endOf(doc))
  const transaction = plainTextTransaction(state, '**不是加粗** 的一行\n\n第二行\r\n第三行\n')
  assert.ok(transaction, '纯文本没有产生事务')

  const after = state.apply(transaction).doc
  assert.deepEqual(plain(after).content.slice(2), [
    { type: 'paragraph', attrs: { align: null, indentFirst: null, indentLeft: 0 }, content: [{ type: 'text', text: '**不是加粗** 的一行' }] },
    { type: 'paragraph', attrs: { align: null, indentFirst: null, indentLeft: 0 }, content: [{ type: 'text', text: '第二行' }] },
    { type: 'paragraph', attrs: { align: null, indentFirst: null, indentLeft: 0 }, content: [{ type: 'text', text: '第三行' }] }
  ])
})

test('粘贴整段到一行中间：拆行插入，不包成脚注', () => {
  const doc = baseDoc()
  // Caret after 「第一段」 — a reader pasting a Word paragraph into a sentence.
  const state = stateAt(doc, startOfBlock(doc, 1) + 3)
  const transaction = pasteTransaction(state, blocks(paragraph('甲的整段'), paragraph('乙的整段')))
  assert.ok(transaction, '整段粘贴没有产生事务')

  const after = state.apply(transaction).doc
  assert.deepEqual(
    plain(after).content.map((node) => (node.content ?? []).map((child) => child.text ?? child.type).join('')),
    ['文稿', '第一段', '甲的整段', '乙的整段', '正文']
  )
  assert.equal(
    JSON.stringify(plain(after)).includes('"footnote"'),
    false,
    '粘贴被包成了脚注（ProseMirror 的默认包装）'
  )
})

test('ProseMirror 已经把整段包进脚注时，拆开它插进去', () => {
  // What a real paste of two Word paragraphs into the middle of a line put in
  // front of the handler (read back from the running editor): one footnote with
  // no id, holding both paragraphs. The id is what tells a wrapping apart from a
  // footnote the reader wrote.
  const doc = baseDoc()
  const state = stateAt(doc, startOfBlock(doc, 1) + 3)
  const wrapped = new Slice(
    Fragment.from(
      schema.nodes.footnote.create({ id: null }, [paragraph('甲的整段'), paragraph('乙的整段')])
    ),
    0,
    0
  )
  const transaction = pasteTransaction(state, wrapped)
  assert.ok(transaction, '被包过的整段没有产生事务')
  const after = state.apply(transaction).doc
  assert.deepEqual(
    plain(after).content.map((node) => (node.content ?? []).map((child) => child.text ?? child.type).join('')),
    ['文稿', '第一段', '甲的整段', '乙的整段', '正文']
  )

  // A footnote with an id is the reader's own: it stays as it is.
  const real = new Slice(
    Fragment.from(schema.nodes.footnote.create({ id: 'fn1' }, [paragraph('注')])),
    0,
    0
  )
  assert.equal(pasteTransaction(state, real), null)
})

test('粘贴到空行：替换掉这一行，不留空段', () => {
  const doc = schema.nodes.doc.create(null, [schema.nodes.title.create(null, schema.text('文稿')), paragraph('')])
  const state = stateAt(doc, startOfBlock(doc, 1))
  const transaction = pasteTransaction(state, blocks(paragraph('甲'), paragraph('乙')))
  assert.ok(transaction)
  const after = state.apply(transaction).doc
  assert.deepEqual(
    plain(after).content.map((node) => (node.content ?? []).map((child) => child.text ?? child.type).join('')),
    ['文稿', '甲', '乙']
  )
})

test('粘贴到文档里唯一的一行空段落：题目加粘进来的两段，一次 ⌘Z 回到粘贴之前', () => {
  const doc = schema.nodes.doc.create(null, [schema.nodes.title.create(null, schema.text('文稿')), paragraph('')])
  const before = JSON.stringify(doc.toJSON())
  const state = EditorState.create({
    doc,
    schema,
    plugins: [history()],
    selection: TextSelection.create(doc, startOfBlock(doc, 1))
  })
  const transaction = pasteTransaction(state, blocks(paragraph('甲'), paragraph('乙')))
  assert.ok(transaction, 'precondition: a block slice goes through the paste path')
  const pasted = state.apply(transaction)

  // The empty line the words were pasted into is gone, and the document keeps
  // its one body block plus what was pasted — no filler paragraph beside them.
  assert.deepEqual(
    plain(pasted.doc).content.map((node) => (node.content ?? []).map((child) => child.text ?? child.type).join('')),
    ['文稿', '甲', '乙']
  )

  let undone = null
  undo(pasted, (tr) => {
    undone = tr
  })
  assert.ok(undone, 'precondition: there is something to undo')
  assert.equal(JSON.stringify(pasted.apply(undone).doc.toJSON()), before, '一次 ⌘Z 回到粘贴之前')
})

test('粘贴到标题行：段落落在标题下面，标题还在', () => {
  const doc = baseDoc()
  const state = stateAt(doc, 2)
  const transaction = pasteTransaction(state, blocks(paragraph('甲'), paragraph('乙')))
  assert.ok(transaction)
  const after = state.apply(transaction).doc
  assert.deepEqual(
    plain(after).content.map((node) => `${node.type}:${(node.content ?? []).map((child) => child.text ?? child.type).join('')}`),
    ['title:文稿', 'paragraph:甲', 'paragraph:乙', 'paragraph:第一段正文']
  )
})

test('行内文字的粘贴交给 ProseMirror 自己', () => {
  const doc = baseDoc()
  const state = stateAt(doc, endOf(doc))
  const inline = new Slice(Fragment.from(schema.text('几个字')), 0, 0)
  assert.equal(pasteTransaction(state, inline), null)
})

// ---------------------------------------------------------------------------
// Where a drop lands
// ---------------------------------------------------------------------------

test('拖入整段：落点拆行，移动与复制各自成一份', () => {
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.title.create(null, schema.text('文稿')),
    paragraph('第一段正文'),
    paragraph('第二段正文')
  ])
  // A move: the words are selected at the source and dropped inside the first
  // paragraph. One transaction, so one ⌘Z puts them back.
  const source = startOfBlock(doc, 2)
  const state = stateAt(doc, source, source + 5)
  const moved = dropTransaction(
    state,
    blocks(paragraph('第二段')),
    startOfBlock(doc, 1) + 3,
    true
  )
  assert.ok(moved, '拖动没有产生事务')
  assert.equal(moved.docChanged, true)
  const after = state.apply(moved).doc
  assert.deepEqual(
    plain(after).content.map((node) => (node.content ?? []).map((child) => child.text ?? child.type).join('')),
    ['文稿', '第一段', '第二段', '正文', '']
  )

  // A copy (⌥): the source stays.
  const copied = dropTransaction(
    state,
    blocks(paragraph('第二段')),
    startOfBlock(doc, 1) + 3,
    false
  )
  assert.ok(copied)
  const copy = state.apply(copied).doc
  assert.deepEqual(
    plain(copy).content.map((node) => (node.content ?? []).map((child) => child.text ?? child.type).join('')),
    ['文稿', '第一段', '第二段', '正文', '第二段正文']
  )
})

test('拖入的整段落在自己身上：什么也不做，交给编辑器', () => {
  const doc = baseDoc()
  const state = stateAt(doc, startOfBlock(doc, 1) + 1, startOfBlock(doc, 1) + 4)
  assert.equal(dropTransaction(state, blocks(paragraph('甲')), startOfBlock(doc, 1) + 2, true), null)
})

test('行内文字的拖动交给 ProseMirror 自己', () => {
  const doc = baseDoc()
  const state = stateAt(doc, startOfBlock(doc, 1) + 1, startOfBlock(doc, 1) + 4)
  const inline = new Slice(Fragment.from(schema.text('文字')), 0, 0)
  assert.equal(dropTransaction(state, inline, endOf(doc), true), null)
})

// ---------------------------------------------------------------------------
// A list's numbering
// ---------------------------------------------------------------------------

/** Two ordered lists one after the other, which is how Word's lists continue. */
function numberedDoc() {
  return schema.nodes.doc.create(null, [
    schema.nodes.title.create(null, schema.text('文稿')),
    list('ordered_list', ['一', '二'], { order: 1 }),
    list('ordered_list', ['三', '四'], { order: 1 })
  ])
}

test('「继续上一列表编号」按前一个列表的末项接着数', () => {
  const doc = numberedDoc()
  const state = stateAt(doc, startOfBlock(doc, 2) + 2)
  const at = orderedListAt(state)
  assert.ok(at, '光标不在有序列表里')
  const previous = previousOrderedList(doc, at.pos)
  assert.ok(previous, '上一列表没找到')
  assert.equal(previous.attrs.order, 1)
  assert.equal(previous.childCount, 2)
  assert.equal(continuedOrder(previous), 3)

  const transaction = numberingTransaction(state, 'continue')
  assert.ok(transaction)
  const after = state.apply(transaction).doc
  assert.equal(after.child(2).attrs.order, 3)
  assert.equal(after.child(1).attrs.order, 1, '前一个列表被改了')
})

test('「重新从 1 开始」把这一列表的编号放回 1', () => {
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.title.create(null, schema.text('文稿')),
    list('ordered_list', ['三', '四'], { order: 3 })
  ])
  const state = stateAt(doc, startOfBlock(doc, 1) + 2)
  const transaction = numberingTransaction(state, 'restart')
  assert.ok(transaction)
  const after = state.apply(transaction).doc
  assert.equal(after.child(1).attrs.order, 1)
})

test('隔着一段的列表不算「上一列表」，行也不出现在正文里', () => {
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.title.create(null, schema.text('文稿')),
    list('ordered_list', ['一'], { order: 1 }),
    paragraph('中间的一段'),
    list('ordered_list', ['二'], { order: 1 })
  ])
  const second = startOfBlock(doc, 3)
  const at = orderedListAt(stateAt(doc, second + 2))
  assert.ok(at)
  assert.equal(previousOrderedList(doc, at.pos), null)

  const body = stateAt(doc, startOfBlock(doc, 2) + 1)
  const menu = listContextMenu()
  assert.deepEqual(menu({ state: body }), [], '正文上出现了列表菜单')

  const inList = stateAt(doc, second + 2)
  const groups = menu({ state: inList })
  assert.equal(groups.length, 1)
  assert.equal(groups[0].id, 'list')
  assert.deepEqual(
    groups[0].items.map((item) => [item.label, item.disabled === true]),
    [
      ['重新从 1 开始', true],
      ['继续上一列表编号', true]
    ]
  )
})
