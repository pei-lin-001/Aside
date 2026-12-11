import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { buildPlan, footnotes, runsText } from '../../src/main/writing/export/plan.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')

function load(name) {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(
    readFileSync(join(FIXTURES, `references-${name === 'en-paper' ? 'en' : 'zh'}.json`), 'utf8')
  )
  return { ...parseManuscript(file, references), references }
}

function planOf(name) {
  const { doc, references } = load(name)
  return buildPlan(doc, references)
}

const ofKind = (plan, kind) => plan.blocks.filter((block) => block.kind === kind)
const runsOf = (plan, kind) => ofKind(plan, kind).flatMap((block) => block.runs ?? [])

test('zh manuscript: one walk numbers headings, figures, tables and equations', () => {
  const plan = planOf('zh-proposal')
  assert.equal(plan.lang, 'zh')
  assert.equal(plan.title, '面向长文档的增量排版方法研究')
  // The proposal opens with an unnumbered 摘要: it takes no number, and the
  // numbered sections after it still start at 1.
  assert.deepEqual(
    ofKind(plan, 'heading').map((block) => block.number),
    ['', '1', '1.1', '1.2', '2', '2.1', '2.2', '3', '4', '5']
  )
  assert.deepEqual(ofKind(plan, 'heading').map((block) => block.numbered), [
    false, true, true, true, true, true, true, true, true, true
  ])
  assert.deepEqual(ofKind(plan, 'heading').map((block) => block.level), [1, 1, 2, 2, 1, 2, 2, 1, 1, 1])
  assert.deepEqual(ofKind(plan, 'equation').map((block) => block.number), ['1'])
  assert.deepEqual(
    ofKind(plan, 'figure').map((block) => ({ number: block.number, label: block.label, src: block.image?.src })),
    [{ number: '1', label: '图', src: 'assets/pipeline.png' }]
  )
  const table = ofKind(plan, 'table')[0]
  assert.equal(table.number, '1')
  assert.equal(table.label, '表')
  assert.equal(table.headerRows, 1)
  assert.equal(table.grid.length, 4)
  assert.deepEqual(
    table.rows.map((row) => row.map((cell) => [cell.colspan, cell.rowspan])),
    Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => [1, 1]))
  )
})

test('cross references resolve to the label and number of the target object', () => {
  const plan = planOf('zh-proposal')
  const refs = runsOf(plan, 'paragraph').filter((run) => run.kind === 'crossref')
  assert.deepEqual(
    refs.map((run) => ({ target: run.target, form: run.form, label: run.label, number: run.number })),
    [
      { target: 'zh-eq-order', form: 'number', label: '式', number: '1' },
      { target: 'zh-fig-pipeline', form: 'label', label: '图', number: '1' },
      { target: 'zh-tbl-formats', form: 'label', label: '表', number: '1' }
    ]
  )
})

test('footnotes keep document order, and their bodies travel with the number', () => {
  const plan = planOf('zh-proposal')
  const notes = footnotes(plan.blocks)
  assert.equal(notes.length, 1)
  assert.equal(notes[0].number, 1)
  assert.match(runsText(notes[0].blocks.flatMap((block) => block.runs ?? [])), /实验使用 3 万字的文稿/)

  const stress = footnotes(planOf('stress').blocks)
  assert.deepEqual(stress.map((note) => note.number), [1])
})

test('lists carry their kind, nesting level, start and one shared id per tree', () => {
  const plan = planOf('stress')
  const items = ofKind(plan, 'paragraph').filter((block) => block.style === 'list')
  assert.deepEqual(
    items.map((block) => [block.list.ordered, block.list.level, block.list.index, block.list.start]),
    [
      [false, 0, 1, 1],
      [false, 1, 1, 1],
      [false, 0, 2, 1],
      [true, 0, 1, 3],
      [true, 0, 2, 3]
    ]
  )
  // The outer bullets and the nested bullets are one tree (one Word list);
  // the ordered list is another, so it can restart at 3.
  assert.equal(new Set(items.filter((block) => !block.list.ordered).map((block) => block.list.listId)).size, 1)
  assert.notEqual(items[0].list.listId, items[3].list.listId)

  const proposal = ofKind(planOf('zh-proposal'), 'paragraph').filter((block) => block.style === 'list')
  assert.equal(new Set(proposal.map((block) => block.list.listId)).size, 2, 'a bullet list and an ordered list')
})

test('the bibliography is inserted after the author’s 参考文献 heading, never stored', () => {
  const plan = planOf('zh-proposal')
  const at = plan.blocks.findIndex((block) => block.kind === 'bibliography')
  assert.ok(at > 0)
  assert.equal(plan.blocks[at - 1].kind, 'heading')
  assert.equal(runsText(plan.blocks[at - 1].runs), '参考文献')
  assert.deepEqual(plan.citation.order, ['wang2018', 'smith2019', 'li2020', 'chen2022'])
  assert.deepEqual(
    plan.blocks[at].entries.map((entry) => entry.label),
    ['[1]', '[2]', '[3]', '[4]']
  )
})

test('a manuscript without a reference heading gets one appended', () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('paragraph', null, [schema.text('引用'), schema.node('citation', { ids: ['wang2018'] })]),
    schema.node('paragraph', null, [schema.text('正文。')])
  ])
  const references = load('zh-proposal').references
  const plan = buildPlan(doc, references)
  assert.deepEqual(
    plan.blocks.map((block) => block.kind),
    ['paragraph', 'paragraph', 'heading', 'bibliography']
  )
  assert.equal(runsText(plan.blocks[2].runs), '参考文献')
})

test('an English manuscript uses English labels and no heading numbers', () => {
  const plan = planOf('en-paper')
  assert.equal(plan.lang, 'en')
  assert.deepEqual(ofKind(plan, 'heading').map((block) => block.number), ['', '', '', ''])
  assert.deepEqual(ofKind(plan, 'figure').map((block) => block.label), ['Figure'])
  assert.deepEqual(ofKind(plan, 'table').map((block) => block.label), ['Table'])
  assert.deepEqual(plan.citation.order, ['smith2019', 'chen2022', 'li2020'])
  const bibliography = ofKind(plan, 'bibliography')[0]
  const at = plan.blocks.indexOf(bibliography)
  assert.equal(runsText(plan.blocks[at - 1].runs), 'References')
})

test('a cross reference to a missing object prints ?? instead of throwing', () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [
      schema.text('见图'),
      schema.node('cross_ref', { target: 'gone', form: 'label' })
    ])
  ])
  const plan = buildPlan(doc, [])
  const ref = runsOf(plan, 'paragraph').find((run) => run.kind === 'crossref')
  assert.equal(ref.number, '??')
  assert.equal(ref.label, '')
})

test('a page locator is appended per citation node, not cached into the marker', () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [
      schema.node('citation', { ids: ['wang2018'], locator: '12' }),
      schema.text('和'),
      schema.node('citation', { ids: ['wang2018'], locator: '30' }),
      schema.text('、'),
      schema.node('citation', { ids: ['wang2018'] })
    ])
  ])
  const plan = buildPlan(doc, load('zh-proposal').references)
  const markers = runsOf(plan, 'paragraph')
    .filter((run) => run.kind === 'citation')
    .map((run) => run.marker)
  assert.deepEqual(markers, ['[1]12', '[1]30', '[1]'])
  assert.deepEqual(plan.citation.markers, { wang2018: '[1]' })
})

test('every leading header row repeats on each page, and a later one does not count', () => {
  const cell = (header, text) =>
    schema.node(header ? 'table_header' : 'table_cell', null, [schema.node('paragraph', null, [schema.text(text)])])
  const row = (...cells) => schema.node('table_row', null, cells)
  const table = schema.node('table', { grid: [100, 100] }, [
    row(cell(true, 'a'), cell(true, 'b')),
    row(cell(true, 'c'), cell(true, 'd')),
    row(cell(false, '1'), cell(false, '2')),
    row(cell(true, 'late'), cell(true, 'header'))
  ])
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('table_block', { id: 't' }, [
      schema.node('table_caption', null, [schema.text('表题')]),
      table
    ])
  ])
  const block = ofKind(buildPlan(doc, []), 'table')[0]
  assert.equal(block.headerRows, 2)
})

test('merged cells, code blocks and quotes survive the plan unchanged', () => {
  const plan = planOf('stress')
  const table = ofKind(plan, 'table')[0]
  assert.deepEqual(
    table.rows.map((row) => row.map((cell) => [cell.colspan, cell.rowspan])),
    [
      [[2, 1], [1, 1], [1, 1]],
      [[1, 2], [1, 1], [1, 1], [1, 1]],
      [[1, 1], [1, 1], [1, 1]],
      [[4, 1]]
    ]
  )
  assert.equal(ofKind(plan, 'code')[0].lang, 'ts')
  assert.ok(ofKind(plan, 'paragraph').some((block) => block.style === 'quote'))
})

test('a toc block carries the headings that exist, with their derived numbers', () => {
  const plan = planOf('zh-proposal')
  const toc = plan.blocks.find((block) => block.kind === 'toc')
  assert.ok(toc, 'the fixture has a table of contents')
  assert.deepEqual(
    toc.entries.map((entry) => entry.level),
    [1, 1, 2, 2, 1, 2, 2, 1, 1, 1]
  )
  // The unnumbered 摘要 is listed by its words; every other entry carries the
  // number the heading prints, so the list and the body cannot disagree.
  assert.equal(toc.entries[0].text, '摘要')
  assert.equal(toc.entries[1].text, '1\u3000研究背景与意义')
  assert.equal(toc.entries[2].text, '1.1\u3000国内外研究现状')
  assert.equal(toc.entries.at(-1).id, 'zh-h1-references')

  // The derived bibliography heading the plan appends for a manuscript without
  // one is not in the list: the author did not write it.
  const bare = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('toc'),
    schema.node('paragraph', null, [schema.text('引用'), schema.node('citation', { ids: ['wang2018'] })])
  ])
  const entries = buildPlan(bare, load('zh-proposal').references).blocks.find((block) => block.kind === 'toc').entries
  assert.deepEqual(entries, [])
})

test('an unnumbered heading is listed by its words, not by an empty number', () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('toc'),
    schema.node('heading', { level: 1, id: 'a', numbered: false }, [schema.text('致谢')]),
    schema.node('heading', { level: 1, id: 'b' }, [schema.text('结论')])
  ])
  const toc = buildPlan(doc, []).blocks.find((block) => block.kind === 'toc')
  assert.deepEqual(
    toc.entries.map((entry) => [entry.text, entry.level]),
    [
      ['致谢', 1],
      ['1\u3000结论', 1]
    ]
  )
})

test('the plan itself never reports a conversion failure; that is the exporter’s job', () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    assert.deepEqual(planOf(name).mathFailures, [])
  }
})

test('a plan accepts suggestions unless Word asks to keep them', () => {
  const mark = (type, id) => schema.marks[type].create({ id, author: '导师', time: '2026-12-01T00:00:00Z' })
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [
      schema.text('保留'),
      schema.text('插入', [mark('suggestion_insert', 's1')]),
      schema.text('删除', [mark('suggestion_delete', 'd1')])
    ]),
    schema.node('paragraph', null, [
      schema.node('math_inline', { latex: 'x' }, null, [mark('suggestion_insert', 'm1')])
    ])
  ])
  const accepted = buildPlan(doc, [])
  assert.equal(runsText(accepted.blocks[0].runs), '保留插入')
  assert.ok(!JSON.stringify(accepted.blocks).includes('suggestion'), 'no suggestion survives acceptance')

  const kept = buildPlan(doc, [], { keepSuggestions: true })
  assert.deepEqual(
    kept.blocks[0].runs.map((run) => [run.kind === 'text' ? run.text : run.kind, run.suggestion?.kind]),
    [
      ['保留', undefined],
      ['插入', 'insert'],
      ['删除', 'delete']
    ]
  )
  assert.equal(kept.blocks[1].runs[0].suggestion?.id, 'm1')
})

test('an empty title line exports as no title at all', () => {
  const doc = schema.nodeFromJSON({
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [{ type: 'title' }, { type: 'paragraph', content: [{ type: 'text', text: '正文' }] }]
  })
  const plan = buildPlan(doc, [])
  assert.equal(
    plan.blocks.some((block) => block.kind === 'title'),
    false
  )
  assert.equal(plan.title, '')
})
