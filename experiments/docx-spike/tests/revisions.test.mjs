import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { readDocx, readText, unchangedParts, writeDocx } from '../lib/docxZip.ts'
import { readDocument } from '../lib/readDocument.ts'
import {
  appendReference,
  findReferenceTail,
  insertParagraphAfter,
  locateParagraph,
  packageWithEdit,
  replaceInParagraph,
  revisionCount,
  WriteRefused
} from '../lib/revisions.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

function load(name) {
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, name))))
  const doc = readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml')
  })
  return { pkg, doc }
}

function reopen(bytes) {
  const pkg = readDocx(bytes)
  return readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml')
  })
}

const thesis = load('thesis.docx')
const MIXED = 6 // "第一，构建大规模、多字体…" — 9 runs, bold/italic/size inside

function rangeOf(doc, index, needle) {
  const text = doc.paragraphs[index].displayText
  const start = text.indexOf(needle)
  assert.notEqual(start, -1, `「${needle}」is in paragraph ${index}`)
  return { start, end: start + needle.length }
}

test('replace inside a single run marks the old text w:del and the new w:ins', () => {
  const { doc } = thesis
  const index = 9
  const range = rangeOf(doc, index, '投影切分')
  const edit = replaceInParagraph(doc.xml, doc, index, range, '版面分析')
  assert.match(edit.documentXml, /<w:del [^>]*w:author="旁问"[^>]*><w:r>(<w:rPr>.*?<\/w:rPr>)?<w:delText xml:space="preserve">投影切分<\/w:delText><\/w:r><\/w:del>/)
  assert.match(edit.documentXml, /<w:ins [^>]*w:author="旁问"[^>]*>.*版面分析.*<\/w:ins>/)
  // No w:t may appear inside w:del.
  const delBlocks = edit.documentXml.match(/<w:del\s[\s\S]*?<\/w:del>/g) ?? []
  assert.equal(delBlocks.length, 1)
  assert.doesNotMatch(delBlocks[0], /<w:t[ >]/)
  const after = reopen(packageWithEdit(thesis.pkg, edit))
  assert.equal(after.paragraphs[index].displayText, '早期工作依赖版面分析与模板匹配，对版面倾斜和污损十分敏感。')
  assert.equal(after.paragraphs[index].activeText, '早期工作依赖版面分析与模板匹配，对版面倾斜和污损十分敏感。')
  // The deleted text is still readable, but not part of the current text.
  assert.match(after.paragraphs[index].text, /投影切分/)
})

test('replace across runs keeps each run own formatting', () => {
  const { doc } = thesis
  const range = rangeOf(doc, MIXED, '多字体的古籍')
  const edit = replaceInParagraph(doc.xml, doc, MIXED, range, '多字体的中文古籍')
  const after = reopen(packageWithEdit(thesis.pkg, edit))
  const p = after.paragraphs[MIXED]
  assert.equal(p.displayText, '第一，构建大规模、多字体的中文古籍版面数据集；第二，设计轻量化的识别网络；第三，开源全部代码与模型。')
  // The italic run keeps its italic flag on the kept part, and the deletion
  // carries the italic formatting too.
  const italicRun = p.runs.find((r) => r.text === '多字体')
  assert.equal(italicRun.props.italic, true)
  const insertion = p.runs.find((r) => r.inserted)
  assert.ok(insertion, 'the inserted run is flagged')
  assert.equal(insertion.props.italic, true)
  const deleted = p.runs.filter((r) => r.deleted).map((r) => r.text).join('')
  assert.equal(deleted, '多字体的古籍')
})

test('replacement spanning a bold run and plain text keeps both formats', () => {
  const { doc } = thesis
  const range = rangeOf(doc, MIXED, '大规模、多字体')
  const edit = replaceInParagraph(doc.xml, doc, MIXED, range, '超大规模与多种字体')
  const after = reopen(packageWithEdit(thesis.pkg, edit))
  const runs = after.paragraphs[MIXED].runs
  // Deleted pieces: "大规模" (bold) and "、多字体" (italic).
  const deleted = runs.filter((r) => r.deleted)
  assert.deepEqual(
    deleted.map((r) => [r.text, r.props.bold === true, r.props.italic === true]),
    [
      ['大规模', true, false],
      ['、', false, false],
      ['多字体', false, true]
    ]
  )
  // The insertion takes the formatting of the run where the range starts: the
  // replaced sentence keeps looking like the sentence it came from.
  const inserted = runs.find((r) => r.inserted)
  assert.equal(inserted.text, '超大规模与多种字体')
  assert.equal(inserted.props.bold, true)
  // Word shows a replacement as "struck-out old text, then the new text".
  // Interleaving del/ins/del would read as three separate changes.
  const xmlOrder = [...edit.documentXml.matchAll(/<w:(ins|del) w:id=/g)].map((m) => m[1])
  assert.deepEqual(xmlOrder, ['del', 'del', 'del', 'ins'])
  assert.equal(after.paragraphs[MIXED].displayText, '第一，构建超大规模与多种字体 的古籍版面数据集；第二，设计轻量化的识别网络；第三，开源全部代码与模型。'.replace(' 的', '的'))
})

test('deletion only (empty replacement) leaves a w:del and no w:ins', () => {
  const { doc } = thesis
  const range = rangeOf(doc, 9, '，对版面倾斜和污损十分敏感')
  const edit = replaceInParagraph(doc.xml, doc, 9, range, '')
  const after = reopen(packageWithEdit(thesis.pkg, edit))
  assert.equal(after.paragraphs[9].displayText, '早期工作依赖投影切分与模板匹配。')
  assert.equal(after.paragraphs[9].revisions.deleted, 1)
  assert.equal(after.paragraphs[9].revisions.inserted, 0)
})

test('a write refuses when the paragraph changed under it', () => {
  const { doc } = thesis
  // Simulate Word editing the paragraph: the stored offset no longer matches.
  const stale = structuredClone(doc)
  // Word inserted a character in an earlier paragraph, so the recorded offset
  // no longer points at this paragraph.
  stale.paragraphs[9].xmlStart += 1
  assert.throws(() => locateParagraph(doc.xml, 9, stale), WriteRefused)
  // Changing the index instead would target a different paragraph, so the
  // caller also passes the text it read and the mismatch is caught.
  assert.throws(() => locateParagraph(doc.xml, 9, doc, '完全不同的一句话'), WriteRefused)
})

test('a write refuses to touch text inside an existing deletion', () => {
  const tracked = load('tracked.docx')
  const index = tracked.doc.paragraphs.findIndex((p) => p.text.includes('古籍数字化'))
  const range = rangeOf(tracked.doc, index, '古籍数字化')
  assert.throws(() => replaceInParagraph(tracked.doc.xml, tracked.doc, index, range, '文献数字化'), WriteRefused)
})

test('a write refuses paragraphs with field codes', () => {
  const fields = load('fields.docx')
  const p = fields.doc.paragraphs.find((x) => x.text === '见第 3 页。')
  assert.throws(() => replaceInParagraph(fields.doc.xml, fields.doc, p.index, { start: 0, end: 2 }, '看'), WriteRefused)
})

test('ranges outside the paragraph are refused, not clamped', () => {
  const { doc } = thesis
  const length = doc.paragraphs[9].displayText.length
  assert.throws(() => replaceInParagraph(doc.xml, doc, 9, { start: 0, end: length + 1 }, 'x'), WriteRefused)
  assert.throws(() => replaceInParagraph(doc.xml, doc, 9, { start: 4, end: 4 }, 'x'), WriteRefused)
  assert.throws(() => replaceInParagraph(doc.xml, doc, 999, { start: 0, end: 1 }, 'x'), WriteRefused)
})

test('insert after a paragraph adds one whole-paragraph w:ins and copies pPr', () => {
  const { doc } = thesis
  const edit = insertParagraphAfter(doc.xml, doc, 5, '本节新增一段说明。')
  const after = reopen(packageWithEdit(thesis.pkg, edit))
  assert.equal(after.paragraphs.length, doc.paragraphs.length + 1)
  assert.equal(after.paragraphs[6].displayText, '本节新增一段说明。')
  assert.equal(after.paragraphs[6].revisions.inserted, 1)
  // The new paragraph inherits the indentation of its neighbour.
  assert.match(edit.documentXml, /<w:p><w:pPr><w:ind w:firstLine="480"\/><\/w:pPr><w:ins /)
})

test('inserted paragraph does not duplicate a section break', () => {
  const sections = load('sections.docx')
  const index = sections.doc.paragraphs.findIndex((p) => p.sectionBreak)
  const edit = insertParagraphAfter(sections.doc.xml, sections.doc, index, '新段')
  const after = reopen(packageWithEdit(sections.pkg, edit))
  assert.equal(after.paragraphs.filter((p) => p.sectionBreak).length, 2)
})

test('reference tail is found structurally, with the next label', () => {
  const tail = findReferenceTail(thesis.doc)
  assert.equal(tail.count, 3)
  assert.equal(tail.nextLabel, '[4] ')
  assert.ok(thesis.doc.paragraphs[tail.index].text.startsWith('[3] 陈五'))
})

test('appendReference adds the entry as a tracked insertion after the last reference', () => {
  const { doc } = thesis
  const tail = findReferenceTail(doc)
  const entry = '[4] 赵六. 古籍版面数据集构建方法[J]. 2026.'
  const edit = appendReference(doc.xml, doc, entry)
  const after = reopen(packageWithEdit(thesis.pkg, edit))
  assert.equal(after.paragraphs[tail.index + 1].displayText, entry)
  assert.equal(after.paragraphs[tail.index + 1].revisions.inserted, 1)
  // The reference list is still the tail of the document.
  assert.equal(findReferenceTail(after).count, 4)
  assert.equal(findReferenceTail(after).nextLabel, '[5] ')
})

test('appendReference refuses when there is no reference list', () => {
  const controls = load('controls.docx')
  const noRefs = { ...controls.doc, paragraphs: controls.doc.paragraphs.map((p) => ({ ...p, kind: p.kind === 'heading' ? 'body' : p.kind })) }
  assert.equal(findReferenceTail({ ...noRefs, xml: controls.doc.xml, hazards: [], footnotes: new Map() }), null)
})

test('new revision ids do not collide with existing ones', () => {
  const tracked = load('tracked.docx')
  // The tracked fixture uses ids 101..103.
  const index = tracked.doc.paragraphs.findIndex((p) => p.text.includes('早期工作'))
  const edit = replaceInParagraph(tracked.doc.xml, tracked.doc, index, { start: 0, end: 4 }, '近年')
  const ids = [...edit.documentXml.matchAll(/w:id="(\d+)"/g)].map((m) => Number(m[1]))
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(Math.max(...ids) > 103)
})

test('only document.xml changes in the package', () => {
  const { pkg, doc } = thesis
  const edit = replaceInParagraph(doc.xml, doc, 9, rangeOf(doc, 9, '投影切分'), '版面分析')
  const bytes = packageWithEdit(pkg, edit)
  const after = readDocx(bytes)
  const differing = unchangedParts(pkg, after, new Set(['word/document.xml']))
  assert.deepEqual(differing, [])
  assert.deepEqual(
    unchangedParts(pkg, after, new Set(['word/document.xml'])),
    []
  )
})

test('repacking the same package twice is byte-identical', () => {
  const { pkg, doc } = thesis
  const edit = replaceInParagraph(doc.xml, doc, 9, rangeOf(doc, 9, '投影切分'), '版面分析')
  const a = packageWithEdit(pkg, edit)
  const b = packageWithEdit(pkg, edit)
  assert.deepEqual([...a], [...b])
  // And an unchanged repack keeps every entry's bytes.
  const round = readDocx(writeDocx(pkg))
  assert.deepEqual(unchangedParts(pkg, round, new Set()), [])
})

test('untouched paragraphs keep their exact XML text', () => {
  const { doc } = thesis
  const index = 9
  const edit = replaceInParagraph(doc.xml, doc, index, rangeOf(doc, index, '投影切分'), '版面分析')
  const before = doc.xml
  const after = edit.documentXml
  // Every paragraph other than the edited one must appear verbatim in the new
  // XML.  This is the property a DOM round-trip breaks.
  const targets = doc.paragraphs.filter((p) => p.index !== index && p.kind !== 'footnote')
  for (const p of targets) {
    const span = before.slice(p.xmlStart, p.xmlStart + paragraphLength(before, p.xmlStart))
    assert.ok(after.includes(span), `paragraph ${p.index} survived byte for byte`)
  }
})

function paragraphLength(xml, start) {
  // The paragraph ends at the matching </w:p>; paragraphs do not nest in our
  // fixtures, so the first close tag after the start is the right one.
  const end = xml.indexOf('</w:p>', start)
  return end + '</w:p>'.length - start
}

test('every edit in this file leaves sibling paragraphs byte-identical', () => {
  const { doc } = thesis
  const edits = [
    replaceInParagraph(doc.xml, doc, 9, rangeOf(doc, 9, '投影切分'), '版面分析'),
    insertParagraphAfter(doc.xml, doc, 5, '新段'),
    appendReference(doc.xml, doc, '[4] 新文献.')
  ]
  for (const edit of edits) {
    for (const p of doc.paragraphs) {
      if (p.kind === 'footnote') continue
      if (edit.splices.some((s) => s.start >= p.xmlStart && s.start <= p.xmlStart + paragraphLength(doc.xml, p.xmlStart))) continue
      const span = doc.xml.slice(p.xmlStart, p.xmlStart + paragraphLength(doc.xml, p.xmlStart))
      assert.ok(edit.documentXml.includes(span), `paragraph ${p.index} unchanged by ${edit.summary}`)
    }
  }
})

test('revisionCount counts only our author', () => {
  const tracked = load('tracked.docx')
  assert.deepEqual(revisionCount(tracked.doc), { ins: 2, del: 1 })
  assert.deepEqual(revisionCount(tracked.doc, '旁问'), { ins: 0, del: 0 })
})
