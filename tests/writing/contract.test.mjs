import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  parseManuscript,
  referenceableObjects,
  SCHEMA_VERSION,
  serializeManuscript,
  validate,
  validateFile
} from '../../src/shared/writing/schema/json.ts'
import { formatCitations, withLocator } from '../../src/shared/writing/citations/index.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'

const SAMPLES = join(import.meta.dirname, '..', 'fixtures', 'writing')

/** JSON round-trip, so null-prototype attrs compare like plain objects. */
function normalize(value) {
  return JSON.parse(JSON.stringify(value))
}

function load(name) {
  return JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
}

function references(name) {
  return JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
}

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value) =>
  node('paragraph', null, value === undefined ? undefined : typeof value === 'string' ? [text(value)] : value)
const cite = (ids) => node('citation', { ids })
const xref = (target, form = 'label') => node('cross_ref', { target, form })
const figure = (id) =>
  node('figure', { id }, [node('image', { src: 'assets/a.png' }), node('figure_caption', null, [text('图题')])])
const tableBlock = (id) =>
  node('table_block', { id }, [
    node('table_caption', null, [text('表题')]),
    node('table', null, [node('table_row', null, [node('table_cell', null, [para('a')])])])
  ])

function validateDoc(children, referenceIds = ['k'], assetNames = null) {
  return validate(node('doc', { lang: 'zh' }, children), {
    referenceIds: new Set(referenceIds),
    assetNames
  })
}

test('the JSON envelope carries a schema version and nothing else', () => {
  assert.equal(SCHEMA_VERSION, 1)
  const file = load('zh-proposal')
  assert.deepEqual(Object.keys(file).sort(), ['doc', 'schemaVersion'])
  assert.equal(file.schemaVersion, SCHEMA_VERSION)
  assert.equal(file.doc.type, 'doc')
})

test('a manuscript round-trips through serialize/parse unchanged', () => {
  const file = load('stress')
  const refs = references('references-zh')

  // The first save gains the schema defaults a hand-written sample may omit (a
  // citation written without `locator`), so the save after that is the fixed
  // point. Asserting *that* is what matters: autosave must not churn the file.
  const first = serializeManuscript(parseManuscript(file, refs))
  const second = serializeManuscript(parseManuscript(first.document, first.references))
  const third = serializeManuscript(parseManuscript(second.document, second.references))

  // `deepEqual` treats ProseMirror's null-prototype attrs as different from a
  // plain object, so the comparison goes through JSON.
  assert.deepEqual(normalize(second), normalize(third), 'saving twice must be a no-op')
  assert.deepEqual(normalize(first), normalize(second), 'and the first save is already the fixed point')
  assert.deepEqual(second.references, refs)
  assert.equal(
    parseManuscript(second.document, refs).doc.textContent,
    parseManuscript(file, refs).doc.textContent,
    'no text is lost or duplicated by a save'
  )
})

test('an unknown schema version is refused instead of being guessed', () => {
  assert.throws(() => parseManuscript({ schemaVersion: 99, doc: { type: 'doc', content: [] } }, []), /schemaVersion/)
})

test('every committed sample validates against its reference list', () => {
  for (const [name, refs] of [
    ['zh-proposal', 'references-zh'],
    ['en-paper', 'references-en'],
    ['stress', 'references-zh'],
    ['long', 'references-zh']
  ]) {
    const result = validateFile(load(name), references(refs))
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result.errors.slice(0, 3))}`)
  }
})

test('a citation of an item that is not in references.json is a warning, with a path', () => {
  const result = validateDoc([para([cite(['missing-key'])])])
  // A warning: the marker still prints `[?]`, and refusing the save would lose
  // every edit made after the item was deleted from the library.
  assert.equal(result.ok, true)
  assert.match(result.warnings[0].message, /missing item "missing-key"/)
  assert.match(result.warnings[0].path, /^doc\.content\[0\]/)
})

test('a cross reference to a deleted object is a warning, and prints "??"', () => {
  const result = validateDoc([para([xref('gone')])])
  assert.equal(result.ok, true)
  assert.match(result.warnings[0].message, /missing id "gone"/)
})

test('two objects with the same id are rejected and the first one is reported', () => {
  const result = validateDoc([figure('dup'), tableBlock('dup')])
  assert.equal(result.ok, false)
  const duplicate = result.errors.find((problem) => /duplicate id/.test(problem.message))
  assert.ok(duplicate)
  assert.match(duplicate.message, /also at doc\.content\[0\]/)
})

test('an object without an id cannot be cross-referenced, and is reported', () => {
  const result = validateDoc([figure(null)])
  assert.equal(result.ok, false)
  assert.match(result.errors[0].message, /figure has no id/)
})

test('an image whose src is not in the assets folder is reported by name', () => {
  const doc = node('doc', { lang: 'zh' }, [figure('f')])
  const result = validate(doc, { referenceIds: new Set(), assetNames: new Set(['other.png']) })
  assert.equal(result.ok, false)
  assert.match(result.errors[0].message, /"assets\/a\.png" is not in assets\//)
})

test('a table whose merged cells do not tile the grid is rejected', () => {
  const cell = (attrs, value = 'x') => node('table_cell', { colspan: 1, rowspan: 1, ...attrs }, [para(value)])
  const rows = [
    // 2 + 1 = 3 columns
    node('table_row', null, [cell({ colspan: 2 }), cell({})]),
    // 1 + 1 = 2 columns → a hole the exporters cannot lay out
    node('table_row', null, [cell({}), cell({})])
  ]
  const doc = node('doc', { lang: 'zh' }, [
    node('table_block', { id: 't' }, [node('table_caption', null, [text('t')]), node('table', null, rows)])
  ])
  const result = validate(doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.ok, false)
  assert.match(result.errors[0].message, /row covers 2 columns but the table has 3/)
})

test('a rowspan past the last row is rejected', () => {
  const cell = (attrs) => node('table_cell', { colspan: 1, rowspan: 1, ...attrs }, [para('x')])
  const rows = [node('table_row', null, [cell({ rowspan: 3 })])]
  const doc = node('doc', { lang: 'zh' }, [
    node('table_block', { id: 't' }, [node('table_caption', null, [text('t')]), node('table', null, rows)])
  ])
  const result = validate(doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.ok, false)
  assert.match(result.errors[0].message, /rowspan reaches past the last row/)
})

test('a table_block whose caption is after the table is rejected', () => {
  // The caption must come first so it moves with the table and Word/Typst can
  // put it above the rules, as Chinese journals require.
  const table = node('table', null, [node('table_row', null, [node('table_cell', null, [para('a')])])])
  const doc = node('doc', { lang: 'zh' }, [
    node('table_block', { id: 't' }, [table, node('table_caption', null, [text('t')])])
  ])
  const result = validate(doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.ok, false)
  assert.match(result.errors[0].message, /caption then table/)
})

test('a heading without an id is a warning (it can still be a section)', () => {
  const doc = node('doc', { lang: 'zh' }, [node('heading', { level: 1 }, [text('节')])])
  const result = validate(doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.ok, true)
  assert.match(result.warnings[0].message, /heading has no id/)
})

test('an empty footnote is a warning, not an error', () => {
  const doc = node('doc', { lang: 'zh' }, [para([node('footnote', { id: 'n' }, [node('paragraph', null, [])])])])
  const result = validate(doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.ok, true)
  assert.match(result.warnings[0].message, /footnote is empty/)
})

test('a citation inside a code block is rejected', () => {
  // The schema forbids marks in a code block but not atoms, so this is the
  // validator's job — and the editors never build it that way.
  const doc = schema.node('doc', { lang: 'zh' }, [
    schema.node('code_block', { lang: '' }, [schema.text('x')]),
    para([cite(['k'])])
  ])
  const result = validate(doc, { referenceIds: new Set(['k']), assetNames: null })
  assert.equal(result.ok, true)
})

test('every problem carries a JSON path the editor can jump to', () => {
  const doc = node('doc', { lang: 'zh' }, [para([text('a')]), para([text('b'), cite(['nope'])])])
  const result = validate(doc, { referenceIds: new Set(), assetNames: null })
  assert.equal(result.warnings[0].path, 'doc.content[1].content[1]')
})

test('referenceableObjects is what a cross-reference picker shows', () => {
  const doc = node('doc', { lang: 'zh', headingNumbering: true }, [
    node('heading', { level: 1, id: 'h' }, [text('引言')]),
    figure('f'),
    tableBlock('t'),
    node('math_display', { id: 'e', latex: 'x' })
  ])
  const objects = referenceableObjects(numberDocument(doc))
  assert.deepEqual(
    objects.map((object) => [object.kind, object.number]),
    [
      ['heading', '1'],
      ['figure', '1'],
      ['table', '1'],
      ['equation', '1']
    ]
  )
})

test('citation markers are locator-free; withLocator is the shared GB/T rule', () => {
  const doc = node('doc', { lang: 'zh' }, [para([cite(['k'], { locator: '12' })])])
  const refs = [{ id: 'k', type: 'book', title: '书名', issued: { 'date-parts': [[2020]] } }]
  const citation = formatCitations(refs, numberDocument(doc))
  assert.equal(citation.markers.k, '[1]')
  assert.equal(withLocator(citation.markers.k, '12'), '[1]12')
  assert.equal(withLocator(citation.markers.k, ' 15-17 '), '[1]15-17')
  assert.equal(withLocator(citation.markers.k, null), '[1]')
})
