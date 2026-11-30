import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readDocx, readText } from '../lib/docxZip.ts'
import { readDocument } from '../lib/readDocument.ts'
import { applyInsert, applyReference, applyReplace, loadDocument, revisionCount } from '../lib/editSession.ts'
import { WriteRefused } from '../lib/revisions.ts'
import { copyPath, isLocked } from '../lib/lock.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')
const THESIS = join(FIXTURES, 'thesis.docx')

/** A throwaway copy, so the fixtures are never modified. */
function scratch(source = 'thesis.docx', name = source) {
  const dir = mkdtempSync(join(tmpdir(), 'docx-edit-'))
  const path = join(dir, name)
  copyFileSync(join(FIXTURES, source), path)
  return {
    path,
    dir,
    done: () => rmSync(dir, { recursive: true, force: true })
  }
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

test('the whole path: read, replace by quote, write, re-read', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    assert.equal(loaded.lock.locked, false)
    assert.equal(loaded.verdict.writable, true)
    const result = applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析' })
    assert.equal(result.after.paragraphs[9].displayText, '早期工作依赖版面分析与模板匹配，对版面倾斜和污损十分敏感。')
    assert.deepEqual(revisionCount(result.after, '旁问'), { ins: 1, del: 1 })
    // The anchor now points at the new text.
    assert.equal(result.anchor.status, 'found')
    // Nothing was written to disk: apply* only returns bytes.
    assert.equal(readFileSync(s.path).length, readFileSync(THESIS).length)
  } finally {
    s.done()
  }
})

test('the UI offsets win over a text search when both are valid', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    const paragraph = loaded.model.paragraphs[9]
    const start = paragraph.displayText.indexOf('投影切分')
    const result = applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析', start, end: start + 4 })
    assert.match(result.after.paragraphs[9].displayText, /版面分析/)
  } finally {
    s.done()
  }
})

test('a lock file blocks the write before anything is touched', () => {
  const s = scratch('thesis.docx', '开题报告.docx')
  try {
    writeFileSync(join(s.dir, '~$报告.docx'), 'owner')
    const loaded = loadDocument(s.path)
    assert.equal(loaded.lock.locked, true)
    assert.throws(
      () => applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析' }),
      (error) => error instanceof WriteRefused && error.reason === 'locked' && /关掉/.test(error.message)
    )
  } finally {
    s.done()
  }
})

test('a protected document is refused as a whole', () => {
  const s = scratch('protected.docx')
  try {
    const loaded = loadDocument(s.path)
    assert.equal(loaded.verdict.writable, false)
    assert.throws(
      () => applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析' }),
      (error) => error instanceof WriteRefused && error.reason === 'hazard' && /不能写回/.test(error.message)
    )
  } finally {
    s.done()
  }
})

test('the copy path is offered when the file is open', () => {
  const target = copyPath('/tmp/开题报告.docx')
  assert.equal(target, '/tmp/开题报告（旁问）.docx')
  assert.notEqual(target, '/tmp/开题报告.docx')
})

test('a quote that is not in the paragraph is refused, not guessed', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    assert.throws(
      () => applyReplace(loaded, { paragraph: 9, quote: '这句话不在里面', replacement: 'x' }),
      (error) => error instanceof WriteRefused && error.reason === 'anchor'
    )
  } finally {
    s.done()
  }
})

test('a quote re-flowed by Word is still found', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    // A newline inside the quote is how Word wraps a line on screen.
    const result = applyReplace(loaded, { paragraph: 9, quote: '投影切分与\n模板匹配', replacement: '版面分析与模板匹配' })
    assert.match(result.after.paragraphs[9].displayText, /版面分析与模板匹配/)
  } finally {
    s.done()
  }
})

test('writing into a paragraph with revisions is refused by name', () => {
  const s = scratch('tracked.docx')
  try {
    const loaded = loadDocument(s.path)
    const index = loaded.model.paragraphs.findIndex((p) => p.revisions.deleted)
    assert.throws(
      () => applyReplace(loaded, { paragraph: index, quote: '古籍', replacement: '古书' }),
      (error) => error instanceof WriteRefused && /已有修订/.test(error.message)
    )
  } finally {
    s.done()
  }
})

test('insert and append report the new paragraph through the anchor', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    const inserted = applyInsert(loaded, 5, '本节新增一段说明。')
    assert.equal(inserted.after.paragraphs[6].displayText, '本节新增一段说明。')
    assert.equal(inserted.anchor.status, 'found')
    const appended = applyReference(loaded, '赵六. 新文献[J]. 2026.')
    const entry = appended.after.paragraphs.find((p) => p.displayText.includes('赵六'))
    assert.ok(entry)
    // The automatic label follows the last entry's numbering.
    assert.equal(entry.displayText, '[4] 赵六. 新文献[J]. 2026.')
  } finally {
    s.done()
  }
})

test('the reference label is not duplicated when the entry already has one', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    const appended = applyReference(loaded, '[9] 钱七. 已有编号的条目[J]. 2026.')
    const entry = appended.after.paragraphs.find((p) => p.displayText.includes('钱七'))
    assert.equal(entry.displayText, '[9] 钱七. 已有编号的条目[J]. 2026.')
  } finally {
    s.done()
  }
})

test('every written byte is still a valid package', () => {
  const s = scratch()
  try {
    const loaded = loadDocument(s.path)
    const result = applyReplace(loaded, { paragraph: 9, quote: '投影切分', replacement: '版面分析' })
    const pkg = readDocx(result.bytes)
    assert.ok(pkg.entries.get('word/document.xml'))
    assert.ok(pkg.entries.get('word/styles.xml'))
    assert.equal(pkg.entries.get('word/document.xml').length > 0, true)
    const reopened = reopen(result.bytes)
    assert.equal(reopened.paragraphs.length, loaded.model.paragraphs.length)
  } finally {
    s.done()
  }
})

test('isLocked on the scratch file is false until an owner file appears', () => {
  const s = scratch()
  try {
    assert.equal(isLocked(s.path).locked, false)
    writeFileSync(join(s.dir, '~$esis.docx'), 'owner')
    assert.equal(isLocked(s.path).locked, true)
  } finally {
    s.done()
  }
})
