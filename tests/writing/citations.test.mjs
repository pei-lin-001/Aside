import assert from 'node:assert/strict'
import test from 'node:test'

import { anchorName, bibKey, formatCitations, withLocator } from '../../src/shared/writing/citations/index.ts'
import { numberDocument } from '../../src/shared/writing/schema/numbering.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'

/**
 * A citation list without a document: `formatCitations` only reads the
 * numbering, so a plain object is the smallest honest fixture.
 */
function numbering(clusters) {
  const citationOrder = []
  for (const cluster of clusters) {
    for (const id of cluster.ids) if (!citationOrder.includes(id)) citationOrder.push(id)
  }
  return {
    objects: new Map(),
    footnotes: [],
    citationOrder,
    citations: clusters.map((cluster) => ({
      ids: cluster.ids,
      locator: cluster.locator ?? null,
      label: cluster.label ?? null,
      prefix: cluster.prefix ?? null,
      suffix: cluster.suffix ?? null
    }))
  }
}

function reference(id, type, fields = {}) {
  return { id, type, ...fields }
}

/** The bibliography entry of one reference cited once. */
function entry(ref) {
  const result = formatCitations([ref], numbering([{ ids: [ref.id] }]))
  assert.equal(result.entries.length, 1)
  return result.entries[0].text
}

function entries(refs) {
  const result = formatCitations(refs, numbering([{ ids: refs.map((ref) => ref.id) }]))
  return result.entries.map((item) => `${item.label} ${item.text}`)
}

const zhName = (family, given) => ({ family, given })
const enName = (family, given) => ({ family, given })

// ---------------------------------------------------------------------------
// 期刊 [J]
// ---------------------------------------------------------------------------

test('Chinese journal article: names, [J], journal, year, volume(issue), pages', () => {
  const ref = reference('li2020', 'article-journal', {
    author: [zhName('李', '明'), zhName('王', '芳')],
    title: '面向长文档的增量排版方法',
    'container-title': '计算机学报',
    issued: { 'date-parts': [[2020]] },
    volume: '43',
    issue: '2',
    page: '1-10'
  })
  assert.equal(entry(ref), '李明, 王芳. 面向长文档的增量排版方法[J]. 计算机学报, 2020, 43(2): 1-10.')
})

test('English journal article: family in capitals, initials without periods', () => {
  const ref = reference('kanamori1998', 'article-journal', {
    author: [enName('Kanamori', 'Hiroo')],
    title: 'Shaking without quaking',
    'container-title': 'Science',
    issued: { 'date-parts': [[1998]] },
    volume: '279',
    issue: '5359',
    page: '2063-2064'
  })
  assert.equal(entry(ref), 'KANAMORI H. Shaking without quaking[J]. Science, 1998, 279(5359): 2063-2064.')
})

test('a journal article with a DOI is [J/OL] and the DOI closes the entry', () => {
  const ref = reference('li2020', 'article-journal', {
    author: [zhName('李', '明')],
    title: '增量排版',
    'container-title': '计算机学报',
    issued: { 'date-parts': [[2020]] },
    volume: '43',
    issue: '2',
    page: '1-10',
    DOI: '10.11897/SP.J.1016.2020.00001'
  })
  assert.equal(
    entry(ref),
    '李明. 增量排版[J/OL]. 计算机学报, 2020, 43(2): 1-10. DOI:10.11897/SP.J.1016.2020.00001.'
  )
})

test('online-first journal: access date before the URL, DOI last', () => {
  const ref = reference('li2020', 'article-journal', {
    author: [zhName('李', '雷')],
    title: '在线优先出版的文章',
    'container-title': '情报学报',
    issued: { 'date-parts': [[2020]] },
    volume: '39',
    issue: '2',
    page: '1-10',
    URL: 'https://example.org/a',
    accessed: { 'date-parts': [[2020, 3, 5]] },
    DOI: 'https://doi.org/10.1234/abc'
  })
  assert.equal(
    entry(ref),
    '李雷. 在线优先出版的文章[J/OL]. 情报学报, 2020, 39(2): 1-10[2020-03-05]. https://example.org/a. DOI:10.1234/abc.'
  )
})

test('a page range is expanded the way the CSL style expands it', () => {
  const ref = reference('x', 'article-journal', {
    author: [enName('Lovelace', 'Ada')],
    title: 'Notes',
    'container-title': 'Journal',
    issued: { 'date-parts': [[2020]] },
    page: '2063-4'
  })
  assert.match(entry(ref), /2063-2064\.$/)
})

// ---------------------------------------------------------------------------
// 专著 [M] 与专著中的析出文献 [M]//
// ---------------------------------------------------------------------------

test('Chinese book: place, publisher and edition', () => {
  const ref = reference('chen2000', 'book', {
    author: [zhName('陈', '登原')],
    title: '国史旧闻: 第1卷',
    publisher: '中华书局',
    'publisher-place': '北京',
    issued: { 'date-parts': [[2000]] },
    page: '29'
  })
  assert.equal(entry(ref), '陈登原. 国史旧闻: 第1卷[M]. 北京: 中华书局, 2000: 29.')
})

test('a Chinese edition is "2 版"', () => {
  const ref = reference('chen2000', 'book', {
    author: [zhName('陈', '登原')],
    title: '国史旧闻',
    publisher: '中华书局',
    'publisher-place': '北京',
    issued: { 'date-parts': [[2000]] },
    edition: '2'
  })
  assert.equal(entry(ref), '陈登原. 国史旧闻[M]. 2 版. 北京: 中华书局, 2000.')
})

test('English book: the edition is "2nd ed.", not the Chinese "2 版"', () => {
  const ref = reference('smith2019', 'book', {
    author: [enName('Smith', 'John A.'), enName('Glushko', 'Robert J.')],
    title: 'Document Engineering: Analyzing and Designing Documents',
    publisher: 'MIT Press',
    'publisher-place': 'Cambridge, MA',
    issued: { 'date-parts': [[2019]] },
    edition: '2'
  })
  assert.equal(
    entry(ref),
    'SMITH J A, GLUSHKO R J. Document Engineering: Analyzing and Designing Documents[M]. 2nd ed. Cambridge, MA: MIT Press, 2019.'
  )
})

test('an online-only book dates itself (updated)[accessed], without a publisher line', () => {
  const ref = reference('onlyonline', 'book', {
    author: [zhName('某', '某')],
    title: '某电子书',
    issued: { 'date-parts': [[2020, 3, 1]] },
    accessed: { 'date-parts': [[2021, 4, 5]] },
    URL: 'https://example.org/book'
  })
  assert.equal(
    entry(ref),
    '某某. 某电子书[M/OL]. (2020-03-01)[2021-04-05]. https://example.org/book.'
  )
})

test('a book translator is named before the edition', () => {
  const ref = reference('harrison2012', 'book', {
    author: [zhName('哈', '里森'), zhName('沃', '尔德伦')],
    title: '经济数学与金融数学',
    translator: [zhName('谢', '远涛')],
    publisher: '中国人民大学出版社',
    'publisher-place': '北京',
    issued: { 'date-parts': [[2012]] }
  })
  assert.equal(
    entry(ref),
    '哈里森, 沃尔德伦. 经济数学与金融数学[M]. 谢远涛, 译. 北京: 中国人民大学出版社, 2012.'
  )
})

test('a chapter in a book joins the container with //, editor first', () => {
  const ref = reference('bai1998', 'chapter', {
    author: [zhName('白', '书农')],
    title: '植物开花研究',
    editor: [zhName('李', '承森')],
    'container-title': '植物科学进展',
    publisher: '高等教育出版社',
    'publisher-place': '北京',
    issued: { 'date-parts': [[1998]] },
    page: '146-163'
  })
  assert.equal(entry(ref), '白书农. 植物开花研究[M]//李承森. 植物科学进展. 北京: 高等教育出版社, 1998: 146-163.')
})

test('an English chapter keeps the family-initials names on both sides of //', () => {
  const ref = reference('weinstein1974', 'chapter', {
    author: [enName('Weinstein', 'L.'), enName('Swartz', 'M. N.')],
    title: 'Pathologic properties of invading microorganisms',
    editor: [enName('Sodeman', 'W. A.')],
    'container-title': 'Pathologic physiology: mechanisms of disease',
    publisher: 'Saunders',
    'publisher-place': 'Philadelphia',
    issued: { 'date-parts': [[1974]] },
    page: '745-772'
  })
  assert.equal(
    entry(ref),
    'WEINSTEIN L, SWARTZ M N. Pathologic properties of invading microorganisms[M]//SODEMAN W A. Pathologic physiology: mechanisms of disease. Philadelphia: Saunders, 1974: 745-772.'
  )
})

// ---------------------------------------------------------------------------
// 会议论文 [C]
// ---------------------------------------------------------------------------

test('Chinese conference paper in proceedings: [C]// editor, proceedings, place: publisher, year: pages', () => {
  const ref = reference('zhong1996', 'paper-conference', {
    author: [zhName('钟', '文发')],
    title: '非线性规划在可燃毒物配置中的应用',
    editor: [zhName('赵', '玮')],
    'container-title': '运筹学的理论与应用——中国运筹学会第五届大会论文集',
    publisher: '西安电子科技大学出版社',
    'publisher-place': '西安',
    issued: { 'date-parts': [[1996]] },
    page: '468-471'
  })
  assert.equal(
    entry(ref),
    '钟文发. 非线性规划在可燃毒物配置中的应用[C]//赵玮. 运筹学的理论与应用——中国运筹学会第五届大会论文集. 西安: 西安电子科技大学出版社, 1996: 468-471.'
  )
})

test('English conference paper: the proceedings title is the container', () => {
  const ref = reference('chen2022', 'paper-conference', {
    author: [enName('Chen', 'Lei')],
    title: 'Real-time collaborative editing for structured documents',
    'container-title': 'Proceedings of the 2022 ACM Conference on Document Engineering',
    publisher: 'ACM',
    'publisher-place': 'New York',
    issued: { 'date-parts': [[2022]] },
    page: '112-121'
  })
  assert.equal(
    entry(ref),
    'CHEN L. Real-time collaborative editing for structured documents[C]//Proceedings of the 2022 ACM Conference on Document Engineering. New York: ACM, 2022: 112-121.'
  )
})

test('a conference without proceedings uses the event title as its container', () => {
  const ref = reference('lee2021', 'paper-conference', {
    author: [enName('Lee', 'Ann')],
    title: 'A study of things',
    'event-title': 'International Conference on Things',
    issued: { 'date-parts': [[2021]] }
  })
  assert.equal(entry(ref), 'LEE A. A study of things[C]//International Conference on Things. 2021.')
})

// ---------------------------------------------------------------------------
// 学位论文 [D]、报告 [R]、标准 [S]、专利 [P]
// ---------------------------------------------------------------------------

test('Chinese thesis: the school is the publisher', () => {
  const ref = reference('zhang2021', 'thesis', {
    author: [zhName('张', '伟')],
    title: '结构化文档的语义建模研究',
    publisher: '清华大学',
    'publisher-place': '北京',
    issued: { 'date-parts': [[2021]] }
  })
  assert.equal(entry(ref), '张伟. 结构化文档的语义建模研究[D]. 北京: 清华大学, 2021.')
})

test('English thesis', () => {
  const ref = reference('calms1965', 'thesis', {
    author: [enName('Calms', 'R. B.')],
    title: 'Infrared spectroscopic studies on solid oxygen',
    publisher: 'Univ. of California',
    'publisher-place': 'Berkeley',
    issued: { 'date-parts': [[1965]] }
  })
  assert.equal(entry(ref), 'CALMS R B. Infrared spectroscopic studies on solid oxygen[D]. Berkeley: Univ. of California, 1965.')
})

test('Chinese report: the report number follows the title after a colon', () => {
  const ref = reference('feng1997', 'report', {
    author: [zhName('冯', '西桥')],
    title: '核反应堆压力管道与压力容器的LBB分析',
    number: '43',
    publisher: '清华大学核能技术设计研究院',
    'publisher-place': '北京',
    issued: { 'date-parts': [[1997]] },
    page: '9-10'
  })
  assert.equal(
    entry(ref),
    '冯西桥. 核反应堆压力管道与压力容器的LBB分析: 43[R]. 北京: 清华大学核能技术设计研究院, 1997: 9-10.'
  )
})

test('English report by a corporate author keeps the organisation spelling', () => {
  const ref = reference('who1970', 'report', {
    author: [{ literal: 'World Health Organization' }],
    title: 'Factors regulating the immune response: report of WHO Scientific Group',
    publisher: 'WHO',
    'publisher-place': 'Geneva',
    issued: { 'date-parts': [[1970]] }
  })
  assert.equal(
    entry(ref),
    'World Health Organization. Factors regulating the immune response: report of WHO Scientific Group[R]. Geneva: WHO, 1970.'
  )
})

test('Chinese standard: title, standard number in the title, publisher and year', () => {
  const ref = reference('gb2015', 'standard', {
    title: '信息与文献 参考文献著录规则',
    number: 'GB/T 7714—2015',
    publisher: '中国标准出版社',
    'publisher-place': '北京',
    issued: { 'date-parts': [[2015]] }
  })
  assert.equal(entry(ref), '信息与文献 参考文献著录规则: GB/T 7714—2015[S]. 北京: 中国标准出版社, 2015.')
})

test('English standard', () => {
  const ref = reference('iso2010', 'standard', {
    title: 'Information and documentation — Guidelines for bibliographic references',
    number: 'ISO 690:2010',
    publisher: 'ISO',
    'publisher-place': 'Geneva',
    issued: { 'date-parts': [[2010]] }
  })
  assert.equal(
    entry(ref),
    'Information and documentation — Guidelines for bibliographic references: ISO 690:2010[S]. Geneva: ISO, 2010.'
  )
})

test('Chinese patent: the patent number follows the title, the announcement date closes it', () => {
  const ref = reference('jiang1989', 'patent', {
    author: [zhName('姜', '锡洲')],
    title: '一种温热外敷药制备方案',
    number: '88105607.3',
    issued: { 'date-parts': [[1989, 7, 26]] }
  })
  assert.equal(entry(ref), '姜锡洲. 一种温热外敷药制备方案: 88105607.3[P]. 1989-07-26.')
})

// ---------------------------------------------------------------------------
// 电子资源 [EB/OL] 与预印本
// ---------------------------------------------------------------------------

test('Chinese web page: (update date)[access date] then the URL', () => {
  const ref = reference('xiao2002', 'webpage', {
    author: [zhName('萧', '钰')],
    title: '出版业信息化迈入快车道',
    issued: { 'date-parts': [[2001, 12, 19]] },
    accessed: { 'date-parts': [[2002, 4, 15]] },
    URL: 'http://www.creader.com/news/20011219/200112190019.html'
  })
  assert.equal(
    entry(ref),
    '萧钰. 出版业信息化迈入快车道[EB/OL]. (2001-12-19)[2002-04-15]. http://www.creader.com/news/20011219/200112190019.html.'
  )
})

test('English web page', () => {
  const ref = reference('doceng2020', 'webpage', {
    author: [enName('Smith', 'John')],
    title: 'The Document Engineering Home Page',
    issued: { 'date-parts': [[2020, 3, 1]] },
    accessed: { 'date-parts': [[2021, 4, 5]] },
    URL: 'https://example.org/doceng'
  })
  assert.equal(
    entry(ref),
    'SMITH J. The Document Engineering Home Page[EB/OL]. (2020-03-01)[2021-04-05]. https://example.org/doceng.'
  )
})

test('a preprint is [A/OL] and carries its access date and arXiv URL', () => {
  const ref = reference('vaswani2017', 'article', {
    author: [enName('Vaswani', 'Ashish'), enName('Shazeer', 'Noam')],
    title: 'Attention is all you need',
    issued: { 'date-parts': [[2017, 6, 12]] },
    accessed: { 'date-parts': [[2020, 2, 3]] },
    URL: 'https://arxiv.org/abs/1706.03762'
  })
  assert.equal(
    entry(ref),
    'VASWANI A, SHAZEER N. Attention is all you need[A/OL]. (2017-06-12)[2020-02-03]. https://arxiv.org/abs/1706.03762.'
  )
})

test('an entry with no author starts at the title', () => {
  const ref = reference('anon2020', 'article-journal', {
    title: '面向长文档的增量排版方法',
    'container-title': '计算机学报',
    issued: { 'date-parts': [[2020]] }
  })
  assert.equal(entry(ref), '面向长文档的增量排版方法[J]. 计算机学报, 2020.')
})

// ---------------------------------------------------------------------------
// 责任者
// ---------------------------------------------------------------------------

test('three authors are all named; the fourth becomes 等 / et al.', () => {
  const three = reference('three', 'article-journal', {
    author: [zhName('张', '一'), zhName('王', '二'), zhName('李', '三')],
    title: '题名',
    'container-title': '学报',
    issued: { 'date-parts': [[2021]] }
  })
  assert.equal(entry(three), '张一, 王二, 李三. 题名[J]. 学报, 2021.')

  const four = reference('four', 'article-journal', {
    author: [zhName('张', '一'), zhName('王', '二'), zhName('李', '三'), zhName('赵', '四')],
    title: '题名',
    'container-title': '学报',
    issued: { 'date-parts': [[2021]] }
  })
  assert.equal(entry(four), '张一, 王二, 李三, 等. 题名[J]. 学报, 2021.')

  const english = reference('many', 'article-journal', {
    author: [enName('Smith', 'John A.'), enName('Doe', 'Jane'), enName('Roe', 'Richard'), enName('Poe', 'Edgar')],
    title: 'Many authors',
    'container-title': 'Journal',
    issued: { 'date-parts': [[2021]] }
  })
  assert.equal(entry(english), 'SMITH J A, DOE J, ROE R, et al. Many authors[J]. Journal, 2021.')
})

test('family, initials, particles and suffixes are printed the CSL way', () => {
  const ref = reference('names', 'article-journal', {
    author: [
      enName('van der Berg', 'Jean-Paul'),
      { family: 'Smith', given: 'John', suffix: 'Jr.' }
    ],
    title: 'Names',
    'container-title': 'Journal',
    issued: { 'date-parts': [[2020]] }
  })
  assert.equal(entry(ref), 'VAN DER BERG J P, SMITH J, Jr. Names[J]. Journal, 2020.')
})

// ---------------------------------------------------------------------------
// 标记、编号与缺项
// ---------------------------------------------------------------------------

function refsAB() {
  return [
    reference('a', 'book', { title: 'A', issued: { 'date-parts': [[2020]] } }),
    reference('b', 'book', { title: 'B', issued: { 'date-parts': [[2020]] } }),
    reference('c', 'book', { title: 'C', issued: { 'date-parts': [[2020]] } }),
    reference('d', 'book', { title: 'D', issued: { 'date-parts': [[2020]] } }),
    reference('e', 'book', { title: 'E', issued: { 'date-parts': [[2020]] } })
  ]
}

test('a single citation is [1], repeats keep their number', () => {
  const refs = refsAB()
  const result = formatCitations(
    refs,
    numbering([{ ids: ['b'] }, { ids: ['a'] }, { ids: ['b'] }, { ids: ['a'] }])
  )
  assert.deepEqual(result.markers, { b: '[1]', a: '[2]' })
  assert.deepEqual(result.order, ['b', 'a'])
  assert.deepEqual(result.entries.map((item) => item.id), ['b', 'a'])
  assert.deepEqual(result.entries.map((item) => item.label), ['[1]', '[2]'])
})

test('three or more consecutive numbers collapse to [1-3]', () => {
  const refs = refsAB()
  const result = formatCitations(refs, numbering([{ ids: ['a', 'b', 'c', 'd'] }]))
  assert.equal(result.markers['a,b,c,d'], '[1-4]')
})

test('two consecutive numbers stay [1,2]; gaps stay [1,3,5]', () => {
  const refs = refsAB()
  const result = formatCitations(
    refs,
    numbering([{ ids: ['a', 'b', 'c', 'd', 'e'] }, { ids: ['a', 'b'] }, { ids: ['a', 'c', 'e'] }])
  )
  assert.equal(result.markers['a,b'], '[1,2]')
  assert.equal(result.markers['a,c,e'], '[1,3,5]')
  // And the full run uses a hyphen, not the en dash citeproc emits.
  assert.equal(result.markers['a,b,c,d,e'], '[1-5]')
})

test('ids in a cluster are printed in number order, not input order', () => {
  const refs = refsAB()
  const result = formatCitations(refs, numbering([{ ids: ['e', 'c', 'a'] }]))
  assert.equal(result.markers['e,c,a'], '[1-3]')
})

test('markers carry no locator; withLocator appends it with no space: [1]12', () => {
  const refs = refsAB()
  const result = formatCitations(
    refs,
    numbering([{ ids: ['d'], locator: '12' }, { ids: ['a'], locator: '15-17' }])
  )
  // The key is ids alone, so the locator must not be baked into the marker:
  // the same item cited with another page would overwrite this entry.
  assert.equal(result.markers.d, '[1]')
  assert.equal(result.markers.a, '[2]')
  assert.equal(withLocator(result.markers.d, '12'), '[1]12')
  assert.equal(withLocator(result.markers.a, ' 15-17 '), '[2]15-17')
  assert.equal(withLocator(result.markers.a, null), '[2]')
  assert.equal(withLocator(result.markers.a, ''), '[2]')
  assert.equal(withLocator(result.markers.a), '[2]')
  assert.equal(withLocator('[1,3]', '12'), '[1,3]12')
  assert.equal(withLocator('[?]', '12'), '[?]12')
})

test('an id that is not in the library prints as [?]', () => {
  const refs = refsAB()
  const result = formatCitations(
    refs,
    numbering([{ ids: ['missing'] }, { ids: ['a', 'missing'] }, { ids: ['a'] }])
  )
  assert.equal(result.markers.missing, '[?]')
  assert.equal(result.markers['a,missing'], '[1,?]')
  assert.equal(result.markers.a, '[1]')
  // The missing id is never given a bibliography entry.
  assert.deepEqual(result.order, ['a'])
  assert.equal(result.entries.length, 1)
})

test('an empty citation cluster is [?] and produces no entry', () => {
  const result = formatCitations([], numbering([{ ids: [] }]))
  assert.equal(result.markers[''], '[?]')
  assert.deepEqual(result.entries, [])
})

test('numbers follow first appearance, not the order of references.json', () => {
  const refs = refsAB()
  const result = formatCitations(refs, numbering([{ ids: ['c'] }, { ids: ['a'] }, { ids: ['b'] }]))
  assert.deepEqual(result.order, ['c', 'a', 'b'])
  assert.deepEqual(result.entries.map((item) => `${item.label} ${item.text}`), [
    '[1] C[M]. 2020.',
    '[2] A[M]. 2020.',
    '[3] B[M]. 2020.'
  ])
})

test('a real document keeps one number per item and appends each node\'s own page', () => {
  const node = (type, attrs, content) => schema.nodes[type].create(attrs, content)
  const para = (children) => node('paragraph', null, children)
  const cite = (ids, locator = null) => node('citation', { ids, locator })
  const doc = node('doc', { lang: 'zh' }, [
    para([cite(['b'])]),
    para([cite(['a', 'b'], '12')]),
    para([cite(['b'], '15-17')])
  ])
  const refs = refsAB()
  const result = formatCitations(refs, numberDocument(doc))
  assert.deepEqual(result.order, ['b', 'a'])
  assert.equal(result.markers.b, '[1]')
  assert.equal(result.markers['a,b'], '[1,2]')
  // The same item cited with two different pages: each node decides its own.
  assert.equal(withLocator(result.markers.b, '12'), '[1]12')
  assert.equal(withLocator(result.markers.b, '15-17'), '[1]15-17')
})

test('uncited references are listed after the cited ones', () => {
  const refs = refsAB()
  const result = formatCitations(refs, numbering([{ ids: ['b'] }]), { uncited: [refs[0], refs[2]] })
  assert.deepEqual(result.order, ['b', 'a', 'c'])
  assert.deepEqual(result.entries.map((item) => item.label), ['[1]', '[2]', '[3]'])
})

test('a whole document matches the sample bibliography', () => {
  const refs = [
    reference('wang2018', 'article-journal', {
      author: [zhName('王', '磊'), zhName('赵', '敏')],
      title: '基于 ProseMirror 的学术写作系统设计与实现',
      'container-title': '软件学报',
      issued: { 'date-parts': [[2018]] },
      volume: '29',
      issue: '11',
      page: '3401-3412'
    }),
    reference('smith2019', 'book', {
      author: [enName('Smith', 'John A.'), enName('Glushko', 'Robert J.')],
      title: 'Document Engineering: Analyzing and Designing Documents',
      publisher: 'MIT Press',
      'publisher-place': 'Cambridge, MA',
      issued: { 'date-parts': [[2019]] },
      edition: '2'
    })
  ]
  assert.deepEqual(entries(refs), [
    '[1] 王磊, 赵敏. 基于 ProseMirror 的学术写作系统设计与实现[J]. 软件学报, 2018, 29(11): 3401-3412.',
    '[2] SMITH J A, GLUSHKO R J. Document Engineering: Analyzing and Designing Documents[M]. 2nd ed. Cambridge, MA: MIT Press, 2019.'
  ])
})

test('anchor and BibTeX keys stay safe for Word labels and LaTeX', () => {
  assert.equal(anchorName('paper-0123'), 'am_paper_0123')
  assert.equal(anchorName('li:2020/x'), 'am_li_2020_x')
  assert.equal(bibKey('paper-0123'), 'paper-0123')
  assert.equal(bibKey('li 2020/x'), 'li_2020_x')
})
