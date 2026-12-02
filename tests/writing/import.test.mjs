import assert from 'node:assert/strict'
import test from 'node:test'

import { parseAuthorLines, parseBibTeX, parseRis } from '../../src/shared/writing/citations/import.ts'
import { paperToReference } from '../../src/shared/writing/citations/fromPaper.ts'

function bib(body) {
  return parseBibTeX(body)
}

function ris(body) {
  return parseRis(body)
}

function first(items) {
  assert.equal(items.length, 1)
  return items[0]
}

// ---------------------------------------------------------------------------
// BibTeX fields
// ---------------------------------------------------------------------------

test('a Chinese journal article maps every common field', () => {
  const ref = first(
    bib(`
      @article{li2020,
        author = {李明 and 王芳},
        title = {面向长文档的增量排版方法},
        journal = {计算机学报},
        year = {2020},
        volume = {43},
        number = {2},
        pages = {1--10},
        doi = {10.11897/SP.J.1016.2020.00001}
      }
    `)
  )
  assert.deepEqual(ref, {
    id: 'li2020',
    type: 'article-journal',
    title: '面向长文档的增量排版方法',
    author: [{ family: '李明' }, { family: '王芳' }],
    'container-title': '计算机学报',
    volume: '43',
    issue: '2',
    page: '1-10',
    issued: { 'date-parts': [[2020]] },
    DOI: '10.11897/SP.J.1016.2020.00001'
  })
})

test('Last, First names, braces in the title, publisher and edition', () => {
  const ref = first(
    bib(`
      @book{smith2019,
        author = {Smith, John A. and Glushko, Robert J.},
        title = {Document Engineering: {Analyzing} and Designing Documents},
        publisher = {MIT Press},
        address = {Cambridge, MA},
        year = 2019,
        edition = {2}
      }
    `)
  )
  assert.deepEqual(ref, {
    id: 'smith2019',
    type: 'book',
    title: 'Document Engineering: Analyzing and Designing Documents',
    author: [
      { family: 'Smith', given: 'John A.' },
      { family: 'Glushko', given: 'Robert J.' }
    ],
    publisher: 'MIT Press',
    'publisher-place': 'Cambridge, MA',
    edition: '2',
    issued: { 'date-parts': [[2019]] }
  })
})

test('Chinese names separated by commas are two authors, not family and given name', () => {
  const ref = first(bib('@article{zh, author = {李明, 王芳}, title = {T}, year = {2020}}'))
  assert.deepEqual(ref.author, [{ family: '李明' }, { family: '王芳' }])
})

test('an "and" inside braces does not split the author', () => {
  const ref = first(bib('@book{bn, author = {{Barnes and Noble}}, title = {T}}'))
  assert.deepEqual(ref.author, [{ literal: 'Barnes and Noble' }])
})

test('a name wrapped in braces is a corporate author, not a surname', () => {
  const ref = first(
    bib(`
      @techreport{who1970,
        author = {{World Health Organization}},
        title = {Factors regulating the immune response},
        institution = {WHO},
        address = {Geneva},
        year = {1970}
      }
    `)
  )
  assert.deepEqual(ref.author, [{ literal: 'World Health Organization' }])
  assert.equal(ref.type, 'report')
  assert.equal(ref.publisher, 'WHO')
  assert.equal(ref['publisher-place'], 'Geneva')
})

test('braces protect case in a title but are not printed', () => {
  const ref = first(bib('@misc{p, title = {A {MIT} {ProseMirror} note}}'))
  assert.equal(ref.title, 'A MIT ProseMirror note')
})

test('LaTeX accents and escaped characters become plain Unicode', () => {
  const ref = first(
    bib(String.raw`
      @article{accent,
        author = {M{\"u}ller, J{\"o}rg and \v{S}koda, Jan},
        title = {Caf\'e \& {M}etropolis},
        journal = {Journal},
        year = {2020}
      }
    `)
  )
  assert.deepEqual(ref.author, [
    { family: 'Müller', given: 'Jörg' },
    { family: 'Škoda', given: 'Jan' }
  ])
  assert.equal(ref.title, 'Café & Metropolis')
})

test('@string macros and # concatenation are resolved', () => {
  const ref = first(
    bib(`
      @string{jcs = "计算机学报"}
      @article{macro,
        author = {李明},
        title = {题名},
        journal = jcs # "（增刊）",
        year = {2020}
      }
    `)
  )
  assert.equal(ref['container-title'], '计算机学报（增刊）')
})

test('months are numbers and day completes the date', () => {
  const ref = first(bib('@misc{d, title = {T}, year = {2020}, month = jan, day = {3}}'))
  assert.deepEqual(ref.issued, { 'date-parts': [[2020, 1, 3]] })
})

test('parenthesised entries are accepted like braced ones', () => {
  const ref = first(bib('@article(key, title = {X}, year = {2020})'))
  assert.equal(ref.id, 'key')
  assert.equal(ref.title, 'X')
})

// ---------------------------------------------------------------------------
// BibTeX types
// ---------------------------------------------------------------------------

test('BibTeX entry types map to the CSL types the formatter knows', () => {
  const cases = [
    ['article', 'article-journal'],
    ['book', 'book'],
    ['incollection', 'chapter'],
    ['inproceedings', 'paper-conference'],
    ['phdthesis', 'thesis'],
    ['techreport', 'report'],
    ['standard', 'standard'],
    ['patent', 'patent'],
    ['online', 'webpage']
  ]
  for (const [type, expected] of cases) {
    const ref = first(bib(`@${type}{k, title = {T}}`))
    assert.equal(ref.type, expected, type)
  }
})

test('inproceedings uses booktitle as the container and the report number stays a number', () => {
  const conf = first(
    bib(`
      @inproceedings{chen2022,
        author = {Chen, Lei},
        title = {Real-time collaborative editing},
        booktitle = {Proceedings of DocEng},
        publisher = {ACM},
        address = {New York},
        year = {2022},
        pages = {112--121}
      }
    `)
  )
  assert.equal(conf.type, 'paper-conference')
  assert.equal(conf['container-title'], 'Proceedings of DocEng')
  assert.equal(conf.page, '112-121')

  const report = first(
    bib('@techreport{r, author = {冯西桥}, title = {LBB分析}, institution = {清华大学}, number = {43}, year = {1997}}')
  )
  assert.equal(report.type, 'report')
  assert.equal(report.number, '43')
})

test('a thesis keeps its school, place and genre', () => {
  const ref = first(
    bib(`
      @phdthesis{zhang2021,
        author = {张伟},
        title = {结构化文档的语义建模研究},
        school = {清华大学},
        address = {北京},
        year = {2021},
        type = {博士学位论文}
      }
    `)
  )
  assert.equal(ref.type, 'thesis')
  assert.equal(ref.publisher, '清华大学')
  assert.equal(ref['publisher-place'], '北京')
  assert.equal(ref.genre, '博士学位论文')
})

test('a misc entry with an arXiv eprint becomes a preprint with a URL', () => {
  const ref = first(
    bib(String.raw`
      @misc{vaswani2017,
        author = {Vaswani, Ashish and Shazeer, Noam},
        title = {Attention is all you need},
        year = {2017},
        eprint = {1706.03762},
        archivePrefix = {arXiv},
        urldate = {2020-02-03}
      }
    `)
  )
  assert.equal(ref.type, 'article')
  assert.equal(ref.URL, 'https://arxiv.org/abs/1706.03762')
  assert.deepEqual(ref.accessed, { 'date-parts': [[2020, 2, 3]] })
})

test('a URL keeps its tildes and escapes, unlike a title', () => {
  const ref = first(bib('@online{u, title = {T}, url = {https://example.org/~smith/a_b%20c}}'))
  assert.equal(ref.URL, 'https://example.org/~smith/a_b%20c')
})

test('an online entry keeps its URL and access date', () => {
  const ref = first(
    bib(`
      @online{web2001,
        author = {萧钰},
        title = {出版业信息化迈入快车道},
        year = {2001},
        url = {https://example.org/a},
        urldate = {2002-04-15}
      }
    `)
  )
  assert.equal(ref.type, 'webpage')
  assert.equal(ref.URL, 'https://example.org/a')
  assert.deepEqual(ref.accessed, { 'date-parts': [[2002, 4, 15]] })
})

// ---------------------------------------------------------------------------
// BibTeX robustness
// ---------------------------------------------------------------------------

test('comments, @comment and @preamble are skipped', () => {
  const refs = bib(`
    % this is a comment
    @comment{not an entry}
    @preamble{"\\newcommand{\\noop}[1]{}"}
    @article{real, title = {T}, year = {2020}}
  `)
  assert.equal(refs.length, 1)
  assert.equal(refs[0].id, 'real')
})

test('an entry with only a title imports, with no empty fields', () => {
  const ref = first(bib('@book{only, title = {Just a title}}'))
  assert.deepEqual(ref, { id: 'only', type: 'book', title: 'Just a title' })
})

test('the same key twice gets distinct ids, in file order', () => {
  const refs = bib('@book{k, title = {One}}\n@book{k, title = {Two}}')
  assert.deepEqual(
    refs.map((ref) => ref.id),
    ['k', 'k-2']
  )
})

test('garbage never throws; unparseable input yields an empty list', () => {
  for (const text of ['', 'just some text', '@', '@article{{{', '@article{key, title = "unclosed']) {
    assert.doesNotThrow(() => parseBibTeX(text), text)
  }
  assert.deepEqual(parseBibTeX('just some text'), [])
})

// ---------------------------------------------------------------------------
// RIS
// ---------------------------------------------------------------------------

test('a RIS journal article maps the tags a reference manager exports', () => {
  const ref = first(
    ris(`
TY  - JOUR
ID  - li2020
AU  - 李明
AU  - 王芳
TI  - 面向长文档的增量排版方法
JO  - 计算机学报
PY  - 2020
VL  - 43
IS  - 2
SP  - 1
EP  - 10
DO  - 10.11897/SP.J.1016.2020.00001
ER  -
`)
  )
  assert.deepEqual(ref, {
    id: 'li2020',
    type: 'article-journal',
    title: '面向长文档的增量排版方法',
    author: [{ family: '李明' }, { family: '王芳' }],
    'container-title': '计算机学报',
    volume: '43',
    issue: '2',
    DOI: '10.11897/SP.J.1016.2020.00001',
    issued: { 'date-parts': [[2020]] },
    page: '1-10'
  })
})

test('a RIS conference paper uses BT and keeps a full date', () => {
  const ref = first(
    ris(`
TY  - CONF
AU  - Chen, Lei
TI  - Real-time collaborative editing
BT  - Proceedings of DocEng
PB  - ACM
CY  - New York
PY  - 2022/08/15/
SP  - 112
EP  - 121
ER  -
`)
  )
  assert.equal(ref.type, 'paper-conference')
  assert.equal(ref['container-title'], 'Proceedings of DocEng')
  assert.equal(ref['publisher-place'], 'New York')
  assert.deepEqual(ref.issued, { 'date-parts': [[2022, 8, 15]] })
  assert.equal(ref.page, '112-121')
})

test('RIS types map to CSL types', () => {
  const cases = [
    ['BOOK', 'book'],
    ['CHAP', 'chapter'],
    ['THES', 'thesis'],
    ['RPRT', 'report'],
    ['STD', 'standard'],
    ['PAT', 'patent'],
    ['ELEC', 'webpage'],
    ['UNPB', 'article'],
    ['GEN', 'document'],
    ['DATA', 'dataset'],
    ['COMP', 'software']
  ]
  for (const [type, expected] of cases) {
    const ref = first(ris(`TY  - ${type}\nTI  - T\nER  -\n`))
    assert.equal(ref.type, expected, type)
  }
  const missing = first(ris('TI  - T\nER  -\n'))
  assert.equal(missing.type, 'document')
})

test('a RIS record without ID gets a stable author-year id', () => {
  const ref = first(ris('TY  - JOUR\nAU  - Smith, John\nTI  - T\nPY  - 2020\nER  -\n'))
  assert.equal(ref.id, 'smith2020')
})

test('two records with the same author and year get distinct ids', () => {
  const refs = ris(
    'TY  - JOUR\nAU  - Smith, John\nTI  - One\nPY  - 2020\nER  -\n' +
      'TY  - JOUR\nAU  - Smith, John\nTI  - Two\nPY  - 2020\nER  -\n'
  )
  assert.deepEqual(
    refs.map((ref) => ref.id),
    ['smith2020', 'smith2020-2']
  )
})

test('a continuation line belongs to the previous tag', () => {
  const ref = first(ris('TY  - JOUR\nTI  - A very long\n      title\nPY  - 2020\nER  -\n'))
  assert.equal(ref.title, 'A very long title')
})

test('a byte-order mark before TY does not hide the first record', () => {
  const ref = first(ris('\uFEFFTY  - JOUR\nTI  - T\nER  -\n'))
  assert.equal(ref.type, 'article-journal')
})

test('the last record is read even without ER', () => {
  const refs = ris('TY  - JOUR\nTI  - T\nPY  - 2020\n')
  assert.equal(refs.length, 1)
  assert.equal(refs[0].title, 'T')
})

test('RIS junk never throws', () => {
  for (const text of ['', 'not a ris file', 'TY  - JOUR\n', 'ER  -\nER  -\n']) {
    assert.doesNotThrow(() => parseRis(text), text)
  }
  assert.deepEqual(parseRis('not a ris file'), [])
})

// ---------------------------------------------------------------------------
// Author lines and the paper library
// ---------------------------------------------------------------------------

test('author lines split one-per-line, with full names, family-first names and Chinese lists', () => {
  assert.deepEqual(parseAuthorLines(['Ada Lovelace', 'Smith, John']), [
    { family: 'Lovelace', given: 'Ada' },
    { family: 'Smith', given: 'John' }
  ])
  assert.deepEqual(parseAuthorLines(['张三, 李四']), [{ family: '张三' }, { family: '李四' }])
  assert.deepEqual(parseAuthorLines(['John Smith1, Jane Doe2']), [
    { family: 'Smith', given: 'John' },
    { family: 'Doe', given: 'Jane' }
  ])
  assert.deepEqual(parseAuthorLines(['World Health Organization']), [
    { literal: 'World Health Organization' }
  ])
  assert.deepEqual(parseAuthorLines(['Ada Lovelace and Alan Turing']), [
    { family: 'Lovelace', given: 'Ada' },
    { family: 'Turing', given: 'Alan' }
  ])
  assert.deepEqual(parseAuthorLines(['Smith, John, Jr.']), [
    { family: 'Smith', given: 'John', suffix: 'Jr.' }
  ])
  assert.deepEqual(parseAuthorLines(['李, 明']), [{ family: '李', given: '明' }])
  assert.deepEqual(parseAuthorLines([]), [])
})

test('a paper in the library becomes a reference with a stable id', () => {
  const meta = {
    id: '0123456789abcdef',
    title: 'A Paper',
    authors: ['Ada Lovelace', 'Alan Turing'],
    year: 1950,
    status: 'ready',
    projectIds: [],
    addedAt: 1
  }
  const ref = paperToReference(meta)
  assert.deepEqual(ref, {
    id: 'paper-0123456789abcdef',
    type: 'article-journal',
    title: 'A Paper',
    author: [
      { family: 'Lovelace', given: 'Ada' },
      { family: 'Turing', given: 'Alan' }
    ],
    issued: { 'date-parts': [[1950]] }
  })
  // The id is derived from the paper, not from the title or insertion order.
  assert.equal(paperToReference(meta).id, ref.id)
})

test('a library author line with affiliation marks becomes plain names', () => {
  // What MinerU writes for a real author row: each name carries the
  // superscript the PDF used for its affiliation. A reference's author is a
  // name — GB/T prints it, and an exported .docx or .tex has no <sup> to put it
  // in — so the marks are gone from the CSL item itself.
  const ref = paperToReference({
    id: 'fedcba9876543210',
    title: 'Advancing Image Super-resolution Techniques in Remote Sensing',
    authors: [
      'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Yimin Liu<sup>a,∗</sup>, Zhen Yang<sup>a</sup>'
    ],
    year: 2024,
    status: 'ready',
    projectIds: [],
    addedAt: 0
  })
  assert.deepEqual(ref.author, [
    { family: 'Qi', given: 'Yunliang' },
    { family: 'Lou', given: 'Meng' },
    { family: 'Liu', given: 'Yimin' },
    { family: 'Yang', given: 'Zhen' }
  ])
  assert.equal(JSON.stringify(ref).includes('<sup>'), false, '引用里没有 HTML')
  assert.equal(JSON.stringify(ref).includes('∗'), false, '引用里没有 U+2217')

  // A Chinese author with an affiliation number comes through whole.
  const zh = paperToReference({
    id: '0000000000000001',
    title: '中文标题',
    authors: ['张三<sup>1</sup>', '李 明†'],
    year: 2020,
    status: 'ready',
    projectIds: [],
    addedAt: 0
  })
  assert.deepEqual(zh.author, [{ family: '张三' }, { family: '李 明' }])
})

test('a paper without authors keeps only the title; a missing title falls back to its file name', () => {
  const noAuthors = paperToReference({
    id: 'a',
    title: 'Only a title',
    authors: [],
    year: null,
    status: 'ready',
    projectIds: [],
    addedAt: 0
  })
  assert.equal('author' in noAuthors, false)
  assert.equal('issued' in noAuthors, false)
  assert.equal(noAuthors.title, 'Only a title')

  const fileName = paperToReference({
    id: 'b',
    title: '',
    fileName: 'pipeline.pdf',
    authors: [],
    year: 2020,
    status: 'parsing',
    projectIds: [],
    addedAt: 0
  })
  assert.equal(fileName.title, 'pipeline')
  assert.equal(fileName.id, 'paper-b')
})
