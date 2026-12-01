/**
 * Undecided edits travel to Word as tracked changes and come back as the same
 * suggestions. The fixture is a real manuscript (zh-proposal) with six
 * suggestions added programmatically: three insertions, two deletions and one
 * replacement whose deletion and insertion share an id.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { importDocx } from '../../src/main/writing/import/docx/index.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')
const ASSETS = join(FIXTURES, 'assets')
const ADVISOR = '导师'
const MODEL = '模型'
const REVIEWER = '审阅者'
const T1 = '2026-12-01T09:00:00Z'
const T2 = '2026-12-01T09:30:00Z'
const T3 = '2026-12-02T10:00:00Z'

function loadZh() {
  const file = JSON.parse(readFileSync(join(FIXTURES, 'zh-proposal.json'), 'utf8'))
  const references = JSON.parse(readFileSync(join(FIXTURES, 'references-zh.json'), 'utf8'))
  return { ...parseManuscript(file, references), references }
}

const mark = (type, id, author, time) => ({
  type,
  attrs: { id, author, time }
})

const insert = (text, id, author, time) => ({ type: 'text', text, marks: [mark('suggestion_insert', id, author, time)] })
const remove = (text, id, author, time) => ({ type: 'text', text, marks: [mark('suggestion_delete', id, author, time)] })
const plain = (text) => ({ type: 'text', text })

const paragraphsOf = (json) => json.content.filter((node) => node.type === 'paragraph')

/** The manuscript with the six suggestions this test is about. */
function withSuggestions(manuscript) {
  const json = manuscript.doc.toJSON()
  const paragraphs = paragraphsOf(json)

  // p0 — an insertion at the very start and a deletion inside the second run.
  const p0 = paragraphs[0].content
  p0.unshift(insert('【插入一】', 's1', ADVISOR, T1))
  const second = p0[2]
  assert.equal(second.type, 'text')
  p0.splice(2, 1, remove(second.text.slice(0, 6), 'd1', ADVISOR, T1), plain(second.text.slice(6)))

  // p1, p2 — two more insertions, by different authors.
  paragraphs[1].content.unshift(insert('【插入二】', 's2', MODEL, T2))
  paragraphs[2].content.unshift(insert('【插入三】', 's3', REVIEWER, T3))

  // p3 — a deletion in the middle of the first run.
  const p3 = paragraphs[3].content
  const text3 = p3[0].text
  p3.splice(0, 1, plain(text3.slice(0, 4)), remove(text3.slice(4, 8), 'd2', REVIEWER, T3), plain(text3.slice(8)))

  // p5 — a replacement: the deletion and the insertion share one id.
  const p5 = paragraphs[5].content
  const text5 = p5[0].text
  const at = text5.indexOf('定义')
  assert.ok(at > 0)
  p5.splice(
    0,
    1,
    plain(text5.slice(0, at)),
    remove('定义', 'r1', MODEL, T2),
    insert('计算', 'r1', MODEL, T2),
    plain(text5.slice(at + 2))
  )

  return json
}

/** The same manuscript with every suggestion accepted, for a direct export. */
function acceptedJson(json) {
  const walk = (node) => {
    if (node.type === 'text' && (node.marks ?? []).some((item) => item.type === 'suggestion_delete')) return null
    const copy = { ...node }
    if (copy.marks) {
      copy.marks = copy.marks.filter((item) => !item.type.startsWith('suggestion_'))
      if (!copy.marks.length) delete copy.marks
    }
    if (copy.content) copy.content = copy.content.map(walk).filter(Boolean)
    return copy
  }
  return walk(json)
}

/** Every text run carrying a suggestion, in document order. */
function suggestionRuns(json) {
  const out = []
  const walk = (node) => {
    if (node.type === 'text' && Array.isArray(node.marks)) {
      for (const item of node.marks) {
        if (item.type !== 'suggestion_insert' && item.type !== 'suggestion_delete') continue
        out.push({
          text: node.text,
          kind: item.type === 'suggestion_insert' ? 'insert' : 'delete',
          id: item.attrs.id,
          author: item.attrs.author,
          time: item.attrs.time
        })
      }
    }
    for (const child of node.content ?? []) walk(child)
  }
  walk(json)
  return out
}

/** Text of one inline container, optionally skipping deleted suggestions. */
function textOf(node, skipDeleted) {
  let out = ''
  const walk = (child) => {
    const deleted = (child.marks ?? []).some((item) => item.type === 'suggestion_delete')
    if (child.type === 'text' && !(skipDeleted && deleted)) out += child.text
    for (const grand of child.content ?? []) walk(grand)
  }
  walk(node)
  return out
}

const firstParagraphTexts = (json, count, skipDeleted = false) =>
  paragraphsOf(json)
    .slice(0, count)
    .map((node) => textOf(node, skipDeleted))

const documentXml = (data) => strFromU8(unzipSync(data)['word/document.xml'])

const tags = (xml, name) => [...xml.matchAll(new RegExp(`<w:${name}\\b[^>]*>`, 'g'))].map((match) => match[0])
const attr = (tag, name) => new RegExp(`w:${name}="([^"]*)"`).exec(tag)?.[1]

async function roundtrip() {
  const { doc, references } = loadZh()
  const json = withSuggestions({ doc })
  const source = schema.nodeFromJSON(json)
  const built = await buildDocx({ doc: source, references, assetsDir: ASSETS, baseName: 'suggestions' })
  return { json, references, built }
}

test('the Word file carries the suggestions as tracked changes', async () => {
  const { built } = await roundtrip()
  const xml = documentXml(built.data)
  const insertions = tags(xml, 'ins')
  const deletions = tags(xml, 'del')
  assert.equal(insertions.length, 4, 'three insertions plus the replacement')
  assert.equal(deletions.length, 3, 'two deletions plus the replacement')
  assert.deepEqual(insertions.map((tag) => attr(tag, 'author')), [ADVISOR, MODEL, REVIEWER, MODEL])
  assert.deepEqual(deletions.map((tag) => attr(tag, 'author')), [ADVISOR, REVIEWER, MODEL])
  assert.deepEqual(insertions.map((tag) => attr(tag, 'date')), [T1, T2, T3, T2])
  assert.deepEqual(deletions.map((tag) => attr(tag, 'date')), [T1, T3, T2])

  assert.equal(tags(xml, 'delText').length, 3)
  assert.match(xml, /<w:delText[^>]*>定义<\/w:delText>/)
  // A replacement keeps one id for both halves, with the deletion first.
  assert.match(xml, /<w:del [^>]*w:id="(\d+)"[^>]*>[\s\S]*?<\/w:del><w:ins [^>]*w:id="\1"[^>]*>/)
  assert.ok(!built.warnings.some((warning) => /公式或引用/.test(warning)), built.warnings.join('; '))
})

test('importing the file gives the same suggestions back', async () => {
  const { json, built } = await roundtrip()
  const imported = await importDocx(built.data)
  const importedRuns = suggestionRuns(imported.manuscript.doc.toJSON())
  const stripId = ({ id, ...rest }) => rest
  assert.deepEqual(importedRuns.map(stripId), suggestionRuns(json).map(stripId))
  assert.equal(new Set(importedRuns.map((run) => run.id)).size, 6, 'one id per suggestion, shared halves')

  const replacement = importedRuns.findIndex((run) => run.text === '定义')
  assert.equal(importedRuns[replacement].kind, 'delete')
  assert.equal(importedRuns[replacement + 1].kind, 'insert')
  assert.equal(importedRuns[replacement].id, importedRuns[replacement + 1].id)

  assert.ok(
    imported.warnings.some((warning) => warning === '保留了 6 处修订作为修改建议'),
    imported.warnings.join('; ')
  )
})

test('accepting everything gives the text of a document without suggestions', async () => {
  const { json, references, built } = await roundtrip()
  // Cross references and math are not text nodes in the source JSON but become
  // text on import, so the comparison stays on the four prose paragraphs.
  const acceptedSource = firstParagraphTexts(json, 4, true)

  const suggestions = await importDocx(built.data)
  assert.deepEqual(firstParagraphTexts(suggestions.manuscript.doc.toJSON(), 4), firstParagraphTexts(json, 4))

  const accepted = await importDocx(built.data, { revisions: 'accept' })
  assert.deepEqual(firstParagraphTexts(accepted.manuscript.doc.toJSON(), 4), acceptedSource)

  // ... and so does exporting the manuscript with the suggestions already
  // accepted, read back through the same importer.
  const direct = await buildDocx({
    doc: schema.nodeFromJSON(acceptedJson(json)),
    references,
    assetsDir: ASSETS,
    baseName: 'accepted'
  })
  const directImported = await importDocx(direct.data)
  assert.deepEqual(firstParagraphTexts(directImported.manuscript.doc.toJSON(), 4), acceptedSource)
  assert.ok(!JSON.stringify(accepted.manuscript.doc.toJSON()).includes('"suggestion_'))
  assert.ok(
    accepted.warnings.some((warning) => warning === '7 条修订已按接受处理'),
    accepted.warnings.join('; ')
  )
})

test('an empty author becomes 旁问 and an empty time becomes the export time', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [schema.text('新增', [schema.marks.suggestion_insert.create({ id: 'x', author: '', time: '' })])])
  ])
  const built = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'defaults' })
  const tag = tags(documentXml(built.data), 'ins')[0]
  assert.equal(attr(tag, 'author'), '旁问')
  const date = Date.parse(attr(tag, 'date'))
  assert.ok(Number.isFinite(date) && Math.abs(Date.now() - date) < 60_000, attr(tag, 'date'))
})

test('suggestions on formulas and citations travel as revisions too', async () => {
  const doc = schema.node('doc', { lang: 'en', headingNumbering: false }, [
    schema.node('paragraph', null, [
      schema.node('math_inline', { latex: 'x^2' }, null, [
        schema.marks.suggestion_insert.create({ id: 'm1', author: MODEL, time: T2 })
      ]),
      schema.node('citation', { ids: ['a'], locator: null }, null, [
        schema.marks.suggestion_delete.create({ id: 'c1', author: REVIEWER, time: T3 })
      ])
    ])
  ])
  const references = [{ id: 'a', type: 'article-journal', title: 'A' }]
  const built = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: 'math' })
  assert.ok(!built.warnings.some((warning) => /公式或引用/.test(warning)), built.warnings.join('; '))
  const xml = documentXml(built.data)
  assert.match(xml, /<w:ins [^>]*w:id="1"[^>]*>\s*<m:oMath\b/)
  assert.match(xml, /<w:del [^>]*w:id="2"[^>]*>[\s\S]*?<w:delText[^>]*>\[1\]<\/w:delText>/)

  const imported = await importDocx(built.data)
  const importedJson = imported.manuscript.doc.toJSON()
  const collect = (node, type, out = []) => {
    if (node.type === type) out.push(node)
    for (const child of node.content ?? []) collect(child, type, out)
    return out
  }
  const math = collect(importedJson, 'math_inline')[0]
  assert.deepEqual(math.marks?.map((item) => [item.type, item.attrs.id]), [['suggestion_insert', 'docx-1']])
  const citation = collect(importedJson, 'citation')[0]
  assert.deepEqual(citation.marks?.map((item) => [item.type, item.attrs.id]), [['suggestion_delete', 'docx-2']])
})

test('a revision on the paragraph mark is accepted, with a warning', async () => {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const revision = (tag) => `<w:pPr><w:rPr><w:${tag} w:id="9" w:author="导师" w:date="2026-12-01T00:00:00Z"/></w:rPr></w:pPr>`
  const body = [
    `<w:p>${revision('ins')}<w:r><w:t>整段插入</w:t></w:r></w:p>`,
    `<w:p>${revision('del')}<w:r><w:t>与前段合并</w:t></w:r></w:p>`
  ].join('')
  const docx = zipSync({
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`
    )
  })
  const result = await importDocx(docx)
  const json = result.manuscript.doc.toJSON()
  const text = firstParagraphTexts(json, 2)
  assert.match(text[0], /整段插入/)
  assert.match(text[1], /与前段合并/)
  assert.ok(!JSON.stringify(json).includes('suggestion'), 'no paragraph-level suggestion')
  assert.ok(result.warnings.includes('2 处段落标记修订已按接受处理'), result.warnings.join('; '))

  const accepted = await importDocx(docx, { revisions: 'accept' })
  assert.ok(!accepted.warnings.some((warning) => /段落标记/.test(warning)), accepted.warnings.join('; '))
})

test('a suggestion Word cannot track is exported accepted, with a warning', async () => {
  const cell = schema.node('table_header', null, [schema.node('paragraph', null, [schema.text('列')])])
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('table_block', { id: 't1' }, [
      schema.node('table_caption', null, [schema.text('表题')]),
      schema.node('table', { grid: [100] }, [schema.node('table_row', null, [cell])])
    ]),
    schema.node('paragraph', null, [
      schema.text('见表'),
      schema.node('cross_ref', { target: 't1', form: 'label' }, null, [
        schema.marks.suggestion_insert.create({ id: 'x1', author: MODEL, time: T2 })
      ])
    ])
  ])
  const built = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'crossref' })
  assert.equal(built.suggestionFallbacks, 1)
  assert.ok(
    built.warnings.some((warning) => warning === '1 处公式或引用上的建议已按接受导出'),
    built.warnings.join('; ')
  )
  assert.match(documentXml(built.data), /<w:fldSimple w:instr="REF /)
})
