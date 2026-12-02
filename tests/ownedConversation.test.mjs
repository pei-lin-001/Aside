import assert from 'node:assert/strict'
import test from 'node:test'

import {
  listedSessions,
  manuscriptOf,
  ownerOf,
  paperOf,
  returnFrom,
  returnTarget,
  sessionOfManuscript,
  sessionOfPaper
} from '../src/renderer/src/store/ownedConversation.ts'

/**
 * Which document a conversation belongs to — a paper, a manuscript, or nobody.
 * The store, the boot and the rail ask these questions through this module, so
 * the answers are checked here once.
 */

/** A rail row as the index hands it over; the overrides name the case. */
function meta(id, overrides = {}) {
  return { id, title: id, updatedAt: 1000, projectId: undefined, ...overrides }
}

const PAPER = { paperId: 'aaaaaaaaaaaaaaaa' }
const OTHER = { paperId: 'bbbbbbbbbbbbbbbb' }
const DRAFT = { projectId: 'p1', folder: '开题报告' }
const OTHER_DRAFT = { projectId: 'p2', folder: '开题报告' }

test('ownerOf：论文、文稿，或者谁都不属于', () => {
  assert.deepEqual(ownerOf({ paper: PAPER }), { kind: 'paper', paperId: 'aaaaaaaaaaaaaaaa' })
  assert.deepEqual(ownerOf({ manuscript: DRAFT }), {
    kind: 'manuscript',
    projectId: 'p1',
    folder: '开题报告'
  })
  assert.equal(ownerOf({}), undefined)
  // Half an address owns nothing: a hand-edited file can hold either half.
  assert.equal(ownerOf({ manuscript: { projectId: 'p1', folder: '' } }), undefined)
  assert.equal(ownerOf({ manuscript: { projectId: '', folder: '开题报告' } }), undefined)
  assert.equal(ownerOf({ manuscript: {} }), undefined)
})

test('paperOf / manuscriptOf：只回答自己那一种归属', () => {
  assert.equal(paperOf({ paper: PAPER }), 'aaaaaaaaaaaaaaaa')
  assert.equal(paperOf({ manuscript: DRAFT }), undefined)
  assert.deepEqual(manuscriptOf({ manuscript: DRAFT }), DRAFT)
  assert.equal(manuscriptOf({ paper: PAPER }), undefined)
  assert.equal(manuscriptOf({}), undefined)
})

test('sessionOfPaper：找到这篇论文自己那一场，别的都不算', () => {
  const rows = [
    meta('conv-a', { projectId: 'p1' }),
    meta('conv-paper', { paper: PAPER }),
    meta('conv-draft', { manuscript: DRAFT })
  ]
  assert.equal(sessionOfPaper(rows, 'aaaaaaaaaaaaaaaa')?.id, 'conv-paper')
  assert.equal(sessionOfPaper(rows, 'bbbbbbbbbbbbbbbb'), undefined)
  assert.equal(sessionOfPaper([], 'aaaaaaaaaaaaaaaa'), undefined)
})

test('sessionOfManuscript：项目与文件夹一起才算同一篇', () => {
  const rows = [
    meta('conv-a', { projectId: 'p1' }),
    meta('conv-paper', { paper: PAPER }),
    meta('conv-draft', { manuscript: DRAFT }),
    meta('conv-other', { manuscript: OTHER_DRAFT })
  ]
  assert.equal(sessionOfManuscript(rows, DRAFT)?.id, 'conv-draft')
  // The same folder name in another project is another manuscript.
  assert.equal(sessionOfManuscript(rows, { projectId: 'p3', folder: '开题报告' }), undefined)
  assert.equal(sessionOfManuscript(rows, { projectId: 'p1', folder: '文献综述' }), undefined)
  assert.equal(sessionOfManuscript([], DRAFT), undefined)
})

test('listedSessions：左栏列出的对话里没有归属某份文档的，顺序不变', () => {
  const rows = [
    meta('conv-loose'),
    meta('conv-paper', { paper: PAPER }),
    meta('conv-project', { projectId: 'p1' }),
    meta('conv-draft', { manuscript: DRAFT, projectId: 'p1' })
  ]
  assert.deepEqual(
    listedSessions(rows).map((row) => row.id),
    ['conv-loose', 'conv-project']
  )
  // The input is not the output: a filter is not a sort or a rewrite.
  assert.deepEqual(
    rows.map((row) => row.id),
    ['conv-loose', 'conv-paper', 'conv-project', 'conv-draft']
  )
  assert.deepEqual(listedSessions([]), [])
  assert.deepEqual(listedSessions([meta('conv-draft', { manuscript: DRAFT })]), [])
})

test('returnTarget：文档打开前的那段普通对话', () => {
  // An ordinary conversation is the place a document takes the screen from.
  assert.deepEqual(
    returnTarget({ session: { id: 'conv-a' }, ownerReturn: { id: 'conv-old' } }),
    { id: 'conv-a' }
  )
  // A project conversation is ordinary too: it is listed in the rail.
  assert.deepEqual(
    returnTarget({ session: { id: 'conv-p', projectId: 'p1' }, ownerReturn: null }),
    { id: 'conv-p' }
  )
  // A document opened from another document keeps the ordinary one, not the
  // document's own: coming back to a paper's conversation with no paper would
  // be a conversation the rail does not list.
  assert.deepEqual(
    returnTarget({ session: { id: 'conv-paper', paper: PAPER }, ownerReturn: { id: 'conv-a' } }),
    { id: 'conv-a' }
  )
  assert.deepEqual(
    returnTarget({
      session: { id: 'conv-draft', manuscript: DRAFT },
      ownerReturn: { id: 'conv-a' }
    }),
    { id: 'conv-a' }
  )
  // No ordinary conversation to remember: nothing to come back to.
  assert.equal(returnTarget({ session: { id: 'conv-draft', manuscript: DRAFT }, ownerReturn: null }), null)
  assert.equal(returnTarget({ session: null, ownerReturn: { id: 'conv-a' } }), null)
})

test('returnFrom：只有屏幕上是文档的对话时才回退', () => {
  assert.deepEqual(
    returnFrom({ session: { id: 'conv-draft', manuscript: DRAFT }, ownerReturn: { id: 'conv-a' } }),
    { id: 'conv-a' }
  )
  assert.deepEqual(
    returnFrom({ session: { id: 'conv-paper', paper: PAPER }, ownerReturn: { id: 'conv-a' } }),
    { id: 'conv-a' }
  )
  // The reader is already in an ordinary conversation: nothing to do.
  assert.equal(returnFrom({ session: { id: 'conv-a' }, ownerReturn: { id: 'conv-old' } }), null)
  assert.equal(returnFrom({ session: null, ownerReturn: { id: 'conv-a' } }), null)
  // A document's conversation with nowhere to go leaves the screen as it is.
  assert.equal(returnFrom({ session: { id: 'conv-draft', manuscript: DRAFT }, ownerReturn: null }), null)
})
