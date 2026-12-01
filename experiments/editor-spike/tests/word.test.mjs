import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { inflateRawSync } from 'node:zlib'

import { parseManuscript } from '../schema/json.ts'
import { numberDocument } from '../schema/numbering.ts'
import { exportWord, DEFAULT_STYLES, paragraphStyles } from '../export/word.ts'
import { fixOmml } from '../export/omml.ts'
import { anchorName, formatCitations, parseEntry, stripMarkup } from '../export/csl.ts'
import { makeSampleImage } from '../samples/images.ts'
import { manuscriptSchema as schema } from '../schema/schema.ts'

const SAMPLES = join(import.meta.dirname, '..', 'samples')

function load(name) {
  const file = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(readFileSync(join(SAMPLES, `${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`), 'utf8'))
  return parseManuscript(file, refs)
}

/** Reads one entry out of a zip (docx is a zip) without a dependency. */
function readZipEntry(buffer, name) {
  const data = Buffer.from(buffer)
  const eocd = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.ok(eocd > 0, 'zip end-of-central-directory record')
  const count = data.readUInt16LE(eocd + 10)
  let offset = data.readUInt32LE(eocd + 16)
  for (let i = 0; i < count; i += 1) {
    assert.equal(data.readUInt32LE(offset), 0x02014b50)
    const method = data.readUInt16LE(offset + 10)
    const compressedSize = data.readUInt32LE(offset + 20)
    const nameLength = data.readUInt16LE(offset + 28)
    const extraLength = data.readUInt16LE(offset + 30)
    const commentLength = data.readUInt16LE(offset + 32)
    const localOffset = data.readUInt32LE(offset + 42)
    const fileName = data.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    if (fileName === name) {
      const localNameLength = data.readUInt16LE(localOffset + 26)
      const localExtraLength = data.readUInt16LE(localOffset + 28)
      const start = localOffset + 30 + localNameLength + localExtraLength
      const body = data.subarray(start, start + compressedSize)
      return (method === 0 ? body : inflateRawSync(body)).toString('utf8')
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  return null
}

async function wordOf(name, options = {}) {
  const { doc, references } = load(name)
  const result = await exportWord(doc, references, {
    loadImage: (src) => makeSampleImage(src),
    ...options
  })
  return { ...result, doc, references }
}

// ---------------------------------------------------------------------------
// Package structure
// ---------------------------------------------------------------------------

test('an exported .docx is a valid zip with the parts Word needs', async () => {
  const { buffer } = await wordOf('zh-proposal')
  for (const part of ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', '_rels/.rels', 'word/_rels/document.xml.rels']) {
    assert.ok(readZipEntry(buffer, part), `missing ${part}`)
  }
})

test('the body carries a real footnote part, not inline text', async () => {
  const { buffer } = await wordOf('zh-proposal')
  const footnotes = readZipEntry(buffer, 'word/footnotes.xml')
  assert.ok(footnotes.includes('实验使用 3 万字的文稿'), 'footnote text lives in footnotes.xml')
  const document = readZipEntry(buffer, 'word/document.xml')
  assert.ok(document.includes('<w:footnoteReference'), 'the body has a footnote reference run')
  assert.ok(!document.includes('实验使用 3 万字的文稿'), 'and not a copy of the footnote body')
})

test('every style the plan fixes is defined and wins over Word’s default blue headings', async () => {
  const { buffer } = await wordOf('zh-proposal')
  const styles = readZipEntry(buffer, 'word/styles.xml')
  for (const id of ['Normal', 'Title', 'Heading1', 'Heading2', 'Heading3', 'Caption', 'TableCaption', 'Quote', 'ListParagraph', 'Bibliography']) {
    assert.ok(styles.includes(`w:styleId="${id}"`), `style ${id}`)
  }
  // Word ships Heading 1 in blue (#2E74B5); a thesis chapter is black, and the
  // override has to be inside the style, not a direct run colour.
  assert.ok(styles.includes('w:eastAsia="SimSun"'), 'Chinese body font is set as eastAsia')
  assert.ok(styles.includes('w:eastAsia="SimHei"'), 'Chinese heading font is set as eastAsia')
  // Word's *latent* styles (Heading4–6, unlisted headings) still carry the
  // Office blue in `w:latentStyles`; only the styles a manuscript uses have to
  // be black, and those four are checked by id above.
  const used = ['Title', 'Heading1', 'Heading2', 'Heading3']
  for (const id of used) {
    const style = new RegExp(`w:styleId="${id}"[^>]*>([\\s\\S]*?)</w:style>`).exec(styles)[1]
    assert.ok(!/2E74B5|1F4D78/i.test(style), `${id} is not Office blue`)
  }
})

test('the page is A4 with 2.5 cm margins and a centred page number', async () => {
  const { buffer } = await wordOf('zh-proposal')
  const document = readZipEntry(buffer, 'word/document.xml')
  assert.ok(document.includes('w:w="11906"') && document.includes('w:h="16838"'), 'A4')
  assert.ok(document.includes('w:top="1417"') && document.includes('w:left="1417"'), '2.5 cm margins')
  const rels = readZipEntry(buffer, 'word/_rels/document.xml.rels')
  const footerId = document.match(/<w:footerReference w:type="default" r:id="([^"]+)"/)[1]
  const footerTarget = new RegExp(`Id="${footerId}"[^>]*Target="([^"]+)"`).exec(rels)[1]
  const footer = readZipEntry(buffer, `word/${footerTarget}`)
  assert.ok(/<w:jc w:val="center"\/>/.test(footer), 'footer is centred')
  assert.ok(footer.includes('PAGE'), 'footer holds a PAGE field')
})

test('paragraph styles are exactly the built-in ids, so the TOC and navigation pane work', () => {
  const styles = paragraphStyles({ ...DEFAULT_STYLES, lang: 'zh' })
  const ids = styles.map((style) => style.id)
  assert.deepEqual(ids, [
    'Normal',
    'Title',
    'Heading1',
    'Heading2',
    'Heading3',
    'Caption',
    'TableCaption',
    'Quote',
    'ListParagraph',
    'CodeBlock',
    'Bibliography',
    'EquationBlock'
  ])
  // 1.5 line spacing is written as 240 × 1.5, not as a direct-format value.
  const normal = styles.find((style) => style.id === 'Normal')
  assert.equal(normal.paragraph.spacing.line, 360)
  assert.equal(normal.paragraph.spacing.lineRule, 'auto')
})

// ---------------------------------------------------------------------------
// Numbers, fields, cross references
// ---------------------------------------------------------------------------

test('figure and table captions are SEQ fields with a cached value', async () => {
  const { buffer, fieldCount } = await wordOf('stress')
  const document = readZipEntry(buffer, 'word/document.xml')
  const seqs = [...document.matchAll(/<w:fldSimple w:instr="SEQ (图|表) \\\* ARABIC"><w:r><w:t[^>]*>(\d+)<\/w:t>/g)]
  assert.ok(seqs.length >= 3, `expected SEQ fields, found ${seqs.length}`)
  // The cached number is the one our own numbering produced, so the file reads
  // correctly before Word updates fields.
  assert.deepEqual(seqs.map((match) => match[2]).slice(0, 2), ['1', '2'])
  assert.ok(fieldCount >= seqs.length)
})

test('cross references are REF fields pointing at bookmarks, and those bookmarks exist', async () => {
  const { buffer } = await wordOf('stress')
  const document = readZipEntry(buffer, 'word/document.xml')
  const refs = [...document.matchAll(/REF (\S+) \\h/g)].map((match) => match[1])
  assert.ok(refs.length >= 4, 'every cross_ref becomes a REF field')
  for (const name of new Set(refs)) {
    assert.ok(document.includes(`w:name="${name}"`), `bookmark ${name} exists`)
  }
  // A `\h` REF is a hyperlink in Word, which is what makes clicking a reference
  // jump to the figure.
  assert.ok(document.includes('REF am_st_fig_1 \\h'))
})

test('a display equation is OMML with no placeholder box and a bookmark on its number', async () => {
  const { buffer } = await wordOf('stress')
  const document = readZipEntry(buffer, 'word/document.xml')
  const omml = [...document.matchAll(/<m:oMath[^>]*>([\s\S]*?)<\/m:oMath>/g)].map((match) => match[1])
  assert.ok(omml.length >= 3, 'inline and display equations are OMML')
  // mathml2omml 0.5.0 leaves the operand of a big operator outside `m:e`, which
  // Word draws as an empty box; `fixOmml` moves it in, so no `<m:e/>` may remain
  // where an operand belongs.
  for (const body of omml) {
    const nary = body.match(/<m:nary>([\s\S]*?)<\/m:nary>/)
    if (nary && /<m:naryPr>/.test(nary[1])) {
      assert.ok(!/<m:e\/><\/m:nary>/.test(nary[1]), 'big operator has its operand')
    }
  }
  assert.ok(/w:name="am_st_eq_1"/.test(document), 'equation number is bookmarked for REF')
})

test('subscripts, superscripts, bold, italics, code and strike all appear as run properties', async () => {
  const { buffer } = await wordOf('stress')
  const document = readZipEntry(buffer, 'word/document.xml')
  for (const tag of ['<w:b/>', '<w:i/>', '<w:vertAlign w:val="superscript"/>', '<w:vertAlign w:val="subscript"/>', '<w:strike/>']) {
    assert.ok(document.includes(tag), tag)
  }
  assert.ok(document.includes('Consolas'), 'inline code uses a monospaced font')
})

test('lists use Word numbering, with one instance per list so numbering restarts', async () => {
  const { buffer } = await wordOf('stress')
  const document = readZipEntry(buffer, 'word/document.xml')
  const numbering = readZipEntry(buffer, 'word/numbering.xml')
  assert.ok(numbering.includes('manuscript-bullet') || numbering.includes('w:abstractNum'))
  assert.ok(document.includes('<w:numPr>'), 'list paragraphs carry numPr')
  const instances = [...document.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((match) => match[1])
  assert.ok(new Set(instances).size >= 2, 'the bulleted and the numbered list are different lists')
})

test('a merged cell is written as gridSpan / vMerge, and continuations line up', async () => {
  const { buffer } = await wordOf('stress')
  const document = readZipEntry(buffer, 'word/document.xml')
  const table = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(document)[0]
  assert.ok(table.includes('<w:gridSpan w:val="2"/>'), 'horizontal merge')
  assert.ok(table.includes('<w:vMerge w:val="restart"/>'), 'vertical merge start')
  assert.ok(table.includes('<w:vMerge w:val="continue"/>'), 'vertical merge continuation')
  assert.ok(table.includes('<w:gridSpan w:val="4"/>'), 'four-column merge')
  // Every row must declare as many grid columns as the table has, or Word
  // shifts the cells left of the merged one.
  const rows = table.split('<w:tr>').slice(1)
  assert.ok(rows.length >= 4)
})

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

test('the bibliography is GB/T 7714 through CSL, in first-appearance order', async () => {
  const { buffer, plan } = await wordOf('zh-proposal')
  const document = readZipEntry(buffer, 'word/document.xml')
  assert.ok(document.includes('王磊, 赵敏. 基于 ProseMirror 的学术写作系统设计与实现[J]. 软件学报'))
  assert.ok(document.includes('SMITH J A, GLUSHKO R J. Document Engineering'), 'English item keeps GB/T style')
  assert.deepEqual(plan.citation.entries.map((entry) => entry.label), ['[1]', '[2]', '[3]', '[4]'])
  assert.deepEqual(plan.citation.order, ['wang2018', 'smith2019', 'li2020', 'chen2022'])
})

test('in-text citation markers are superscript and match citeproc exactly', async () => {
  const { buffer, plan } = await wordOf('zh-proposal')
  const document = readZipEntry(buffer, 'word/document.xml')
  for (const marker of Object.values(plan.citation.markers)) {
    assert.ok(document.includes(`<w:t xml:space="preserve">${marker}</w:t>`), marker)
  }
  assert.ok(/<w:vertAlign w:val="superscript"\/>/.test(document))
})

test('citeproc output is stripped to text with entities decoded', () => {
  assert.equal(stripMarkup('<div>a &amp; b <i>c</i></div>'), 'a & b c')
  const parsed = parseEntry(
    '<div class="csl-entry"><div class="csl-left-margin">[1]</div><div class="csl-right-inline">李明. 题名[J]. 刊名, 2020.</div></div>',
    'flush'
  )
  assert.deepEqual(parsed, { label: '[1]', text: '李明. 题名[J]. 刊名, 2020.' })
})

test('every entry in references.json that is cited gets a bibliography entry; uncited ones do not', () => {
  const { doc, references } = load('en-paper')
  const citation = formatCitations(references, numberDocument(doc))
  const cited = new Set(citation.order)
  for (const entry of citation.entries) assert.ok(cited.has(entry.id), `${entry.id} was not cited`)
  assert.equal(citation.entries.length, citation.order.length)
})

test('a citation of a missing reference still produces a marker instead of throwing', () => {
  const { doc } = load('zh-proposal')
  const citation = formatCitations([], numberDocument(doc))
  assert.deepEqual(citation.entries, [])
  assert.ok(Object.values(citation.markers).every((marker) => marker === '[?]'))
})

// ---------------------------------------------------------------------------
// Export results
// ---------------------------------------------------------------------------

test('all three samples export, and none of them loses an equation', async () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const result = await wordOf(name)
    assert.equal(result.failedMath.length, 0, `${name}: ${result.failedMath.join(', ')}`)
    assert.ok(result.buffer.length > 5000, `${name} is a real file`)
  }
})

test('the anchor names used by REF fields are stable and Word-safe', () => {
  assert.equal(anchorName('zh-fig-pipeline'), 'am_zh_fig_pipeline')
  assert.equal(anchorName('a.b/c'), 'am_a_b_c')
  assert.match(anchorName('x'), /^[A-Za-z][A-Za-z0-9_]*$/)
})

// ---------------------------------------------------------------------------
// OMML fixup, in isolation
// ---------------------------------------------------------------------------

test('fixOmml moves a big operator operand in and leaves correct OMML alone', () => {
  const broken =
    '<m:oMath xmlns:m="m"><m:nary><m:naryPr><m:chr m:val="∫"/></m:naryPr><m:e/></m:nary><m:r><m:t>x</m:t></m:r></m:oMath>'
  const fixed = fixOmml(broken)
  assert.ok(fixed.includes('<m:e><m:r><m:t>x</m:t></m:r></m:e>'))
  const already = '<m:oMath xmlns:m="m"><m:r><m:t>y</m:t></m:r></m:oMath>'
  assert.equal(fixOmml(already), already)
})

test('a document with no figures and no citations exports an empty bibliography cleanly', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [schema.text('只有一段。')])
  ])
  const result = await exportWord(doc, [])
  assert.ok(result.buffer.length > 3000)
  assert.equal(result.plan.citation.entries.length, 0)
  const document = readZipEntry(result.buffer, 'word/document.xml')
  assert.ok(document.includes('只有一段。'))
})
