import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { readDocx, readText, applySplices, assertOnlyRangesChanged, unchangedParts } from '../lib/docxZip.ts'
import { readDocument } from '../lib/readDocument.ts'
import { canEdit, documentVerdict, hazardSummary } from '../lib/policy.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

function load(name) {
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, name))))
  return readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml'),
    commentsXml: readText(pkg, 'word/comments.xml'),
    settingsXml: readText(pkg, 'word/settings.xml')
  })
}

test('applySplices inserts, replaces and deletes in one pass', () => {
  const source = '0123456789'
  const out = applySplices(source, [
    { start: 2, end: 4, text: 'ab' },
    { start: 6, end: 6, text: 'X' },
    { start: 8, end: 9, text: '' }
  ])
  assert.equal(out, '01ab45X679')
})

test('applySplices refuses overlapping edits', () => {
  assert.throws(() => applySplices('abcdef', [{ start: 1, end: 4, text: '' }, { start: 3, end: 5, text: '' }]), /overlapping/)
})

test('assertOnlyRangesChanged catches a change outside the edit', () => {
  const before = 'aaa-bbb-ccc'
  const after = 'aaa-BBB-ccc'
  // Editing at 4-7 keeps the text, so a change at 8 is outside the declared range.
  assert.throws(() => assertOnlyRangesChanged('aaa-bbb-ccc', 'aaa-bbb-ccc!', [{ start: 4, end: 7, text: 'bbb' }]))
  assert.doesNotThrow(() => assertOnlyRangesChanged(before, after, [{ start: 4, end: 7, text: 'BBB' }]))
})

test('assertOnlyRangesChanged accepts a real splice and accounts for length', () => {
  const before = 'aaa-bbb-ccc'
  const after = 'aaa-XXXX-ccc'
  assert.doesNotThrow(() => assertOnlyRangesChanged(before, after, [{ start: 4, end: 7, text: 'XXXX' }]))
  const longer = 'aaa-xxxxx-ccc'
  assert.doesNotThrow(() => assertOnlyRangesChanged(before, longer, [{ start: 4, end: 7, text: 'xxxxx' }]))
})

test('unchangedParts lists every entry that moved', () => {
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, 'thesis.docx'))))
  const after = { ...pkg, entries: new Map(pkg.entries) }
  after.entries.set('word/document.xml', new TextEncoder().encode('<x/>'))
  assert.deepEqual(unchangedParts(pkg, after, new Set(['word/document.xml'])), [])
  assert.deepEqual(unchangedParts(pkg, after, new Set()), ['word/document.xml'])
})

test('the plain thesis is writable throughout', () => {
  const doc = load('thesis.docx')
  const verdict = documentVerdict(doc)
  assert.equal(verdict.writable, true)
  // Pictures cannot take a text revision in place.
  const imageParagraph = doc.paragraphs.find((p) => p.hasImage)
  assert.equal(canEdit(doc, imageParagraph.index).ok, false)
  // The reference paragraphs are ordinary text and can be edited.
  const ref = doc.paragraphs.find((p) => p.text.startsWith('[1] 张三'))
  assert.equal(canEdit(doc, ref.index).ok, true)
  // Footnote paragraphs are read-only for now.
  const note = doc.paragraphs.find((p) => p.kind === 'footnote')
  assert.equal(canEdit(doc, note.index).ok, false)
})

test('paragraphs with existing revisions are refused', () => {
  const doc = load('tracked.docx')
  const p = doc.paragraphs.find((x) => x.revisions.inserted)
  const verdict = canEdit(doc, p.index)
  assert.equal(verdict.ok, false)
  assert.match(verdict.message, /已有修订/)
})

test('content controls and fields are refused with a reason', () => {
  const controls = load('controls.docx')
  const sdt = controls.paragraphs.find((p) => p.inContentControl)
  assert.equal(canEdit(controls, sdt.index).ok, false)
  const fields = load('fields.docx')
  const field = fields.paragraphs.find((p) => p.objects.some((o) => o.type === 'field'))
  assert.equal(canEdit(fields, field.index).ok, false)
})

test('text box paragraphs are refused', () => {
  const doc = load('textbox.docx')
  const box = doc.paragraphs.find((p) => p.kind === 'textbox')
  assert.equal(canEdit(doc, box.index).ok, false)
})

test('hazardSummary counts by kind', () => {
  const doc = load('sections.docx')
  const summary = hazardSummary(doc)
  assert.ok(summary.some((line) => line.startsWith('sectionBreak × 2')))
})

test('a document with enforced protection is not writable', () => {
  const doc = load('thesis.docx')
  const protectedDoc = {
    ...doc,
    hazards: [...doc.hazards, { kind: 'documentProtection', paragraphIndex: null, detail: 'enforcement="1"' }]
  }
  const verdict = documentVerdict(protectedDoc)
  assert.equal(verdict.writable, false)
  assert.ok(verdict.global.some((line) => line.includes('documentProtection')))
})
