/**
 * The reference sheet's pure half: form ↔ CSL, the autofill guard, and the
 * incomplete-entries list the export menu reads.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  candidateOf,
  changedFields,
  draftOf,
  firstAuthor,
  incompleteEntries,
  referenceOf,
  showsPlace,
  venueLabel,
  venueOf,
  withVenue
} from '../../src/renderer/src/writing/references/referenceFields.ts'
import { ReferenceFillGuard } from '../../src/renderer/src/writing/references/referenceFill.ts'

const JOURNAL = {
  id: 'paper-1',
  type: 'article-journal',
  title: '面向长文档的增量排版方法',
  author: [
    { family: '李', given: '明' },
    { family: 'Lovelace', given: 'Ada' }
  ],
  'container-title': '计算机学报',
  issued: { 'date-parts': [[2024, 5, 1]] },
  volume: '47',
  issue: '3',
  page: '23-31',
  DOI: '10.1234/abc',
  URL: 'https://example.test/a',
  accessed: { 'date-parts': [[2024, 6, 1]] }
}

test('draftOf / referenceOf：未改的字段原样保留，日期不因只改年而丢月日', () => {
  const draft = draftOf(JOURNAL)
  assert.equal(draft.type, 'article-journal')
  assert.equal(draft.authors, '李明\nLovelace, Ada')
  assert.equal(draft.title, JOURNAL.title)
  assert.equal(draft.container, '计算机学报')
  assert.equal(draft.year, '2024')
  assert.equal(draft.doi, '10.1234/abc')

  const untouched = referenceOf(draft, JOURNAL, false)
  assert.deepEqual(untouched, JOURNAL)

  const sameYear = referenceOf({ ...draft, title: '新题名' }, JOURNAL, false)
  assert.deepEqual(sameYear.issued, { 'date-parts': [[2024, 5, 1]] })
  assert.equal(sameYear.title, '新题名')

  const anotherYear = referenceOf({ ...draft, year: '2025' }, JOURNAL, false)
  assert.deepEqual(anotherYear.issued, { 'date-parts': [[2025]] })

  // The type is touched only when the reader picked one: an imported `chapter`
  // opens as 专著 M and keeps its own type on 完成.
  const chapter = { ...JOURNAL, type: 'chapter' }
  assert.equal(referenceOf(draftOf(chapter), chapter, false).type, 'chapter')
  assert.equal(referenceOf({ ...draft, type: 'thesis' }, chapter, true).type, 'thesis')
})

test('作者一行一个：中文名字不加空格，西文名用 Last, First 往返', () => {
  const draft = draftOf(JOURNAL)
  const changed = referenceOf({ ...draft, authors: '王\nSmith, John' }, JOURNAL, false)
  assert.deepEqual(changed.author, [{ family: '王' }, { family: 'Smith', given: 'John' }])
  const cleared = referenceOf({ ...draft, authors: '   ' }, JOURNAL, false)
  assert.equal(cleared.author, undefined)
})

test('venue：标签、存储字段随类型变，切换回来不丢另一个字段', () => {
  assert.equal(venueLabel('article-journal'), '期刊')
  assert.equal(venueLabel('paper-conference'), '会议录')
  assert.equal(venueLabel('thesis'), '学校')
  assert.equal(venueLabel('book'), '出版者')
  assert.equal(venueLabel('webpage'), '网站')
  assert.equal(showsPlace('book'), true)
  assert.equal(showsPlace('thesis'), true)
  assert.equal(showsPlace('article-journal'), false)

  const draft = draftOf({ id: 'b', type: 'book', publisher: '某出版社', 'publisher-place': '北京' })
  assert.equal(venueOf(draft), '某出版社')
  const asJournal = withVenue({ ...draft, type: 'article-journal' }, '某学报')
  assert.equal(asJournal.container, '某学报')
  assert.equal(asJournal.publisher, '某出版社')
  assert.deepEqual(changedFields(draft, asJournal), ['type', 'venue'])
})

test('预印本在表单里是「网页 EB」，缺地址算缺 URL', () => {
  const preprint = {
    id: 'doi-10.48550-arxiv-1706-03762',
    type: 'article',
    title: 'Attention Is All You Need',
    author: [{ family: 'Vaswani', given: 'Ashish' }],
    issued: { 'date-parts': [[2017]] },
    DOI: '10.48550/arXiv.1706.03762'
  }
  const draft = draftOf(preprint)
  assert.equal(draft.type, 'webpage')
  assert.deepEqual(incompleteEntries([preprint], { objects: new Map(), footnotes: [], citationOrder: [preprint.id], citations: [] }), [
    { id: preprint.id, missing: ['URL'] }
  ])
  // Saving the sheet back without touching the type keeps the stored one.
  assert.equal(referenceOf(draft, preprint, false).type, 'article')
})

test('candidateOf / firstAuthor：候选行与标题查找的作者', () => {
  assert.deepEqual(candidateOf(JOURNAL), {
    title: '面向长文档的增量排版方法',
    meta: '计算机学报 · 2024'
  })
  assert.equal(firstAuthor(JOURNAL), '李明')
  assert.equal(firstAuthor({ id: 'x', type: 'book' }), '')
})

test('incompleteEntries：按引用顺序，只留缺字段的条目', () => {
  const numbering = {
    objects: new Map(),
    footnotes: [],
    citationOrder: ['paper-1', 'b'],
    citations: []
  }
  const complete = {
    ...JOURNAL,
    author: [{ family: '李' }],
    'container-title': '刊',
    issued: { 'date-parts': [[2024]] },
    volume: '1',
    page: '1-2'
  }
  const incomplete = { id: 'b', type: 'article-journal', title: '只有题名', author: [{ family: '王' }] }
  const entries = incompleteEntries([incomplete, complete], numbering)
  assert.deepEqual(entries, [{ id: 'b', missing: ['期刊', '年', '卷期', '页码'] }])
})

test('ReferenceFillGuard：一次手工修改让之后的所有自动结果作废', () => {
  const guard = new ReferenceFillGuard()
  const first = guard.begin('paper-1')
  assert.equal(guard.mayApply('paper-1', first), true)

  guard.changed('paper-1')
  assert.equal(guard.mayApply('paper-1', first), false)
  const later = guard.begin('paper-1')
  assert.equal(guard.mayApply('paper-1', later), false)

  // Another entry is unaffected.
  const other = guard.begin('paper-2')
  assert.equal(guard.mayApply('paper-2', other), true)

  guard.reset()
  assert.equal(guard.mayApply('paper-1', guard.begin('paper-1')), true)
})
