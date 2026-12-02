import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import { locateBibliography, parseReference, scanCitations } from '../../src/main/writing/import/docx/bibliography.ts'
import { importDocx } from '../../src/main/writing/import/docx/index.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')
const ASSETS = join(FIXTURES, 'assets')
const SPIKE = join(import.meta.dirname, '..', '..', 'experiments', 'docx-spike', 'fixtures')

function load(name) {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(
    readFileSync(join(FIXTURES, `references-${name === 'en-paper' ? 'en' : 'zh'}.json`), 'utf8')
  )
  return { ...parseManuscript(file, references), references }
}

function collect(node, matches, out = []) {
  if (matches(node)) out.push(node)
  for (const child of node.content ?? []) collect(child, matches, out)
  return out
}

/** All visible `<w:t>` text of a docx, in order — the re-export comparison. */
function documentText(data) {
  const xml = strFromU8(unzipSync(data)['word/document.xml'])
  return [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join('')
}

/** The author identity both sides share: full names vs. initials. */
function authorKeys(reference) {
  return (reference.author ?? []).map((name) => {
    if (name.literal) return name.literal
    const family = String(name.family ?? '')
    const given = String(name.given ?? '')
    if (/[\u3400-\u9fff]/.test(family + given)) return family + given
    const initials = given
      .split(/[\s.]+/)
      .filter(Boolean)
      .map((word) => word[0].toUpperCase())
      .join('')
    return `${family.toUpperCase()} ${initials}`.trim()
  })
}

function yearOf(reference) {
  return reference.issued?.['date-parts']?.[0]?.[0] ?? null
}

// ---------------------------------------------------------------------------
// Parsing one GB/T 7714 entry
// ---------------------------------------------------------------------------

test('GB/T journal articles: Chinese, full-width punctuation and a page range', () => {
  const { reference, label, partial } = parseReference(
    '[1] 李明，王芳．面向长文档的增量排版方法［J］．计算机学报，2020，43（2）：1-10．',
    9
  )
  assert.equal(label, 1)
  assert.equal(partial, false)
  assert.equal(reference.id, 'imported-1')
  assert.equal(reference.type, 'article-journal')
  assert.equal(reference.title, '面向长文档的增量排版方法')
  assert.deepEqual(authorKeys(reference), ['李明', '王芳'])
  assert.equal(reference['container-title'], '计算机学报')
  assert.equal(yearOf(reference), 2020)
  assert.equal(reference.volume, '43')
  assert.equal(reference.issue, '2')
  assert.equal(reference.page, '1-10')
})

test('GB/T journal articles: three or more Chinese authors use 等', () => {
  const { reference } = parseReference(
    '[2] 张三, 李四, 王五, 等. 古籍文字识别综述[J]. 中文信息学报, 2024, 38(2): 1-18.',
    2
  )
  assert.equal(reference.type, 'article-journal')
  // GB/T prints at most three names; 等 is the "and others" marker, not a name.
  assert.deepEqual(authorKeys(reference), ['张三', '李四', '王五'])
  assert.equal(reference.volume, '38')
  assert.equal(reference.issue, '2')
})

test('GB/T journal articles: English names and et al.', () => {
  const { reference } = parseReference(
    '[3] SMITH J A, GLUSHKO R J, et al. Document engineering[J]. Journal of Documentation, 2019, 75(3): 500-520.',
    3
  )
  assert.deepEqual(authorKeys(reference), ['SMITH JA', 'GLUSHKO RJ'])
  assert.equal(reference.title, 'Document engineering')
  assert.equal(reference['container-title'], 'Journal of Documentation')
  assert.equal(yearOf(reference), 2019)
  assert.equal(reference.volume, '75')
  assert.equal(reference.issue, '3')
  assert.equal(reference.page, '500-520')
})

test('GB/T books: place, publisher and cited page', () => {
  const { reference } = parseReference('[4] 王力. 汉语史稿[M]. 北京: 中华书局, 1980: 25.', 4)
  assert.equal(reference.type, 'book')
  assert.equal(reference.title, '汉语史稿')
  assert.equal(reference['publisher-place'], '北京')
  assert.equal(reference.publisher, '中华书局')
  assert.equal(yearOf(reference), 1980)
  assert.equal(reference.page, '25')
})

test('GB/T books: an edition before the publication block', () => {
  const { reference } = parseReference(
    '[5] SMITH J A. Document engineering[M]. 2nd ed. Cambridge, MA: MIT Press, 2019.',
    5
  )
  assert.equal(reference.type, 'book')
  assert.equal(reference.edition, '2')
  assert.equal(reference['publisher-place'], 'Cambridge, MA')
  assert.equal(reference.publisher, 'MIT Press')
})

test('GB/T conference papers: proceedings, publisher and pages', () => {
  const { reference } = parseReference(
    '[6] 李明. 结构化文档的排版[C]//中国计算机大会论文集. 北京: 清华大学出版社, 2021: 1-8.',
    6
  )
  assert.equal(reference.type, 'paper-conference')
  assert.equal(reference['container-title'], '中国计算机大会论文集')
  assert.equal(reference['publisher-place'], '北京')
  assert.equal(reference.publisher, '清华大学出版社')
  assert.equal(reference.page, '1-8')
})

test('GB/T conference papers: no publisher, only the year', () => {
  const { reference } = parseReference('[7] CHEN L. Real-time editing[C]//ICDAR. 2022: 112-121.', 7)
  assert.equal(reference.type, 'paper-conference')
  assert.equal(reference['container-title'], 'ICDAR')
  assert.equal(yearOf(reference), 2022)
  assert.equal(reference.page, '112-121')
  assert.equal(reference.publisher, undefined)
})

test('GB/T theses: Chinese and English', () => {
  const zh = parseReference('[8] 张伟. 结构化文档的语义建模研究[D]. 北京: 清华大学, 2021.', 8).reference
  assert.equal(zh.type, 'thesis')
  assert.equal(zh['publisher-place'], '北京')
  assert.equal(zh.publisher, '清华大学')

  const en = parseReference('[9] LI M. Semantic modelling of structured documents[D]. Beijing: Tsinghua University, 2021.', 9).reference
  assert.equal(en.type, 'thesis')
  assert.deepEqual(authorKeys(en), ['LI M'])
  assert.equal(en.publisher, 'Tsinghua University')
})

test('GB/T reports: an optional report number', () => {
  const withNumber = parseReference(
    '[10] World Bank. World development report: R-2020[R]. Washington: World Bank, 2020.',
    10
  ).reference
  assert.equal(withNumber.type, 'report')
  assert.equal(withNumber.title, 'World development report')
  assert.equal(withNumber.number, 'R-2020')
  assert.equal(withNumber.publisher, 'World Bank')

  const plain = parseReference(
    '[11] 国家统计局. 2020年国民经济和社会发展统计公报[R]. 北京: 中国统计出版社, 2021.',
    11
  ).reference
  assert.equal(plain.type, 'report')
  assert.equal(plain.title, '2020年国民经济和社会发展统计公报')
  assert.equal(plain.number, undefined)
})

test('GB/T standards: Chinese and English', () => {
  const en = parseReference(
    '[13] ISO. Information and documentation - presentation of standards: ISO 690-2010[S]. Geneva: ISO, 2010.',
    13
  ).reference
  assert.equal(en.type, 'standard')
  assert.equal(en.number, 'ISO 690-2010')
  assert.equal(en['publisher-place'], 'Geneva')
  assert.equal(en.publisher, 'ISO')

  const zh = parseReference(
    '[12] 全国信息与文献标准化技术委员会. 信息与文献 参考文献著录规则: GB/T 7714—2015[S]. 北京: 中国标准出版社, 2015.',
    12
  ).reference
  assert.equal(zh.type, 'standard')
  assert.equal(zh.title, '信息与文献 参考文献著录规则')
  assert.equal(zh.number, 'GB/T 7714—2015')
  assert.equal(zh.publisher, '中国标准出版社')
})

test('GB/T patents: patent number and date', () => {
  const zh = parseReference('[13] 张三. 一种排版方法: CN123456A[P]. 2020-01-01.', 13).reference
  assert.equal(zh.type, 'patent')
  assert.equal(zh.title, '一种排版方法')
  assert.equal(zh.number, 'CN123456A')
  assert.deepEqual(yearOf(zh), 2020)

  const en = parseReference('[14] SMITH J. A typesetting method: US1234567A[P]. 2019-05-06.', 14).reference
  assert.equal(en.type, 'patent')
  assert.equal(en.number, 'US1234567A')
  assert.deepEqual(en.issued['date-parts'][0], [2019, 5, 6])
})

test('GB/T online resources: update date, access date, URL and DOI', () => {
  const { reference } = parseReference(
    '[15] 李明. 结构化写作[EB/OL]. (2022-01-01)[2023-05-06]. https://example.com/a. DOI:10.1234/abc.',
    15
  )
  assert.equal(reference.type, 'webpage')
  assert.equal(reference.medium, 'OL')
  assert.equal(reference.URL, 'https://example.com/a')
  assert.equal(reference.DOI, '10.1234/abc')
  assert.deepEqual(reference.issued['date-parts'][0], [2022, 1, 1])
  assert.deepEqual(reference.accessed['date-parts'][0], [2023, 5, 6])
})

test('an online resource with only an access date', () => {
  const { reference } = parseReference(
    '[17] WHO. Health data[EB/OL]. [2023-05-06]. https://who.int/data.',
    17
  )
  assert.equal(reference.type, 'webpage')
  assert.equal(reference.URL, 'https://who.int/data')
  assert.deepEqual(reference.accessed['date-parts'][0], [2023, 5, 6])
  assert.equal(reference.issued, undefined)
})

test('an entry missing its year still yields the volume and issue', () => {
  const { reference } = parseReference('[18] 李明. 一种方法[J]. 某刊, 43(2): 1-2.', 18)
  assert.equal(reference.type, 'article-journal')
  assert.equal(reference['container-title'], '某刊')
  assert.equal(reference.volume, '43')
  assert.equal(reference.issue, '2')
  assert.equal(reference.page, '1-2')
  assert.equal(reference.issued, undefined)
})

test('an entry without a type marker is kept whole, with the original in note', () => {
  const { reference, partial, label } = parseReference(
    '[16] 李明. 一篇没有类型标识的文章. 某刊, 2020.',
    16
  )
  assert.equal(partial, true)
  assert.equal(label, 16)
  assert.equal(reference.type, 'document')
  assert.equal(reference.title, '李明. 一篇没有类型标识的文章. 某刊, 2020.')
  assert.equal(reference.note, '[16] 李明. 一篇没有类型标识的文章. 某刊, 2020.')
})

test('APA entries are recognised as a best effort', () => {
  const journal = parseReference(
    'Smith, J. A., & Glushko, R. J. (2019). Document engineering. Journal of Documentation, 75(3), 500-520.',
    1
  )
  assert.equal(journal.partial, true)
  assert.equal(journal.reference.type, 'article-journal')
  assert.equal(journal.reference.title, 'Document engineering')
  assert.deepEqual(authorKeys(journal.reference), ['SMITH JA', 'GLUSHKO RJ'])
  assert.equal(journal.reference['container-title'], 'Journal of Documentation')
  assert.equal(journal.reference.volume, '75')
  assert.equal(journal.reference.page, '500-520')
  assert.equal(yearOf(journal.reference), 2019)

  const book = parseReference('World Health Organization. (2020). Global report on health. WHO Press.', 2)
  assert.equal(book.reference.type, 'book')
  assert.equal(book.reference.title, 'Global report on health')
  assert.equal(book.reference.publisher, 'WHO Press')
  assert.equal(book.partial, true)
})

test('an unnumbered entry takes the fallback number', () => {
  const { reference, label } = parseReference(
    '王磊, 赵敏. 基于 ProseMirror 的学术写作系统设计与实现[J]. 软件学报, 2018, 29(11): 3401-3412.',
    7
  )
  assert.equal(label, null)
  assert.equal(reference.id, 'imported-7')
  assert.equal(reference.type, 'article-journal')
})

// ---------------------------------------------------------------------------
// Finding the section
// ---------------------------------------------------------------------------

const line = (text, kind = 'body') => ({ text, kind })

test('the reference list is found after its heading, and stops at the next heading', () => {
  assert.deepEqual(
    locateBibliography([
      line('5 参考文献', 'heading'),
      line('[1] 李明. 题名[J]. 刊名, 2020.'),
      line('[2] 王芳. 题名[J]. 刊名, 2021.'),
      line('附录', 'heading'),
      line('正文')
    ]),
    [1, 2]
  )
  assert.deepEqual(
    locateBibliography([line('Bibliography', 'heading'), line('[1] A'), line('致谢', 'heading')]),
    [1]
  )
  assert.deepEqual(
    locateBibliography([line('主要参考文献', 'heading'), line('[1] A'), line('[2] B')]),
    [1, 2]
  )
})

test('Bibliography-styled paragraphs count even without a heading', () => {
  assert.deepEqual(locateBibliography([line('[1] A', 'bibliography'), line('正文')]), [0])
})

test('a run of at least two [n] paragraphs is a list; a single one is not', () => {
  assert.deepEqual(locateBibliography([line('[1] A'), line('[2] B')]), [0, 1])
  assert.deepEqual(locateBibliography([line('[1] A'), line('正文')]), [])
})

// ---------------------------------------------------------------------------
// In-text markers
// ---------------------------------------------------------------------------

const resolve = (number) => (number <= 4 ? `imported-${number}` : undefined)

test('citations: single, multiple, ranges, Chinese brackets and page locators', () => {
  assert.deepEqual(scanCitations('见[1]。', resolve).parts, [
    { kind: 'text', text: '见' },
    { kind: 'citation', ids: ['imported-1'], locator: null },
    { kind: 'text', text: '。' }
  ])
  assert.deepEqual(scanCitations('[1,3]', resolve).parts, [
    { kind: 'citation', ids: ['imported-1', 'imported-3'], locator: null }
  ])
  assert.deepEqual(scanCitations('[2-4]', resolve).parts, [
    { kind: 'citation', ids: ['imported-2', 'imported-3', 'imported-4'], locator: null }
  ])
  assert.deepEqual(scanCitations('带页码[1]12，后文', resolve).parts, [
    { kind: 'text', text: '带页码' },
    { kind: 'citation', ids: ['imported-1'], locator: '12' },
    { kind: 'text', text: '，后文' }
  ])
  assert.deepEqual(scanCitations('【1】', resolve).parts, [
    { kind: 'citation', ids: ['imported-1'], locator: null }
  ])
})

test('unresolved numbers stay text and are counted; a bracketed year is not a miss', () => {
  assert.deepEqual(scanCitations('[9]', resolve), {
    parts: [{ kind: 'text', text: '[9]' }],
    converted: 0,
    missed: 1
  })
  assert.deepEqual(scanCitations('[1,9]', resolve), {
    parts: [{ kind: 'text', text: '[1,9]' }],
    converted: 0,
    missed: 1
  })
  assert.deepEqual(scanCitations('[2020]', resolve), {
    parts: [{ kind: 'text', text: '[2020]' }],
    converted: 0,
    missed: 0
  })
})

// ---------------------------------------------------------------------------
// Roundtrip: export → import → export
// ---------------------------------------------------------------------------

for (const name of ['zh-proposal', 'en-paper', 'stress']) {
  test(`roundtrip ${name}: citations and references come back, and re-export is unchanged`, async () => {
    const { doc, references } = load(name)
    const first = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: name })
    const imported = await importDocx(first.data)
    const source = doc.toJSON()
    const importedDoc = imported.manuscript.doc.toJSON()

    // The list itself: one item per printed entry, ids numbered as printed.
    const cited = new Set(collect(source, (node) => node.type === 'citation').flatMap((node) => node.attrs.ids))
    assert.equal(imported.manuscript.references.length, cited.size)
    assert.deepEqual(
      imported.manuscript.references.map((reference) => reference.id),
      [...Array(cited.size)].map((_, index) => `imported-${index + 1}`)
    )

    // Every citation node: same occurrence order, same titles, same locator.
    const sourceRefs = new Map(references.map((reference) => [reference.id, reference]))
    const importedRefs = new Map(imported.manuscript.references.map((reference) => [reference.id, reference]))
    const citationsOf = (json, refs) =>
      collect(json, (node) => node.type === 'citation').map((node) => ({
        titles: node.attrs.ids.map((id) => refs.get(id)?.title),
        locator: node.attrs.locator
      }))
    assert.deepEqual(citationsOf(importedDoc, importedRefs), citationsOf(source, sourceRefs))
    for (const node of collect(importedDoc, (item) => item.type === 'citation')) {
      for (const id of node.attrs.ids) assert.ok(importedRefs.has(id), `citation id ${id} resolves`)
    }

    // Each recovered item keeps the source's title, type, year and authors.
    const byTitle = new Map(references.map((reference) => [reference.title.toLowerCase(), reference]))
    for (const entry of imported.manuscript.references) {
      const original = byTitle.get(String(entry.title).toLowerCase())
      assert.ok(original, `source item for ${entry.title}`)
      assert.equal(entry.type, original.type)
      assert.equal(yearOf(entry), yearOf(original))
      assert.deepEqual(authorKeys(entry), authorKeys(original))
    }

    assert.ok(
      imported.warnings.some(
        (warning) => warning === `恢复了 ${cited.size} 条参考文献、${citationsOf(source, sourceRefs).length} 处引用`
      ),
      imported.warnings.join('; ')
    )

    // Export again with the recovered items; the Word text has to match the
    // first export, bibliography included.
    const dir = mkdtempSync(join(tmpdir(), 'aside-bibliography-'))
    try {
      for (const asset of imported.assets) {
        writeFileSync(join(dir, asset.src.replace(/^assets\//, '')), asset.data)
      }
      const second = await buildDocx({
        doc: imported.manuscript.doc,
        references: imported.manuscript.references,
        assetsDir: dir,
        baseName: name
      })
      // A table of contents is a field, and the importer drops it (`目录` cannot
      // be read back as a node), so the reference text is the same document
      // without its list. Everything else — body, numbers, bibliography — has
      // to match word for word.
      const source = doc.toJSON()
      source.content = source.content.filter((node) => node.type !== 'toc')
      const withoutToc = await buildDocx({
        doc: manuscriptSchema.nodeFromJSON(source),
        references,
        assetsDir: ASSETS,
        baseName: name
      })
      assert.equal(documentText(second.data), documentText(withoutToc.data))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test('a hand-written document: entries leave the body, markers become citations', async () => {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const paragraph = (text, outline = null) =>
    `<w:p>${outline === null ? '' : `<w:pPr><w:outlineLvl w:val="${outline}"/></w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`
  const body = [
    paragraph('正文【1】与[2]7，另有[9]。'),
    paragraph('参考文献', 0),
    paragraph('[1] 李明. 题名一[J]. 某刊, 2020, 1(2): 3-4.'),
    paragraph('[2] 王芳. 题名二[M]. 北京: 出版社, 2021.'),
    paragraph('[3] 王五. 一篇没有标识的文章. 某刊, 2020.')
  ].join('')
  const docx = zipSync({
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`
    )
  })

  const result = await importDocx(docx)
  const json = result.manuscript.doc.toJSON()
  assert.equal(result.manuscript.references.length, 3)
  assert.deepEqual(
    result.manuscript.references.map((reference) => reference.title),
    ['题名一', '题名二', '王五. 一篇没有标识的文章. 某刊, 2020.']
  )
  assert.equal(result.manuscript.references[2].type, 'document')
  assert.match(String(result.manuscript.references[2].note), /一篇没有标识的文章/)

  const citations = collect(json, (node) => node.type === 'citation')
  assert.deepEqual(
    citations.map((node) => ({ ids: node.attrs.ids, locator: node.attrs.locator })),
    [
      { ids: ['imported-1'], locator: null },
      { ids: ['imported-2'], locator: '7' }
    ]
  )
  const text = collect(json, (node) => node.type === 'text').map((node) => node.text).join('')
  assert.match(text, /正文与，另有\[9\]。/, 'the unmatched marker stays text')
  assert.doesNotMatch(text, /题名一|题名二|一篇没有标识的文章/, 'the entry paragraphs leave the body')

  assert.ok(result.warnings.includes('恢复了 3 条参考文献、2 处引用'), result.warnings.join('; '))
  assert.ok(
    result.warnings.includes('1 条参考文献未能完整解析，原文保存在备注里'),
    result.warnings.join('; ')
  )
  assert.ok(
    result.warnings.includes('1 处引用编号未能对应到参考文献，已保留原文字'),
    result.warnings.join('; ')
  )
})

test('the spike thesis recovers its three references', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'thesis.docx'))))
  assert.equal(result.manuscript.references.length, 3)
  assert.deepEqual(
    result.manuscript.references.map((reference) => reference.title),
    ['古籍文字识别综述', 'Layout-aware recognition for historical documents', '基于 Transformer 的竖排文本识别']
  )
  assert.ok(result.warnings.includes('恢复了 3 条参考文献、0 处引用'), result.warnings.join('; '))
})
