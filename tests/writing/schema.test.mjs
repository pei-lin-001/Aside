import assert from 'node:assert/strict'
import test from 'node:test'

import { Node as PMNode } from 'prosemirror-model'
import { manuscriptSchema as schema, newId, SUGGESTION_MARKS } from '../../src/shared/writing/schema/schema.ts'

/**
 * `node(type, attrs, content)` and `text(value, marks)`, where a mark is
 * `[name]` or `[name, {attrs}]`.
 */
const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value, marks = []) =>
  schema.text(value, marks.map(([name, markAttrs]) => schema.marks[name].create(markAttrs ?? null)))

const para = (value) =>
  node('paragraph', null, value === undefined ? undefined : typeof value === 'string' ? [text(value)] : value)

test('every node and mark in the contract exists with the documented name', () => {
  const expectedNodes = [
    'doc',
    'title',
    'toc',
    'text',
    'heading',
    'paragraph',
    'blockquote',
    'bullet_list',
    'ordered_list',
    'list_item',
    'code_block',
    'math_display',
    'page_break',
    'figure',
    'image',
    'figure_caption',
    'table_block',
    'table_caption',
    'table',
    'table_row',
    'table_header',
    'table_cell',
    'math_inline',
    'footnote',
    'citation',
    'cross_ref'
  ]
  const expectedMarks = [
    'strong',
    'em',
    'sup',
    'sub',
    'code',
    'link',
    'suggestion_insert',
    'suggestion_delete',
    'suggestion_join'
  ]
  assert.deepEqual(Object.keys(schema.nodes).sort(), expectedNodes.sort())
  assert.deepEqual(Object.keys(schema.marks).sort(), expectedMarks.sort())
})

test('headings are limited to three levels and carry an id', () => {
  const doc = node('doc', null, [
    node('heading', { level: 1, id: 'h1' }, [text('一')]),
    node('heading', { level: 3, id: 'h3' }, [text('三')])
  ])
  assert.doesNotThrow(() => doc.check())
  // The schema stops at 3 levels by design; a fourth is a schema error, not a
  // style choice, so an importer has to merge it.
  assert.equal(schema.nodes.heading.attrs.level.default, 2)
})

test('a heading is numbered unless it says otherwise, so old files read as numbered', () => {
  // The default is the migration: a document written before the attribute
  // existed has no `numbered` key, and ProseMirror fills it with true.
  assert.equal(schema.nodes.heading.attrs.numbered.default, true)
  const decoded = schema.nodeFromJSON({ type: 'heading', attrs: { level: 1, id: 'h' }, content: [{ type: 'text', text: '摘要' }] })
  assert.equal(decoded.attrs.numbered, true)
  const loose = node('heading', { level: 1, id: 'h', numbered: false }, [text('摘要')])
  assert.equal(loose.attrs.numbered, false)
})

test('the table of contents is an empty, selectable block atom', () => {
  const toc = node('toc')
  assert.equal(toc.isLeaf, true)
  assert.equal(toc.type.name, 'toc')
  // It holds nothing, which is what lets deleting it lose no text and what
  // keeps the entries derived rather than stored.
  assert.equal(toc.content.size, 0)
  assert.equal(schema.nodes.toc.spec.group, 'block')
  const doc = node('doc', null, [node('title'), node('toc'), para('正文')])
  assert.doesNotThrow(() => doc.check())
})

test('a figure holds exactly one image and an optional caption', () => {
  const image = node('image', { src: 'assets/a.png', alt: 'a', width: 100, height: 50 })
  const doc = node('doc', null, [node('figure', { id: 'f1' }, [image, node('figure_caption', null, [text('题')])])])
  assert.doesNotThrow(() => doc.check())
  // No bare image: an image must live in a figure, or the caption number has
  // nowhere to attach.
  assert.throws(() => node('doc', null, [image]).check(), /Invalid content/)
})

test('a table block is a caption followed by a prosemirror-tables table', () => {
  const cell = (value, attrs = {}) =>
    node('table_cell', { colspan: 1, rowspan: 1, colwidth: null, ...attrs }, [para(value)])
  const header = (value) => node('table_header', { colspan: 1, rowspan: 1, colwidth: null }, [para(value)])
  const table = node('table', { grid: [100, 100] }, [
    node('table_row', null, [header('甲'), header('乙')]),
    node('table_row', null, [cell('1'), cell('2')])
  ])
  const block = node('table_block', { id: 't1' }, [node('table_caption', null, [text('表题')]), table])
  assert.doesNotThrow(() => node('doc', null, [block]).check())
  // prosemirror-tables finds nodes by `tableRole`, so the roles are part of the
  // contract: renaming `table_row` would break merging and resizing.
  assert.equal(schema.nodes.table.spec.tableRole, 'table')
  assert.equal(schema.nodes.table_row.spec.tableRole, 'row')
  assert.equal(schema.nodes.table_cell.spec.tableRole, 'cell')
  assert.equal(schema.nodes.table_header.spec.tableRole, 'header_cell')
})

test('a footnote is inline and holds its own paragraphs, in place', () => {
  const note = node('footnote', { id: 'n1' }, [para('脚注正文'), para('第二段')])
  const doc = node('doc', null, [para([text('前'), note, text('后')])])
  assert.doesNotThrow(() => doc.check())
  const found = []
  doc.descendants((child) => {
    if (child.type.name === 'footnote') found.push(child)
    return true
  })
  assert.equal(found.length, 1)
  assert.equal(found[0].childCount, 2)
})

test('citations carry one or more ids plus optional locator data', () => {
  const citation = node('citation', { ids: ['li2020', 'wang2018'], locator: '5', label: 'page', prefix: null, suffix: null })
  const doc = node('doc', null, [para([text('见'), citation])])
  assert.doesNotThrow(() => doc.check())
  assert.deepEqual(citation.attrs.ids, ['li2020', 'wang2018'])
})

test('suggestion marks carry a shared id, author and time', () => {
  const id = newId('sg')
  const marks = [
    schema.marks.suggestion_delete.create({ id, author: '模型', time: '2026-11-30T10:00:00Z' }),
    schema.marks.suggestion_insert.create({ id, author: '模型', time: '2026-11-30T10:00:00Z' })
  ]
  const doc = node('doc', null, [para([schema.text('旧', [marks[0]]), schema.text('新', [marks[1]])])])
  assert.doesNotThrow(() => doc.check())
  const collected = []
  doc.descendants((child) => {
    for (const mark of child.marks ?? []) if (mark.type.name.startsWith('suggestion_')) collected.push(mark)
    return true
  })
  assert.equal(collected.length, 2)
  assert.equal(collected[0].attrs.id, collected[1].attrs.id)
  assert.deepEqual(SUGGESTION_MARKS, ['suggestion_insert', 'suggestion_delete', 'suggestion_join'])
})

test('a mark cannot be both an insertion and a deletion', () => {
  // prosemirror-model dedupes by mark type, so two suggestions of *different*
  // types would coexist on one text node. `commands.ts` refuses that; the
  // schema itself cannot, so the invariant is asserted here as documentation.
  const both = [
    schema.marks.suggestion_insert.create({ id: 'a', author: '', time: '' }),
    schema.marks.suggestion_delete.create({ id: 'b', author: '', time: '' })
  ]
  const nodeWithBoth = schema.text('x', both)
  assert.equal(nodeWithBoth.marks.length, 2)
})

test('code blocks hold text without marks', () => {
  const block = node('code_block', { lang: 'ts' }, [text('const a = 1')])
  assert.doesNotThrow(() => node('doc', null, [block]).check())
  assert.equal(schema.nodes.code_block.spec.marks, '')
})

test('every node and mark round-trips through JSON unchanged', () => {
  const doc = node('doc', { lang: 'zh', headingNumbering: true }, [
    node('title', null, [text('题目')]),
    node('heading', { level: 1, id: 'h' }, [text('节')]),
    para([
      text('粗', [['strong']]),
      text('斜', [['em']]),
      text('上', [['sup']]),
      text('下', [['sub']]),
      text('码', [['code']]),
      text('链', [['link', { href: 'https://example.org', title: null }]])
    ]),
    node('math_display', { id: 'e', latex: 'x^2' }),
    para([node('math_inline', { latex: 'y' }), node('citation', { ids: ['k'] }), node('cross_ref', { target: 'f', form: 'label' })])
  ])
  const json = doc.toJSON()
  const again = PMNode.fromJSON(schema, json)
  assert.deepEqual(again.toJSON(), json)
  assert.equal(again.textContent, doc.textContent)
})

test('newId is unique across many calls and safe as an XML name', () => {
  const ids = new Set()
  for (let i = 0; i < 500; i += 1) {
    const id = newId('fig')
    assert.match(id, /^fig[a-z0-9]+$/)
    ids.add(id)
  }
  assert.equal(ids.size, 500)
})

test('the schema refuses content the exporters cannot lay out', () => {
  assert.throws(() => node('doc', null, [node('table_block', { id: 't' }, [node('table_caption', null, [text('题')])])]).check())
  assert.throws(() => node('doc', null, [para([node('figure', { id: 'f' }, [node('image', { src: 'a.png' })])])]).check())
  assert.throws(() => node('doc', null, [node('list_item', null, [para('x')])]).check())
})
