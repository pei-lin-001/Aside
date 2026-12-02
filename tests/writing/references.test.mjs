/**
 * The reference metadata half of the writing feature: what a DOI service's
 * JSON becomes, what an entry is still missing, and what a DOI looks like in a
 * paper's parsed text.
 *
 * Pure: these tests never start a server or the app.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { fillMissingReference, fromCsl, mergeReference } from '../../src/shared/writing/citations/fromCsl.ts'
import { doiKey, isDoiResolverUrl, isPreprint, normalizeDoi, preprintUrl } from '../../src/shared/writing/citations/links.ts'
import { missingFields } from '../../src/shared/writing/citations/missing.ts'
import { findDoi } from '../../src/shared/writing/citations/doi.ts'
import { formatReference } from '../../src/shared/writing/citations/index.ts'

const COMPLETE = {
  type: 'journal-article',
  title: ['面向长文档的增量排版方法'],
  author: [
    { family: '李', given: '明' },
    { family: '王', given: '芳' }
  ],
  'container-title': ['计算机学报'],
  issued: { 'date-parts': [[2024, 5, 1]] },
  volume: '47',
  issue: 3,
  page: '23-31',
  DOI: 'https://doi.org/10.1234/ABC.Def',
  publisher: '中国计算机学会',
  'publisher-place': '北京',
  URL: 'https://example.test/paper'
}

test('fromCsl：中英文的 CSL 都归一成项目的 Reference', () => {
  const reference = fromCsl(COMPLETE)
  assert.equal(reference.type, 'article-journal')
  assert.equal(reference.title, '面向长文档的增量排版方法')
  assert.equal(reference['container-title'], '计算机学报')
  assert.deepEqual(reference.author, [
    { family: '李', given: '明' },
    { family: '王', given: '芳' }
  ])
  assert.deepEqual(reference.issued, { 'date-parts': [[2024, 5, 1]] })
  assert.equal(reference.volume, '47')
  assert.equal(reference.issue, '3')
  assert.equal(reference.page, '23-31')
  // The registrar's own case is kept: two spellings are one DOI, but printing
  // is not the place to fold them.
  assert.equal(reference.DOI, '10.1234/ABC.Def')
  assert.equal(doiKey(reference.DOI), '10.1234/abc.def')
  assert.equal(reference.publisher, '中国计算机学会')
  assert.equal(reference['publisher-place'], '北京')
  assert.equal(reference.URL, 'https://example.test/paper')
  assert.match(reference.id, /^doi-10-1234-abc-def$/)

  const english = fromCsl({
    type: 'journal-article',
    title: 'Incremental typesetting for long documents',
    author: [{ given: 'Ada', family: 'Lovelace' }],
    'container-title': 'Journal of Fixtures',
    issued: { 'date-parts': [[1998]] },
    volume: 12,
    page: '2063-4',
    DOI: '10.1000/xyz'
  })
  assert.equal(english.title, 'Incremental typesetting for long documents')
  assert.equal(english['container-title'], 'Journal of Fixtures')
  assert.equal(english.author[0].family, 'Lovelace')
  assert.equal(formatReference(english), 'LOVELACE A. Incremental typesetting for long documents[J]. Journal of Fixtures, 1998, 12: 2063-2064. DOI:10.1000/xyz.')
})

test('fromCsl：类型映射与缺失字段的兜底', () => {
  const cases = [
    ['proceedings-article', 'paper-conference'],
    ['book', 'book'],
    ['monograph', 'book'],
    ['dissertation', 'thesis'],
    ['report', 'report'],
    ['posted-content', 'article'],
    ['book-chapter', 'chapter'],
    ['article-newspaper', 'article-newspaper'],
    ['something-new', 'article']
  ]
  for (const [input, expected] of cases) {
    assert.equal(fromCsl({ type: input, title: 'T' }).type, expected, input)
  }
  // A resolver that returns only an id and a title still produces an item with
  // a stable id, rather than throwing on the missing arrays.
  const bare = fromCsl({ title: 'Only a title' })
  assert.equal(bare.title, 'Only a title')
  assert.equal(bare.id, 'ref-Only-a-title')
  assert.equal(normalizeDoi('doi: 10.1000/ABC'), '10.1000/ABC')
  assert.equal(doiKey('doi: 10.1000/ABC'), '10.1000/abc')
})

test('mergeReference：查到的非空字段覆盖，空字段保留已经有的', () => {
  const base = {
    id: 'paper-1',
    type: 'article-journal',
    title: '旧题名',
    author: [{ family: '李', given: '明' }],
    issued: { 'date-parts': [[2024]] },
    volume: '47',
    page: '23-31'
  }
  const merged = mergeReference(base, {
    id: 'doi-10-1000-xyz',
    type: 'article-journal',
    title: '新题名',
    author: [],
    'container-title': '计算机学报',
    issue: '3',
    issued: { 'date-parts': [[2023]] },
    volume: ''
  })
  assert.equal(merged.id, 'paper-1')
  assert.equal(merged.title, '新题名')
  assert.deepEqual(merged.author, base.author)
  assert.equal(merged['container-title'], '计算机学报')
  assert.equal(merged.volume, '47')
  assert.equal(merged.issue, '3')
  assert.deepEqual(merged.issued, { 'date-parts': [[2023]] })
  assert.equal(merged.page, '23-31')
})

test('fillMissingReference：只补空字段，手写过的题名和刊名不动', () => {
  const base = {
    id: 'paper-1',
    type: 'article-journal',
    title: '图书馆的题名',
    author: [{ family: '李', given: '明' }],
    issued: { 'date-parts': [[2024]] }
  }
  const filled = fillMissingReference(base, {
    id: 'doi-x',
    type: 'article-journal',
    title: '服务给的题名',
    author: [{ family: 'Lovelace' }],
    'container-title': '计算机学报',
    volume: '47',
    issue: '3',
    page: '23-31',
    DOI: '10.1000/x',
    issued: { 'date-parts': [[2023]] }
  })
  assert.equal(filled.id, 'paper-1')
  assert.equal(filled.title, '图书馆的题名')
  assert.deepEqual(filled.author, base.author)
  assert.deepEqual(filled.issued, base.issued)
  assert.equal(filled['container-title'], '计算机学报')
  assert.equal(filled.volume, '47')
  assert.equal(filled.DOI, '10.1000/x')

  // A hand-edited venue is not a gap, so citing the paper again leaves it.
  const edited = fillMissingReference(
    { ...base, 'container-title': '改过的刊名' },
    { id: 'doi-x', type: 'article-journal', 'container-title': '服务给的刊名', page: '1-2' }
  )
  assert.equal(edited['container-title'], '改过的刊名')
  assert.equal(edited.page, '1-2')
})

test('missingFields：按类型列缺的字段，作者和题名永远算', () => {
  const journal = {
    id: 'a',
    type: 'article-journal',
    title: '题名',
    author: [{ family: '李', given: '明' }]
  }
  assert.deepEqual(missingFields(journal), ['期刊', '年', '卷期', '页码'])
  assert.deepEqual(
    missingFields({ ...journal, 'container-title': '刊', issued: { 'date-parts': [[2024]] }, issue: '2', page: '1-2' }),
    []
  )
  // A journal with a volume but no issue is complete on that count.
  assert.deepEqual(
    missingFields({ ...journal, 'container-title': '刊', issued: { 'date-parts': [[2024]] }, volume: '3', page: '1' }),
    []
  )
  assert.deepEqual(missingFields({ id: 'b', type: 'paper-conference' }), ['作者', '题名', '会议录', '年', '页码'])
  assert.deepEqual(
    missingFields({
      id: 'c',
      type: 'thesis',
      title: 'T',
      author: [{ family: '李' }],
      publisher: '某大学',
      issued: { 'date-parts': [[2024]] }
    }),
    []
  )
  assert.deepEqual(
    missingFields({ id: 'd', type: 'book', title: 'T', author: [{ family: '李' }], publisher: '社' }),
    ['出版地', '年']
  )
  assert.deepEqual(missingFields({ id: 'e', type: 'webpage', title: 'T', author: [{ family: '李' }] }), ['URL'])
  assert.deepEqual(missingFields({ id: 'f', type: 'report', title: 'T', author: [{ family: '李' }] }), ['出版者', '年'])
  // The title is trimmed; whitespace is not a title.
  assert.deepEqual(missingFields({ id: 'g', type: 'article', title: '   ', author: [] }), [
    '作者',
    '题名',
    '年'
  ])
})

test('findDoi：正文里第一个 DOI，去掉句末标点', () => {
  assert.equal(
    findDoi('Available at https://doi.org/10.1109/TSE.2024.1234567.'),
    '10.1109/TSE.2024.1234567'
  )
  assert.equal(findDoi('see doi:10.1000/xyz, then more text'), '10.1000/xyz')
  assert.equal(findDoi('(DOI: 10.1000/abc)'), '10.1000/abc')
  // A balanced pair inside a DOI is part of the suffix.
  assert.equal(findDoi('10.1002/(SICI)1097-4571(1998)49:1'), '10.1002/(SICI)1097-4571(1998)49:1')
  assert.equal(findDoi('nothing here'), null)
  assert.equal(findDoi('10.12/too-short'), null)
  assert.equal(findDoi('10.1000/'), null)
})

// ---------------------------------------------------------------------------
// 链接、DOI 大小写、预印本 (2026-12-02 真实冒烟后的修正)
// ---------------------------------------------------------------------------

test('DOI 解析地址不算 URL：不存、不印、不把 [J] 变成 [J/OL]', () => {
  const fromResolver = fromCsl({
    type: 'journal-article',
    title: 'Deep learning',
    author: [{ family: 'LeCun', given: 'Yann' }],
    'container-title': 'Nature',
    issued: { 'date-parts': [[2015]] },
    volume: '521',
    issue: '7553',
    page: '436-444',
    DOI: '10.1038/nature14539',
    URL: 'http://dx.doi.org/10.1038/nature14539'
  })
  assert.equal(fromResolver.URL, undefined, '解析地址被存进了 URL')
  assert.equal(
    formatReference(fromResolver),
    'LECUN Y. Deep learning[J]. Nature, 2015, 521(7553): 436-444. DOI:10.1038/nature14539.'
  )

  // Older entries already hold one: the printer ignores it too.
  const stored = {
    id: 'x',
    type: 'article-journal',
    title: 'Deep learning',
    author: [{ family: 'LeCun', given: 'Yann' }],
    'container-title': 'Nature',
    issued: { 'date-parts': [[2015]] },
    page: '436-444',
    DOI: '10.1038/nature14539',
    URL: 'https://doi.org/10.1038/nature14539'
  }
  assert.equal(
    formatReference(stored),
    'LECUN Y. Deep learning[J]. Nature, 2015: 436-444. DOI:10.1038/nature14539.'
  )
  // A real address is still printed, and still makes the entry [J/OL].
  assert.equal(
    formatReference({ ...stored, URL: 'https://example.org/a' }),
    'LECUN Y. Deep learning[J/OL]. Nature, 2015: 436-444. https://example.org/a. DOI:10.1038/nature14539.'
  )
  assert.equal(isDoiResolverUrl('http://dx.doi.org/10.1/a'), true)
  assert.equal(isDoiResolverUrl('https://example.org/10.1/a'), false)
})

test('DOI 打印保持原大小写，只有比较时才小写', () => {
  const reference = fromCsl({
    type: 'proceedings-article',
    title: 'Deep Residual Learning for Image Recognition',
    author: [{ family: 'He', given: 'Kaiming' }],
    'container-title': '2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)',
    publisher: 'IEEE',
    issued: { 'date-parts': [[2016]] },
    page: '770-778',
    DOI: '10.1109/CVPR.2016.90',
    URL: 'https://doi.org/10.1109/CVPR.2016.90'
  })
  assert.equal(reference.DOI, '10.1109/CVPR.2016.90')
  assert.equal(
    formatReference(reference),
    'HE K. Deep Residual Learning for Image Recognition[C]//2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR). IEEE, 2016: 770-778. DOI:10.1109/CVPR.2016.90.'
  )
  assert.equal(doiKey('https://doi.org/10.1109/cvpr.2016.90'), '10.1109/cvpr.2016.90')
})

test('预印本印成 [EB/OL]，arXiv 地址可按 DOI 推出，中文期刊不受影响', () => {
  const arxiv = fromCsl({
    type: 'posted-content',
    title: 'Attention Is All You Need',
    author: [
      { family: 'Vaswani', given: 'Ashish' },
      { family: 'Shazeer', given: 'Noam' }
    ],
    issued: { 'date-parts': [[2017, 6, 12]] },
    DOI: '10.48550/arXiv.1706.03762',
    URL: 'https://doi.org/10.48550/arXiv.1706.03762'
  })
  assert.equal(arxiv.URL, 'https://arxiv.org/abs/1706.03762')
  assert.equal(isPreprint(arxiv), true)
  assert.equal(
    formatReference(arxiv),
    'VASWANI A, SHAZEER N. Attention Is All You Need[EB/OL]. (2017-06-12). https://arxiv.org/abs/1706.03762. DOI:10.48550/arXiv.1706.03762.'
  )
  assert.equal(preprintUrl('10.48550/arXiv.1706.03762'), 'https://arxiv.org/abs/1706.03762')
  assert.equal(preprintUrl('10.1000/xyz'), null)

  // A preprint by venue rather than by DOI prefix.
  const bioRxiv = {
    id: 'b',
    type: 'article',
    title: 'A preprint',
    author: [{ family: 'Smith', given: 'Ann' }],
    'container-title': 'bioRxiv',
    issued: { 'date-parts': [[2020]] },
    URL: 'https://www.biorxiv.org/content/10.1101/2020.01.01.1'
  }
  assert.match(formatReference(bioRxiv), /\[EB\/OL\]/)
  // …but an ordinary `article` with no preprint signal keeps [A].
  const plain = {
    id: 'p',
    type: 'article',
    title: 'A chapter-like item',
    author: [{ family: 'Smith', given: 'Ann' }],
    'container-title': 'Collected Work',
    issued: { 'date-parts': [[2020]] }
  }
  assert.match(formatReference(plain), /\[A\]/)

  const chinese = fromCsl({
    type: 'journal-article',
    title: '面向长文档的增量排版方法',
    author: [
      { family: '李', given: '明' },
      { family: '王', given: '芳' }
    ],
    'container-title': '计算机学报',
    issued: { 'date-parts': [[2020]] },
    volume: '43',
    issue: '2',
    page: '1-10'
  })
  assert.equal(
    formatReference(chinese),
    '李明, 王芳. 面向长文档的增量排版方法[J]. 计算机学报, 2020, 43(2): 1-10.'
  )
})
