import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { readDocx, readText } from '../lib/docxZip.ts'
import { readDocument } from '../lib/readDocument.ts'
import { anchorOf, fnv1a, normaliseQuote, paragraphHash, quoteHash, resolveAnchor } from '../lib/anchor.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

function load(name) {
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, name))))
  return readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml')
  })
}

/** Re-index a paragraph list the way a fresh read would. */
function withParagraphs(_, paragraphs) {
  return paragraphs.map((p, i) => ({ ...p, index: i }))
}

const thesis = load('thesis.docx')
const target = thesis.paragraphs.find((p) => p.text.startsWith('早期工作依赖投影切分'))
const anchor = anchorOf(target, '投影切分与模板匹配')

test('fnv1a is stable and 8 hex chars', () => {
  assert.match(fnv1a('abc'), /^[0-9a-f]{8}$/)
  assert.equal(fnv1a('abc'), fnv1a('abc'))
  assert.notEqual(fnv1a('abc'), fnv1a('abd'))
  assert.equal(fnv1a(''), '811c9dc5')
})

test('hashing ignores whitespace re-wrapping', () => {
  assert.equal(quoteHash('投影切分 与\n模板匹配'), quoteHash('投影切分 与 模板匹配'))
  assert.equal(normaliseQuote('  a \n b  '), 'a b')
  assert.notEqual(quoteHash('投影切分'), quoteHash('模板匹配'))
})

test('an untouched file resolves to the same paragraph and offsets', () => {
  const result = resolveAnchor(anchor, thesis.paragraphs)
  assert.equal(result.status, 'found')
  assert.equal(result.moved, false)
  assert.equal(result.paragraph.index, target.index)
  assert.equal(thesis.paragraphs[result.paragraph.index].displayText.slice(result.start, result.end), '投影切分与模板匹配')
})

test('a paragraph inserted before it moves the index, the hash finds it', () => {
  const shifted = [
    { ...target, index: 0, text: '新插入的一段', displayText: '新插入的一段', runs: [] },
    ...thesis.paragraphs.map((p) => ({ ...p }))
  ]
  // The anchor still says "paragraph 9"; the document now has it at 10.
  const result = resolveAnchor(anchor, withParagraphs(thesis, shifted))
  assert.equal(result.status, 'moved')
  assert.equal(result.moved, true)
  assert.equal(result.paragraph.displayText.startsWith('早期工作依赖投影切分'), true)
  assert.equal(result.paragraph.displayText.slice(result.start, result.end), '投影切分与模板匹配')
})

test('a deleted paragraph before it is handled the same way', () => {
  const without = thesis.paragraphs.filter((p) => !p.text.startsWith('本课题拟从以下三个方面展开'))
  const result = resolveAnchor(anchor, withParagraphs(thesis, without))
  assert.equal(result.status, 'moved')
  assert.equal(result.paragraph.displayText.slice(result.start, result.end), '投影切分与模板匹配')
})

test('editing elsewhere in the paragraph reports edited, not found', () => {
  const edited = thesis.paragraphs.map((p) =>
    p === target ? { ...p, displayText: p.displayText.replace('早期工作', '早期研究') } : p
  )
  const result = resolveAnchor(anchor, withParagraphs(thesis, edited))
  assert.equal(result.status, 'edited')
  assert.equal(result.moved, false)
  // The quote itself is still located exactly.
  assert.equal(result.paragraph.displayText.slice(result.start, result.end), '投影切分与模板匹配')
})

test('editing the quoted sentence itself loses the anchor', () => {
  const edited = thesis.paragraphs.map((p) =>
    p === target ? { ...p, displayText: p.displayText.replace('投影切分与模板匹配', '版面分析与模板比对') } : p
  )
  const result = resolveAnchor(anchor, withParagraphs(thesis, edited))
  assert.equal(result.status, 'lost')
})

test('a quote that appears once elsewhere is found after a rewrite', () => {
  const moved = [...thesis.paragraphs.filter((p) => p !== target), { ...target, displayText: '完全不同的段落文字。投影切分与模板匹配。' }]
  const result = resolveAnchor(anchor, withParagraphs(thesis, moved))
  assert.equal(result.status, 'moved')
  assert.equal(result.paragraph.displayText.slice(result.start, result.end), '投影切分与模板匹配')
})

test('whitespace re-flow in Word does not break the quote', () => {
  const reflowed = thesis.paragraphs.map((p) =>
    p === target ? { ...p, displayText: p.displayText.replace('投影切分与模板匹配', '投影切分与\n模板匹配') } : p
  )
  const result = resolveAnchor(anchor, withParagraphs(thesis, reflowed))
  assert.equal(result.status, 'edited')
  assert.equal(result.paragraph.displayText.slice(result.start, result.end), '投影切分与\n模板匹配')
})

test('anchorOf records the paragraph and both hashes', () => {
  assert.equal(anchor.paragraph, target.index)
  assert.equal(anchor.paragraphHash, paragraphHash(target))
  assert.equal(anchor.quoteHash, quoteHash('投影切分与模板匹配'))
  assert.equal(anchor.quote, '投影切分与模板匹配')
})

test('a paragraph-level anchor survives a Word round-trip of the file', () => {
  // Re-reading the same bytes must give the same hash, otherwise every anchor
  // would break each time the file is reloaded.
  const again = load('thesis.docx').paragraphs.find((p) => p.text.startsWith('早期工作依赖投影切分'))
  assert.equal(paragraphHash(again), paragraphHash(target))
})
