/**
 * 复制自本编辑器的一块, read back: the HTML a block writes with its `toDOM`,
 * parsed by the schema's own rules, and the transaction a paste of blocks makes.
 *
 * The first half exists because two of this schema's node types write DOM that
 * another node type also parses: `table_block` writes `<figure data-table-block>`
 * and `figure` parses `figure`, `table_caption` writes
 * `<figcaption data-table-caption>` and `figure_caption` parses `figcaption`.
 * Parse rules are ordered by `priority` alone (50 when a rule says nothing), so
 * the table nodes need to say 60 — without it a copied or imported table came
 * back as a figure with an empty picture, its caption and rows spilled out as
 * siblings (measured in `e2e/writing-dragcopy.e2e.mjs`).
 *
 * The parse runs under node against `@xmldom/xmldom`, which has the DOM pieces
 * ProseMirror's parser reads (`getAttribute`, `firstChild`, `childNodes`,
 * `textContent`) but no selector engine; the two helpers at the top of this
 * file are that missing piece, and nothing else. A real browser parses the same
 * HTML in the e2e.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { DOMParser as XmlDOMParser } from '@xmldom/xmldom'
import { DOMParser as ProseMirrorDOMParser, Fragment, Slice } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../src/shared/writing/schema/schema.ts'
import { pasteTransaction } from '../src/renderer/src/writing/editor/text/paste.ts'

// ---------------------------------------------------------------------------
// The DOM pieces xmldom does not have
// ---------------------------------------------------------------------------

/**
 * Whether an element matches one of the selectors this schema's parse rules use
 * (`p`, `img[src]`, `h1.manuscript-title`, `[style*="page-break"]`, and a comma
 * list of them). The browser has `matches`; xmldom does not, and ProseMirror
 * calls it for every rule against every element.
 */
function matches(node, selector) {
  return selector.split(',').some((part) => matchesOne(node, part.trim()))
}

function matchesOne(node, selector) {
  const found = /^([a-z0-9]+)?(?:\.([\w-]+))?(?:\[([\w-]+)(?:([*^$]?=)"?([^"\]]*)"?)?\])?$/i.exec(selector)
  if (!found) return false
  const [, tag, className, attribute, operator, value] = found
  if (tag && node.nodeName.toLowerCase() !== tag.toLowerCase()) return false
  if (className && !(node.getAttribute('class') ?? '').split(/\s+/).includes(className)) return false
  if (attribute) {
    const raw = node.getAttribute(attribute)
    if (raw == null) return false
    if (!operator) return true
    if (operator === '*=') return raw.includes(value)
    return raw === value
  }
  return true
}

function addMatches(node) {
  if (node.nodeType === 1) {
    node.matches = function (selector) {
      return matches(this, selector)
    }
  }
  for (let child = node.firstChild; child; child = child.nextSibling) addMatches(child)
}

/**
 * A node as the HTML its own `toDOM` writes.
 *
 * The one difference from a browser's serializer is the one XML needs: an empty
 * element is closed (`<img …/>`), because the whole point is to run this HTML
 * through a parser that has no HTML error recovery.
 */
const VOID_TAGS = new Set(['img', 'br', 'hr', 'col'])

const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttribute = (value) => escapeText(value).replace(/"/g, '&quot;')

function nodeHtml(node) {
  if (node.isText) return escapeText(node.text)
  const content = () => {
    const children = []
    node.forEach((child) => children.push(nodeHtml(child)))
    return children.join('')
  }
  return specHtml(node.type.spec.toDOM(node), content)
}

function specHtml(spec, content) {
  if (spec === 0) return content()
  if (!Array.isArray(spec)) return ''
  const [tag, second, ...rest] = spec
  const attrs = second && typeof second === 'object' && !Array.isArray(second) ? second : null
  const children = attrs ? rest : [second, ...rest]
  const attributes = attrs
    ? Object.entries(attrs)
        .map(([name, value]) => ` ${name}="${escapeAttribute(String(value))}"`)
        .join('')
    : ''
  if (VOID_TAGS.has(tag)) return `<${tag}${attributes}/>`
  const inner = children
    .filter((child) => child !== undefined && child !== null)
    .map((child) => specHtml(child, content))
    .join('')
  return `<${tag}${attributes}>${inner}</${tag}>`
}

/** The document `html` parses into under this schema's own parse rules. */
function parse(html) {
  const document = new XmlDOMParser().parseFromString(`<root>${html}</root>`, 'text/xml')
  addMatches(document.documentElement)
  return ProseMirrorDOMParser.fromSchema(schema).parse(document.documentElement)
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const paragraph = (text) => schema.nodes.paragraph.create(null, text ? [schema.text(text)] : [])

const image = schema.nodes.image.create({ src: 'assets/a.png', alt: '示意图', width: 480, height: 200 })

const figure = schema.nodes.figure.create({ id: 'fig-1', align: 'center' }, [
  image,
  schema.nodes.figure_caption.create(null, schema.text('示意图'))
])

const cell = (type, text, colspan = 1) =>
  schema.nodes[type].create({ colspan, rowspan: 1, colwidth: null }, [paragraph(text)])

const tableBlock = schema.nodes.table_block.create({ id: 'tab-1', align: 'center' }, [
  schema.nodes.table_caption.create(null, schema.text('实验数据')),
  schema.nodes.table.create(null, [
    schema.nodes.table_row.create(null, [cell('table_header', '甲', 2)]),
    schema.nodes.table_row.create(null, [cell('table_cell', '乙', 2)])
  ])
])

const blocks = (...nodes) => new Slice(Fragment.fromArray(nodes), 0, 0)

// ---------------------------------------------------------------------------
// Parsing a copy back
// ---------------------------------------------------------------------------

test('表块写成图的样子也能读回表块：表题在前、colspan 保住、没有空图', () => {
  const document = parse([paragraph('正文'), figure, tableBlock].map(nodeHtml).join(''))

  assert.deepEqual(
    document.content.content.map((node) => node.type.name),
    ['paragraph', 'figure', 'table_block'],
    `解析出来的是 ${JSON.stringify(document.content.content.map((node) => node.type.name))}`
  )

  // The figure is still a figure: its picture, not an empty one, and its caption.
  const read = document.child(1)
  assert.equal(read.child(0).type.name, 'image')
  assert.equal(read.child(0).attrs.src, 'assets/a.png')
  assert.equal(read.child(1).type.name, 'figure_caption')
  assert.equal(read.child(1).textContent, '示意图')

  // The table block is the block, caption and table as two children of it.
  const table = document.child(2)
  assert.equal(table.child(0).type.name, 'table_caption')
  assert.equal(table.child(0).textContent, '实验数据')
  assert.equal(table.child(1).type.name, 'table')
  assert.equal(table.child(1).childCount, 2)
  assert.equal(table.child(1).child(0).child(0).attrs.colspan, 2)
  assert.equal(table.child(1).child(1).child(0).attrs.colspan, 2)
  assert.equal(table.child(1).child(1).child(0).type.name, 'table_cell')

  // The failure this test is here for: the table block read as a figure left an
  // image with no `src` in the document.
  const empty = []
  document.descendants((node) => {
    if (node.type.name === 'image' && !node.attrs.src) empty.push(node)
  })
  assert.deepEqual(empty, [], '文档里出现了空图')
})

test('一张普通的图仍然读成图，不是表块', () => {
  const alone = parse(nodeHtml(figure))
  assert.equal(alone.childCount, 1)
  assert.equal(alone.child(0).type.name, 'figure')
  assert.equal(alone.child(0).child(0).attrs.src, 'assets/a.png')
})

// ---------------------------------------------------------------------------
// Pasting blocks
// ---------------------------------------------------------------------------

/** A state on a title and one paragraph, with the caret at the paragraph's end. */
function stateAtEnd() {
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.title.create(null, schema.text('文稿')),
    paragraph('正文')
  ])
  return EditorState.create({ doc, schema, selection: TextSelection.create(doc, doc.content.size - 1) })
}

test('粘进来的图、表、公式各得一个新 id，自己带着 id 的不动', () => {
  // Nothing on a clipboard carries an id — an id is the block's identity here,
  // not something the DOM says — so a copied block arrives without one. Left
  // without one it prints unnumbered and `validate` refuses it, so the paste
  // gives it a fresh one; a block that already has one keeps it.
  const figureNoId = figure.type.create({ ...figure.attrs, id: null }, figure.content)
  const tableNoId = tableBlock.type.create({ ...tableBlock.attrs, id: null }, tableBlock.content)
  const state = stateAtEnd()
  const transaction = pasteTransaction(state, blocks(figureNoId, tableNoId, figure))
  assert.ok(transaction, '整块的粘贴没有产生事务')
  const after = state.apply(transaction).doc
  const ids = after.content.content.slice(2).map((node) => node.attrs.id)
  assert.equal(ids.length, 3)
  assert.match(ids[0], /^f/, `图片块应有新 id，现在是 ${ids[0]}`)
  assert.match(ids[1], /^t/, `表格块应有新 id，现在是 ${ids[1]}`)
  assert.equal(ids[2], 'fig-1', '自己带着 id 的块应保持它')
})

test('复制的单元格区间（顶层是表格行）交回 ProseMirror', () => {
  // A copy of a range of cells is a slice of `table_row`s; a row is not a block
  // the document can hold, so putting it between blocks would make an invalid
  // document. ProseMirror's own paste is where it is declined, as before.
  const row = tableBlock.child(1).child(0)
  assert.equal(pasteTransaction(stateAtEnd(), blocks(row, tableBlock.child(1).child(1))), null)
})
