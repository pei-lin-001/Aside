import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'

import { importDocx } from '../../src/main/writing/import/docx/index.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { minDuration } from '../helpers/timing.mjs'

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

/** Walk the JSON tree in document order, collecting nodes that match. */
function collect(node, matches, out = []) {
  if (matches(node)) out.push(node)
  for (const child of node.content ?? []) collect(child, matches, out)
  return out
}

const isMath = (node) => node.type === 'math_inline' || node.type === 'math_display'

/**
 * LaTeX the two sides agree on when layout differences are ignored: braces,
 * whitespace, `\left`/`\right` and explicit spacing are presentation, not
 * content. Upright text (`\mathrm`) is content and has to survive exactly.
 */
function normalizeTex(latex) {
  return latex
    .replace(/\\left|\\right/g, '')
    .replace(/\\[,;:!]/g, '')
    .replace(/\\ /g, '')
    .replace(/\\mid(?![A-Za-z])/g, '|')
    .replace(/[{}\s]/g, '')
}

/** The visible text of a node, with formulas in normalized LaTeX. */
function nodeText(node) {
  if (node.type === 'text') return node.text
  if (isMath(node)) return `$${normalizeTex(node.attrs.latex)}$`
  return (node.content ?? []).map(nodeText).join('')
}

function blockTypes(json) {
  // A `toc` has no Word counterpart to read back: the field's result text is
  // dropped on purpose (see the TOC test below), so a roundtrip cannot restore
  // the node. `bibliography` is derived on export and likewise never written.
  // A `page_break` is pagination, not content: the export writes one after the
  // table of contents, and preserving it is what the import is for, so it is
  // left out of the sequence comparison rather than expected on both sides.
  return (json.content ?? [])
    .map((node) => node.type)
    .filter((type) => type !== 'bibliography' && type !== 'toc' && type !== 'page_break')
}

function headings(json) {
  return collect(json, (node) => node.type === 'heading').map((node) => ({
    level: node.attrs.level,
    text: nodeText(node)
  }))
}

function tableShapes(json) {
  return collect(json, (node) => node.type === 'table').map((table) =>
    (table.content ?? []).map((row) =>
      (row.content ?? []).map((cell) => ({
        kind: cell.type,
        colspan: cell.attrs.colspan,
        rowspan: cell.attrs.rowspan,
        text: nodeText(cell)
      }))
    )
  )
}

function captions(json) {
  return collect(json, (node) => node.type === 'figure_caption' || node.type === 'table_caption').map((node) => [
    node.type,
    nodeText(node)
  ])
}

function orderedListStarts(json) {
  return collect(json, (node) => node.type === 'ordered_list').map((node) => node.attrs.order)
}

function figureCount(json) {
  return collect(json, (node) => node.type === 'figure').length
}

function footnoteCount(json) {
  return collect(json, (node) => node.type === 'footnote').length
}

function formulas(json) {
  return collect(json, isMath).map((node) => normalizeTex(node.attrs.latex))
}

// ---------------------------------------------------------------------------
// Roundtrip: export the three fixtures, import again, compare structure
// ---------------------------------------------------------------------------

for (const name of ['zh-proposal', 'en-paper', 'stress']) {
  test(`roundtrip ${name}: the docx reads back as the same structure`, async () => {
    const { doc, references } = load(name)
    const built = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: name })
    const result = await importDocx(built.data)
    const source = doc.toJSON()
    const imported = result.manuscript.doc.toJSON()

    // Every imported document must satisfy the same schema the editor and the
    // exporters rely on; importDocx already ran fromJSON + check, and this is
    // the explicit assertion that it did.
    const decoded = manuscriptSchema.nodeFromJSON(imported)
    decoded.check()

    assert.deepEqual(blockTypes(imported), blockTypes(source), 'block sequence')
    assert.deepEqual(headings(imported), headings(source), 'heading levels and text')
    assert.deepEqual(tableShapes(imported), tableShapes(source), 'table rows, cells and merges')
    assert.deepEqual(captions(imported), captions(source), 'figure and table captions')
    assert.deepEqual(orderedListStarts(imported), orderedListStarts(source), 'where ordered lists start')
    assert.equal(figureCount(imported), figureCount(source), 'figure count')
    assert.equal(footnoteCount(imported), footnoteCount(source), 'footnote count')
    assert.deepEqual(formulas(imported), formulas(source), 'formulas, in document order')

    assert.equal(imported.attrs.lang, source.attrs.lang, 'language')
    assert.equal(imported.attrs.headingNumbering, source.attrs.headingNumbering, 'heading numbering')

    const title = source.content.find((node) => node.type === 'title')
    if (title) assert.equal(nodeText(imported.content[0]), nodeText(title), 'title text')

    // Pictures are copied into `assets/` under a content hash, once per image.
    assert.ok(result.assets.length > 0, 'pictures survive as assets')
    assert.equal(new Set(result.assets.map((asset) => asset.src)).size, result.assets.length, 'assets are unique')
    for (const asset of result.assets) {
      assert.match(asset.src, /^assets\/[0-9a-f]{16}\.[a-z0-9]+$/)
      assert.ok(asset.data.length > 0)
    }
    for (const figure of collect(imported, (node) => node.type === 'figure')) {
      const image = figure.content.find((node) => node.type === 'image')
      assert.ok(image, 'every figure has an image')
      assert.ok(image.attrs.width > 0 && image.attrs.height > 0, 'image keeps its size')
      assert.ok(result.assets.some((asset) => asset.src === image.attrs.src), 'image src points at an asset')
    }

    // No formula of these fixtures is left behind.
    assert.ok(!result.warnings.some((warning) => warning.includes('公式')), result.warnings.join('; '))
    assert.ok(result.warnings.some((warning) => /处交叉引用已转为文字/.test(warning)), 'cross references are reported')
    assert.ok(result.warnings.some((warning) => /恢复了 \d+ 条参考文献、\d+ 处引用/.test(warning)), 'bibliography is recovered')
    assert.ok(result.manuscript.references.length > 0, 'references are filled in')
  })
}

test('upright \\mathrm text survives the Word roundtrip unchanged', async () => {
  const { doc, references } = load('zh-proposal')
  const built = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: 'zh-proposal' })
  const result = await importDocx(built.data)
  const latex = collect(result.manuscript.doc.toJSON(), isMath).map((node) => node.attrs.latex)
  assert.ok(latex.some((formula) => formula.includes('\\mathrm{pre}')), latex.join(' | '))
  assert.ok(!latex.some((formula) => formula.includes('\\mathrm{sin}')))
})

test('inline marks survive: bold, italic, sup, sub, code and links', async () => {
  const { doc, references } = load('stress')
  const built = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: 'stress' })
  const result = await importDocx(built.data)
  const json = result.manuscript.doc.toJSON()
  const marked = collect(json, (node) => node.type === 'text' && node.marks?.length)
  const marksOf = (text) => marked.find((node) => node.text === text)?.marks.map((mark) => mark.type)

  assert.deepEqual(marksOf('加粗'), ['strong'])
  assert.deepEqual(marksOf('斜体'), ['em'])
  assert.deepEqual(marksOf('上标'), ['sup'])
  assert.deepEqual(marksOf('下标'), ['sub'])
  assert.deepEqual(marksOf('行内代码'), ['code'])
  assert.deepEqual(marksOf('链接'), ['link'])
  const link = marked.find((node) => node.text === '链接').marks[0]
  assert.match(String(link.attrs.href), /^https?:\/\//)
})

test('footnote contents survive the roundtrip', async () => {
  const { doc, references } = load('zh-proposal')
  const built = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: 'zh-proposal' })
  const result = await importDocx(built.data)
  const footnotes = collect(result.manuscript.doc.toJSON(), (node) => node.type === 'footnote')
  assert.equal(footnotes.length, 1)
  assert.match(nodeText(footnotes[0]), /实验使用 3 万字的文稿/)
})

test('a table of contents becomes the toc node and is reported, its result text does not leak', async () => {
  const { doc, references } = load('zh-proposal')
  // `buildDocx` writes the TOC only when asked, so ask.
  const built = await buildDocx({ doc, references, assetsDir: ASSETS, baseName: 'zh-proposal' }, { toc: true })
  const result = await importDocx(built.data)
  const json = result.manuscript.doc.toJSON()
  const text = nodeText(json)
  assert.ok(!text.includes('目录'), 'the TOC page is gone')
  assert.equal(collect(json, (node) => node.type === 'toc').length, 1, 'exactly one toc node')
  assert.ok(result.warnings.some((warning) => /Word 目录已换成自动目录/.test(warning)), result.warnings.join('; '))
})

test('a file that is not a docx is refused with the plain fact', async () => {
  // The row already says the file name and 导入失败; the message is the reason,
  // not an explanation of what a .docx is.
  await assert.rejects(importDocx(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])), (error) => {
    assert.equal(error.message, '不是有效的 Word 文档')
    return true
  })
})

test('a package without word/document.xml says the document has no body', async () => {
  const empty = zipSync({ 'word/styles.xml': strToU8('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>') })
  await assert.rejects(importDocx(empty), (error) => {
    assert.equal(error.message, '文档里没有正文')
    return true
  })
})

// ---------------------------------------------------------------------------
// Mappings the fixtures do not happen to contain, built as minimal packages
// ---------------------------------------------------------------------------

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

test('an outline level deeper than 3 becomes heading 3 with a warning', async () => {
  const styles = stylesXml(
    '<w:style w:type="paragraph" w:styleId="Deep"><w:name w:val="Deep Heading"/><w:pPr><w:outlineLvl w:val="4"/></w:pPr></w:style>'
  )
  const result = await importDocx(
    packageOf({
      'word/document.xml': documentXml(paragraph('深层的标题', 'Deep')),
      'word/styles.xml': styles
    })
  )
  const json = result.manuscript.doc.toJSON()
  assert.equal(json.content[0].type, 'heading')
  assert.equal(json.content[0].attrs.level, 3)
  assert.ok(result.warnings.some((warning) => /1 个标题级别超过 3 级/.test(warning)), result.warnings.join('; '))
})

test('Word-numbered headings are headings, and the manuscript stays numbered', async () => {
  const styles = stylesXml(
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/><w:pPr><w:outlineLvl w:val="0"/><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>'
  )
  const numbering = `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W_NS}">
    <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`
  const result = await importDocx(
    packageOf({
      'word/document.xml': documentXml(paragraph('研究背景', 'Heading1')),
      'word/styles.xml': styles,
      'word/numbering.xml': numbering
    })
  )
  const json = result.manuscript.doc.toJSON()
  // A numbered heading must not turn into a one-item ordered list.
  assert.equal(json.content[0].type, 'heading')
  assert.equal(json.content[0].attrs.level, 1)
  assert.equal(json.attrs.headingNumbering, true)
})

test('a heading with no number in Word is read as an unnumbered section', async () => {
  const styles = stylesXml(
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>'
  )
  const result = await importDocx(
    packageOf({
      // 摘要 carries no number and the section after it is "1 研究背景": the
      // number is in the text, so the second heading is numbered and the first
      // is not.
      'word/document.xml': documentXml(
        paragraph('摘要', 'Heading1') +
          paragraph('研究背景', 'Heading1') +
          paragraph('1 研究背景', 'Heading1')
      ),
      'word/styles.xml': styles
    })
  )
  const json = result.manuscript.doc.toJSON()
  const headings = json.content.filter((node) => node.type === 'heading')
  assert.equal(headings[0].attrs.numbered, false, '摘要 被当成了编号的一节')
  assert.equal(headings[1].attrs.numbered, false, '没有编号的标题应当不带号')
  // The next numbered heading still counts from 1: the skipped one advanced
  // nothing, which is the same rule the plan applies on export.
  assert.equal(headings[2].attrs.numbered ?? true, true)
  assert.equal(json.attrs.headingNumbering, true)
})

test('list levels nest one list inside another', async () => {
  const numbering = `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W_NS}">
    <w:abstractNum w:abstractNumId="1">
      <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl>
      <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl>
      <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl>
    </w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
    <w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
    <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
  </w:numbering>`
  const item = (text, numId, level) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
  const body = [
    item('一', 1, 0),
    item('一甲', 1, 1),
    item('一甲子', 1, 2),
    item('二', 1, 0),
    item('圆点', 2, 0)
  ].join('')
  const result = await importDocx(
    packageOf({ 'word/document.xml': documentXml(body), 'word/numbering.xml': numbering })
  )
  const json = result.manuscript.doc.toJSON()

  const top = json.content[0]
  assert.equal(top.type, 'ordered_list')
  assert.equal(top.content.length, 2, 'two level-0 items')
  const second = top.content[0].content[1]
  assert.equal(second.type, 'ordered_list', 'level 1 nests inside the first item')
  const third = second.content[0].content[1]
  assert.equal(third.type, 'ordered_list', 'level 2 nests again')
  assert.equal(nodeText(third.content[0].content[0]), '一甲子')
  assert.equal(json.content[1].type, 'bullet_list', 'a different numId starts a new list')
})

test('a Word list whose items all carry a typed number stays plain paragraphs', async () => {
  const numbering = `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W_NS}">
    <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`
  const item = (text) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
  const body = ['（1）检测阶段', '（2）识别阶段', '（3）评估阶段'].map(item).join('')
  const result = await importDocx(
    packageOf({ 'word/document.xml': documentXml(body), 'word/numbering.xml': numbering })
  )
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(
    json.content.map((node) => node.type),
    ['paragraph', 'paragraph', 'paragraph'],
    '自动编号和手打编号叠在了一起'
  )
  assert.deepEqual(
    json.content.map((node) => nodeText(node)),
    ['（1）检测阶段', '（2）识别阶段', '（3）评估阶段'],
    '原文被改动'
  )
})

test('every marker shape Word users type by hand is recognised', async () => {
  const numbering = `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W_NS}">
    <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`
  const item = (text) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
  const texts = ['1. 第一', '1) 第二', '1、第三', '(a) 第四', '①第五', '（一）第六']
  const result = await importDocx(
    packageOf({
      'word/document.xml': documentXml(texts.map(item).join('')),
      'word/numbering.xml': numbering
    })
  )
  const json = result.manuscript.doc.toJSON()
  assert.deepEqual(
    json.content.map((node) => node.type),
    texts.map(() => 'paragraph'),
    '有手打标记的列表仍然建了自动编号'
  )
  assert.deepEqual(json.content.map(nodeText), texts)
})

test('part of a list carries a typed marker: the marker is removed and the list kept', async () => {
  const numbering = `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W_NS}">
    <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`
  const item = (text) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
  const body = [item('（1）检测阶段'), item('识别阶段'), item('一、评估阶段'), item('1.5 倍速的实验')].join('')
  const result = await importDocx(
    packageOf({ 'word/document.xml': documentXml(body), 'word/numbering.xml': numbering })
  )
  const json = result.manuscript.doc.toJSON()
  assert.equal(json.content[0].type, 'ordered_list', '列表没有保住')
  assert.deepEqual(
    collect(json, (node) => node.type === 'list_item').map(nodeText),
    ['检测阶段', '识别阶段', '评估阶段', '1.5 倍速的实验'],
    '手打标记没有剥掉，或把 1.5 当成了编号'
  )
})

test('the thesis fixture no longer doubles its hand-numbered list', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'thesis.docx'))))
  const json = result.manuscript.doc.toJSON()
  const texts = collect(json, (node) => node.type === 'paragraph').map(nodeText)
  assert.ok(texts.includes('（1）检测阶段优先使用分割式方法，因为它对小目标更稳定；'))
  assert.ok(!texts.some((text) => /^\d+\.\s*（1）/.test(text)), '编号仍然是双份')
})

test('a formula that cannot be converted keeps its place and is counted', async () => {
  const styles = stylesXml(
    '<w:style w:type="paragraph" w:styleId="EquationBlock"><w:name w:val="Equation Block"/></w:style>'
  )
  const body = '<w:p><w:pPr><w:pStyle w:val="EquationBlock"/></w:pPr><m:oMath/></w:p>'
  const result = await importDocx(
    packageOf({ 'word/document.xml': documentXml(body), 'word/styles.xml': styles })
  )
  const json = result.manuscript.doc.toJSON()
  assert.equal(json.content[0].type, 'math_display')
  assert.ok(result.warnings.some((warning) => /1 条公式未能转换，已保留原文字/.test(warning)), result.warnings.join('; '))
})

// ---------------------------------------------------------------------------
// Real Word files from the docx spike
// ---------------------------------------------------------------------------

const SPIKE_FILES = readdirSync(SPIKE).filter((name) => name.endsWith('.docx')).sort()

test('every spike fixture imports, except the protected one', async (t) => {
  assert.ok(SPIKE_FILES.length >= 8, 'spike fixtures are present')

  for (const file of SPIKE_FILES) {
    const data = new Uint8Array(readFileSync(join(SPIKE, file)))
    if (file === 'protected.docx') {
      await t.test(file, async () => {
        await assert.rejects(importDocx(data), /文档保护/)
      })
      continue
    }
    await t.test(file, async () => {
      const result = await importDocx(data)
      const json = result.manuscript.doc.toJSON()
      manuscriptSchema.nodeFromJSON(json).check()
      // The thesis fixture underneath every variant has nine headings and a
      // title; a dropped body would show up here first.
      assert.equal(collect(json, (node) => node.type === 'heading').length, 9, 'headings')
      assert.ok(collect(json, (node) => node.type === 'paragraph').length >= 20, 'paragraphs')
      assert.ok(json.content[0].type === 'title', 'title is extracted')
      assert.ok(collect(json, (node) => node.type === 'table').length >= 1, 'table')
      assert.ok(collect(json, (node) => node.type === 'figure').length >= 1, 'figure')
    })
  }
})

test('comments are dropped and counted', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'comments.docx'))))
  assert.ok(result.warnings.some((warning) => /2 条批注已丢弃/.test(warning)), result.warnings.join('; '))
  assert.ok(!nodeText(result.manuscript.doc.toJSON()).includes('这里需要补充一句文献支持'))
})

test('tracked changes are accepted, deletions are gone', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'tracked.docx'))), {
    revisions: 'accept'
  })
  const text = nodeText(result.manuscript.doc.toJSON())
  assert.match(text, /古籍数字化是文化传承的重要基础工作。/, 'insertion kept')
  assert.ok(!text.includes('文化传承的基础工作。'), 'deletion dropped')
  assert.ok(result.warnings.some((warning) => /3 条修订已按接受处理/.test(warning)), result.warnings.join('; '))
})

test('tracked changes become suggestions by default', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'tracked.docx'))))
  const json = result.manuscript.doc.toJSON()
  const text = nodeText(json)
  assert.match(text, /古籍数字化是文化传承的重要基础工作。/, 'insertion stays in the text')
  assert.match(text, /古籍数字化是文化传承的基础工作。/, 'deletion stays in the text')
  const marks = []
  const walk = (node) => {
    for (const mark of node.marks ?? []) {
      if (mark.type === 'suggestion_insert' || mark.type === 'suggestion_delete') {
        marks.push({ text: node.text, mark })
      }
    }
    for (const child of node.content ?? []) walk(child)
  }
  walk(json)
  assert.equal(marks.length, 3, JSON.stringify(marks))
  assert.deepEqual(
    marks.map(({ text, mark }) => ({ text, type: mark.type, author: mark.attrs.author, time: mark.attrs.time })),
    [
      {
        text: '古籍数字化是文化传承的基础工作。',
        type: 'suggestion_delete',
        author: '审阅者',
        time: '2026-11-20T09:00:00Z'
      },
      {
        text: '古籍数字化是文化传承的重要基础工作。',
        type: 'suggestion_insert',
        author: '审阅者',
        time: '2026-11-20T09:00:00Z'
      },
      { text: '第一，构建', type: 'suggestion_insert', author: '审阅者', time: '2026-11-21T10:00:00Z' }
    ]
  )
  assert.ok(
    result.warnings.some((warning) => /^保留了 3 处修订作为修改建议$/.test(warning)),
    result.warnings.join('; ')
  )
})

test('fields: TOC becomes the toc node, PAGEREF kept as text', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'fields.docx'))))
  assert.ok(result.warnings.some((warning) => /Word 目录已换成自动目录/.test(warning)), result.warnings.join('; '))
  assert.ok(result.warnings.some((warning) => /处交叉引用已转为文字/.test(warning)), result.warnings.join('; '))
})

test('a text box is read as ordinary paragraphs', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'textbox.docx'))))
  assert.match(nodeText(result.manuscript.doc.toJSON()), /文本框里的说明文字/)
})

test('a table nested in a cell survives', async () => {
  const result = await importDocx(new Uint8Array(readFileSync(join(SPIKE, 'nested.docx'))))
  const tables = collect(result.manuscript.doc.toJSON(), (node) => node.type === 'table')
  assert.equal(tables.length, 3, 'outer table plus two nested ones')
  const nested = tables.find((table) =>
    (table.content ?? []).some((row) => (row.content ?? []).some((cell) => collect(cell, (node) => node.type === 'table').length > 0))
  )
  assert.ok(nested, 'one table sits inside a cell')
})

// ---------------------------------------------------------------------------
// The long fixture: 46k characters, 194 formulas
// ---------------------------------------------------------------------------

test('long.json roundtrips within a sensible time', async () => {
  const { doc, references } = load('long')
  const { ms: exportMs, result: built } = await minDuration(
    () => buildDocx({ doc, references, assetsDir: ASSETS, baseName: 'long' }),
    3
  )
  const { ms: importMs, result } = await minDuration(() => importDocx(built.data), 3)

  const source = doc.toJSON()
  const imported = result.manuscript.doc.toJSON()
  assert.deepEqual(blockTypes(imported), blockTypes(source))
  assert.deepEqual(formulas(imported), formulas(source))
  assert.equal(formulas(imported).length, 194)
  assert.deepEqual(result.warnings, [])

  // Recorded so a regression in the walk is visible; the bound is far above
  // the ~60ms this takes, it only catches an accidental quadratic loop.
  console.log(`long.json: export ${exportMs.toFixed(0)}ms, import ${importMs.toFixed(0)}ms`)
  assert.ok(importMs < 5000, `import took ${importMs.toFixed(0)}ms`)
})
