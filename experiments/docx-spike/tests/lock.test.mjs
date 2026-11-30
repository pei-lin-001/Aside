import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { assertUnlocked, copyPath, DocumentLockedError, isLocked, lockCandidates, ownerFileName } from '../lib/lock.ts'

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'docx-lock-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('Word owner file drops the first two characters of the name', () => {
  assert.equal(ownerFileName('/a/开题报告.docx'), '~$报告.docx')
  assert.equal(ownerFileName('/a/提案草案.docx'), '~$草案.docx')
  // Names whose stem is only two characters lose the stem but keep the
  // extension, which is exactly what Word writes.
  assert.equal(ownerFileName('/a/提案.docx'), '~$.docx')
  // A two-character stem leaves "~$" + the extension: Word still finds it,
  // and a lock check can never come back with an empty name.
  assert.equal(ownerFileName('/a/ab.docx'), '~$.docx')
})

test('both owner-file spellings are checked', () => {
  const candidates = lockCandidates('/a/开题报告.docx')
  // LibreOffice and some sync clients use "~$" + the full name; Word drops
  // the first two characters.  Checking both means neither leaves an open
  // document unprotected.
  assert.ok(candidates.some((c) => c.endsWith('~$开题报告.docx')))
  assert.ok(candidates.some((c) => c.endsWith('~$报告.docx')))
})

test('an unlocked document is reported as writable', () => {
  withTemp((dir) => {
    writeFileSync(join(dir, '开题报告.docx'), 'x')
    assert.deepEqual(isLocked(join(dir, '开题报告.docx')), { locked: false })
    assert.doesNotThrow(() => assertUnlocked(join(dir, '开题报告.docx')))
  })
})

test('the owner file makes the document locked', () => {
  withTemp((dir) => {
    writeFileSync(join(dir, '开题报告.docx'), 'x')
    writeFileSync(join(dir, '~$报告.docx'), 'owner')
    const info = isLocked(join(dir, '开题报告.docx'))
    assert.equal(info.locked, true)
    assert.equal(info.ownerFile, join(dir, '~$报告.docx'))
    assert.throws(() => assertUnlocked(join(dir, '开题报告.docx')), DocumentLockedError)
  })
})

test('a LibreOffice-style owner file with the full name also locks', () => {
  withTemp((dir) => {
    writeFileSync(join(dir, '开题报告.docx'), 'x')
    writeFileSync(join(dir, '~$开题报告.docx'), 'owner')
    assert.equal(isLocked(join(dir, '开题报告.docx')).locked, true)
  })
})

test('the error message tells the user what to do', () => {
  withTemp((dir) => {
    writeFileSync(join(dir, '开题报告.docx'), 'x')
    writeFileSync(join(dir, '~$报告.docx'), 'owner')
    try {
      assertUnlocked(join(dir, '开题报告.docx'))
      assert.fail('should have thrown')
    } catch (error) {
      assert.match(error.message, /开题报告\.docx/)
      assert.match(error.message, /关掉/)
      assert.equal(error.ownerFile, join(dir, '~$报告.docx'))
    }
  })
})

test('write to a copy never reuses the original name', () => {
  assert.equal(copyPath('/a/开题报告.docx'), '/a/开题报告（旁问）.docx')
  assert.equal(copyPath('/a/notes'), '/a/notes（旁问）')
})
