import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import { importDocx } from '../../src/main/writing/import/docx/index.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'

const ASSETS = join(import.meta.dirname, '..', 'fixtures', 'writing', 'assets')

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math'

function documentXml(body) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W_NS}" xmlns:m="${M_NS}"><w:body>${body}</w:body></w:document>`
}

function packageOf(parts) {
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])))
}

function stylesXml(styles) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W_NS}">${styles}</w:styles>`
}

function paragraph(text, style) {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''
  return `<w:p>${pPr}<w:r><w:t>${text}</w:t></w:r></w:p>`
}

/** Import a hand-written body; `styles` is optional, as in a minimal package. */
async function importBody(body, styles) {
  const parts = { 'word/document.xml': documentXml(body) }
  if (styles) parts['word/styles.xml'] = stylesXml(styles)
  return importDocx(packageOf(parts))
}

/** Walk the JSON tree in document order, collecting nodes that match. */
function collect(node, matches, out = []) {
  if (matches(node)) out.push(node)
  for (const child of node.content ?? []) collect(child, matches, out)
  return out
}

/** The visible text of a node (leaves such as `toc` have none). */
function textOf(node) {
  if (node.type === 'text') return node.text
  return (node.content ?? []).map(textOf).join('')
}

const headings = (json) => collect(json, (node) => node.type === 'heading')
const types = (json) => (json.content ?? []).map((node) => node.type)

function tableCells(json) {
  const table = collect(json, (node) => node.type === 'table')[0]
  assert.ok(table, 'the body holds a table')
  return (table.content ?? []).map((row) =>
    (row.content ?? []).map((cell) => ({
      colspan: cell.attrs.colspan,
      rowspan: cell.attrs.rowspan,
      text: textOf(cell)
    }))
  )
}

const linkOf = (json, text) =>
  collect(json, (node) => node.type === 'text' && node.text === text)
    .flatMap((node) => node.marks ?? [])
    .find((mark) => mark.type === 'link')

const exported = async (doc, baseName, options) => {
  const built = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName }, options)
  return { built, part: (name) => strFromU8(unzipSync(built.data)[name]) }
}

function manuscriptOf(content, attrs = {}) {
  return parseManuscript(
    { schemaVersion: 1, doc: { type: 'doc', attrs: { lang: 'zh', headingNumbering: true, ...attrs }, content } },
    []
  )
}

// ---------------------------------------------------------------------------
// #1 `w:hMerge`, Word's old horizontal merge
// ---------------------------------------------------------------------------

test('hMerge restart/continue reads as one cell spanning the columns it covers', async () => {
  const body = `<w:tbl>
    <w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>
    <w:tr>
      <w:tc><w:tcPr><w:hMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>合并两列</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:hMerge/></w:tcPr><w:p/></w:tc>
      <w:tc><w:p><w:r><w:t>丙</w:t></w:r></w:p></w:tc>
    </w:tr>
  </w:tbl>`
  const result = await importBody(body)
  assert.deepEqual(tableCells(result.manuscript.doc.toJSON()), [
    [
      { colspan: 2, rowspan: 1, text: '合并两列' },
      { colspan: 1, rowspan: 1, text: '丙' }
    ]
  ])
})

test('hMerge and vMerge together read as one block covering both directions', async () => {
  const body = `<w:tbl>
    <w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>
    <w:tr>
      <w:tc><w:tcPr><w:hMerge w:val="restart"/><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>合并块</w:t></w:r></w:p></w:tc>
      <w:tc><w:tcPr><w:hMerge/><w:vMerge w:val="restart"/></w:tcPr><w:p/></w:tc>
      <w:tc><w:p><w:r><w:t>丙</w:t></w:r></w:p></w:tc>
    </w:tr>
    <w:tr>
      <w:tc><w:tcPr><w:hMerge w:val="restart"/><w:vMerge/></w:tcPr><w:p/></w:tc>
      <w:tc><w:tcPr><w:hMerge/><w:vMerge/></w:tcPr><w:p/></w:tc>
      <w:tc><w:p><w:r><w:t>丁</w:t></w:r></w:p></w:tc>
    </w:tr>
  </w:tbl>`
  const result = await importBody(body)
  assert.deepEqual(tableCells(result.manuscript.doc.toJSON()), [
    [
      { colspan: 2, rowspan: 2, text: '合并块' },
      { colspan: 1, rowspan: 1, text: '丙' }
    ],
    [{ colspan: 1, rowspan: 1, text: '丁' }]
  ])
})

// ---------------------------------------------------------------------------
// #2 Word's own table of contents
// ---------------------------------------------------------------------------

const tocSdt = (entries) =>
  `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr>
    <w:sdtContent>${entries.map((text) => paragraph(text)).join('')}</w:sdtContent>
  </w:sdt>`

test('a TOC content control becomes one toc node, with none of its entries left as text', async () => {
  const body = paragraph('目录', 'TOCHeading') + tocSdt(['目录内容一', '目录内容二']) + paragraph('第一章正文')
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['toc', 'paragraph'], 'the 目录 heading goes with the list it titled')
  assert.equal(textOf(json), '第一章正文')
  assert.ok(
    result.warnings.some((warning) => /^1 处 Word 目录已换成自动目录$/.test(warning)),
    result.warnings.join('; ')
  )
})

test('only the first of several TOCs becomes the node, and all of them are counted', async () => {
  const result = await importBody(tocSdt(['一']) + paragraph('正文甲') + tocSdt(['二']) + paragraph('正文乙'))
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['toc', 'paragraph', 'paragraph'])
  assert.ok(
    result.warnings.some((warning) => /^2 处 Word 目录已换成自动目录$/.test(warning)),
    result.warnings.join('; ')
  )
})

test('a TOC field outside a content control becomes the same toc node', async () => {
  const body = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>条目一</w:t></w:r></w:p>
    ${paragraph('条目二')}
    <w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
    ${paragraph('正文')}`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['toc', 'paragraph'])
  assert.equal(textOf(json), '正文')
  assert.ok(
    result.warnings.some((warning) => /^1 处 Word 目录已换成自动目录$/.test(warning)),
    result.warnings.join('; ')
  )
})

test('a figure list (TOC \\c) is not a table of contents: entries dropped and reported as such', async () => {
  const body = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\h \\z \\c "图" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>图 1 架构</w:t></w:r></w:p>
    <w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
    ${paragraph('正文')}`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['paragraph'], 'no toc node for a figure list')
  assert.equal(textOf(json), '正文')
  assert.ok(
    result.warnings.some((warning) => /^1 处图表目录已丢弃$/.test(warning)),
    result.warnings.join('; ')
  )
})

test('a content control that is not a TOC still reads as its content', async () => {
  const body = `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Custom Gallery"/></w:docPartObj></w:sdtPr>
      <w:sdtContent>${paragraph('控件里的段落')}</w:sdtContent>
    </w:sdt>`
  const result = await importBody(body)
  assert.deepEqual(types(result.manuscript.doc.toJSON()), ['paragraph'])
  assert.equal(textOf(result.manuscript.doc.toJSON()), '控件里的段落')
  assert.deepEqual(result.warnings, [])
})

// ---------------------------------------------------------------------------
// #3 A page break in the middle of a paragraph
// ---------------------------------------------------------------------------

test('a page break between two pieces of text splits the paragraph in two', async () => {
  const body = `<w:p><w:r><w:t>之前</w:t></w:r><w:r><w:br w:type="page"/></w:r><w:r><w:t>之后</w:t></w:r></w:p>`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['paragraph', 'page_break', 'paragraph'])
  assert.equal(textOf(json.content[0]), '之前')
  assert.equal(textOf(json.content[2]), '之后')
})

test('both halves of a split heading stay headings of the same level', async () => {
  const styles =
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>'
  const body = `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>第一节</w:t></w:r><w:r><w:br w:type="page"/></w:r><w:r><w:t>第二节</w:t></w:r></w:p>`
  const result = await importBody(body, styles)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['heading', 'page_break', 'heading'])
  assert.deepEqual(headings(json).map((node) => [node.attrs.level, textOf(node)]), [
    [1, '第一节'],
    [1, '第二节']
  ])
})

test('a paragraph that is nothing but a page break is still the break itself', async () => {
  const result = await importBody(
    paragraph('前') + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + paragraph('后')
  )
  assert.deepEqual(types(result.manuscript.doc.toJSON()), ['paragraph', 'page_break', 'paragraph'])
})

test('a column break in the middle of a paragraph keeps its old behaviour', async () => {
  const body = `<w:p><w:r><w:t>前</w:t></w:r><w:br w:type="column"/><w:r><w:t>后</w:t></w:r></w:p>`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['paragraph'])
  assert.equal(textOf(json), '前后')
})

// ---------------------------------------------------------------------------
// #4 Fields: HYPERLINK, page numbers, everything else
// ---------------------------------------------------------------------------

test('a fldSimple HYPERLINK keeps its target as a link mark', async () => {
  const body = `<w:p><w:r><w:t>见</w:t></w:r>
      <w:fldSimple w:instr=" HYPERLINK &quot;https://example.com/a&quot; "><w:r><w:t>字段链接</w:t></w:r></w:fldSimple></w:p>`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.equal(textOf(json), '见字段链接')
  assert.equal(linkOf(json, '字段链接')?.attrs.href, 'https://example.com/a')
})

test('a complex HYPERLINK field keeps its target as a link mark', async () => {
  const body = `<w:p>
      <w:r><w:fldChar w:fldCharType="begin"/></w:r>
      <w:r><w:instrText xml:space="preserve"> HYPERLINK "https://example.com/b" \\o "提示" </w:instrText></w:r>
      <w:r><w:fldChar w:fldCharType="separate"/></w:r>
      <w:r><w:t>正文链接</w:t></w:r>
      <w:r><w:fldChar w:fldCharType="end"/></w:r>
    </w:p>`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.equal(textOf(json), '正文链接')
  assert.equal(linkOf(json, '正文链接')?.attrs.href, 'https://example.com/b')
})

test('PAGE, NUMPAGES and SECTIONPAGES are dropped and counted together', async () => {
  const body = `<w:p><w:r><w:t>第 </w:t></w:r>
      <w:fldSimple w:instr=" PAGE \\* MERGEFORMAT "><w:r><w:t>7</w:t></w:r></w:fldSimple>
      <w:r><w:t> 页，共 </w:t></w:r>
      <w:r><w:fldChar w:fldCharType="begin"/></w:r>
      <w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>
      <w:r><w:fldChar w:fldCharType="separate"/></w:r>
      <w:r><w:t>12</w:t></w:r>
      <w:r><w:fldChar w:fldCharType="end"/></w:r>
      <w:r><w:t> 页，本节 </w:t></w:r>
      <w:fldSimple w:instr=" SECTIONPAGES "><w:r><w:t>3</w:t></w:r></w:fldSimple>
      <w:r><w:t> 页</w:t></w:r></w:p>`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.equal(textOf(json), '第  页，共  页，本节  页')
  assert.ok(
    result.warnings.some((warning) => /^3 处页码域已丢弃$/.test(warning)),
    result.warnings.join('; ')
  )
})

test('other fields keep their result text', async () => {
  const body = `<w:p><w:r><w:t>写于 </w:t></w:r>
      <w:fldSimple w:instr=" DATE \\@ &quot;yyyy年M月&quot; "><w:r><w:t>2026年3月</w:t></w:r></w:fldSimple></w:p>`
  const result = await importBody(body)
  const json = result.manuscript.doc.toJSON()
  assert.equal(textOf(json), '写于 2026年3月')
  assert.deepEqual(result.warnings, [])
})

// ---------------------------------------------------------------------------
// #5 The number our own export writes beside a heading
// ---------------------------------------------------------------------------

const NUMBER_STYLE = 'AsideHeadingNumber'

test('our export marks the heading number with its own character style, defined, changing no look', async () => {
  const { doc } = manuscriptOf([
    { type: 'heading', attrs: { level: 1, id: 'h1' }, content: [{ type: 'text', text: '研究背景' }] }
  ])
  const { part } = await exported(doc, 'numbered')
  const styles = part('word/styles.xml')
  const block = new RegExp(`<w:style [^>]*w:styleId="${NUMBER_STYLE}"[^>]*>([\\s\\S]*?)</w:style>`).exec(styles)
  assert.ok(block, 'the character style is defined')
  assert.ok(!/<w:b\/>|<w:i\/>|<w:sz /.test(block[1]), 'the style carries no formatting of its own')
  const document = part('word/document.xml')
  assert.match(document, new RegExp(`<w:rStyle w:val="${NUMBER_STYLE}"/>[\\s\\S]*?<w:t[^>]*>1</w:t>`))
})

test('roundtrip: the heading number is gone from the text, the heading stays numbered', async () => {
  const { doc } = manuscriptOf([
    { type: 'heading', attrs: { level: 1, id: 'h1' }, content: [{ type: 'text', text: '研究背景' }] },
    { type: 'heading', attrs: { level: 2, id: 'h2' }, content: [{ type: 'text', text: '第 13 节' }] },
    // An unnumbered section prints no number at all, so nothing but the words
    // survives — and it must not consume the number the next section gets.
    { type: 'heading', attrs: { level: 1, id: 'h3', numbered: false }, content: [{ type: 'text', text: '摘要' }] },
    { type: 'heading', attrs: { level: 1, id: 'h4' }, content: [{ type: 'text', text: '结论' }] },
    { type: 'paragraph', content: [{ type: 'text', text: '正文一共三十个字的一段话，用来核对往返字数。' }] }
  ])
  const { built } = await exported(doc, 'numbered')
  const result = await importDocx(built.data)
  const json = result.manuscript.doc.toJSON()
  const source = doc.toJSON()

  const shape = (nodes) => nodes.map((node) => [node.attrs.level, textOf(node), node.attrs.numbered ?? true])
  assert.deepEqual(shape(headings(json)), shape(headings(source)), 'heading text and numbering')
  assert.equal(json.attrs.headingNumbering, true)
  assert.equal(textOf(json), textOf(source), 'no character of body text was added or lost')
})

test('a heading whose text is a number of its own stays unnumbered when it comes from another writer', async () => {
  // Only the marked run is evidence; text that happens to start with 「1.1」 in
  // somebody else's document is the author's own words and is left alone.
  const body = paragraph('1.1 国内外研究现状', 'Heading1')
  const result = await importBody(
    body,
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>'
  )
  const [heading] = headings(result.manuscript.doc.toJSON())
  assert.equal(textOf(heading), '1.1 国内外研究现状')
  assert.equal(heading.attrs.level, 1)
})

// ---------------------------------------------------------------------------
// #12 An empty manuscript still writes a paragraph
// ---------------------------------------------------------------------------

test('an empty manuscript exports a body with one empty paragraph, and imports back', async () => {
  // The schema wants `block+`; an empty document is what a reader has before
  // the first block, and nothing in the export path is allowed to crash on it.
  const doc = manuscriptSchema.nodeType('doc').create({ lang: 'zh', headingNumbering: false })
  const { built, part } = await exported(doc, 'empty')
  const document = part('word/document.xml')
  assert.match(document, /<w:body>[\s\S]*<w:p[ />]/, 'the body holds a paragraph')
  assert.ok(document.indexOf('<w:p') < document.indexOf('<w:sectPr'), 'the paragraph comes before the section properties')

  const result = await importDocx(built.data)
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(types(json), ['paragraph'])
  assert.equal(textOf(json), '')
})

// ---------------------------------------------------------------------------
// #13 A tab character in the text
// ---------------------------------------------------------------------------

test('a tab in the text is written as w:tab, never inside w:t', async () => {
  const { doc } = manuscriptOf([
    { type: 'paragraph', content: [{ type: 'text', text: '制表符\t后' }] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: '粗体\t也粗', marks: [{ type: 'strong' }] },
        { type: 'text', text: '结尾' }
      ]
    }
  ])
  const { built, part } = await exported(doc, 'tab')
  const document = part('word/document.xml')
  const texts = [...document.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((match) => match[1])
  assert.ok(texts.some((text) => text === '制表符'), texts.join(' | '))
  assert.ok(!texts.some((text) => text.includes('\t')), 'no raw tab in w:t')
  assert.match(document, /<w:tab\/>/)
  // Both halves of the marked run stay marked, around the tab.
  assert.equal([...document.matchAll(/<w:rPr><w:b\/>/g)].length, 2, 'the tab splits one bold run into two')

  // `w:tab` still reads as a space, which is the behaviour it always had.
  const result = await importDocx(built.data)
  assert.equal(textOf(result.manuscript.doc.toJSON()), '制表符 后粗体 也粗结尾')
  assert.deepEqual(
    collect(result.manuscript.doc.toJSON(), (node) => node.type === 'text' && node.marks?.length).map((node) => [
      node.text,
      node.marks.map((mark) => mark.type)
    ]),
    [
      ['粗体', ['strong']],
      ['也粗', ['strong']]
    ]
  )
})

// ---------------------------------------------------------------------------
// A .docx that holds nothing but its title
// ---------------------------------------------------------------------------

test('只有标题的 docx：导入成「标题 + 一段空正文」', async () => {
  // Word saves a document the moment it is named, so a file whose body is one
  // title paragraph is real. The title is not a block, and a document is its title
  // plus at least one: the empty line under it is put back on import.
  const imported = await importBody(paragraph('旧稿的题目', 'Title'))
  const json = imported.manuscript.doc.toJSON()

  assert.deepEqual(types(json), ['title', 'paragraph'], `块序列是 ${types(json).join(',')}`)
  assert.equal(textOf(json.content[0]), '旧稿的题目')
  assert.deepEqual(json.content[1].content ?? [], [], '补的正文段不是空的')
  assert.doesNotThrow(() => imported.manuscript.doc.check(), '导入的文档装不进 schema')
})

test('空 docx：导入成一段正文', async () => {
  const imported = await importBody('<w:p/>')
  const json = imported.manuscript.doc.toJSON()

  assert.deepEqual(types(json), ['paragraph'], `块序列是 ${types(json).join(',')}`)
  assert.doesNotThrow(() => imported.manuscript.doc.check(), '导入的文档装不进 schema')
})
