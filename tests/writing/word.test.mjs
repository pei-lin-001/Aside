import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { unzipSync, strFromU8 } from 'fflate'

import { buildDocx, exportDocx } from '../../src/main/writing/export/word/index.ts'
import { fixOmml, latexToOmml, markUpright, stripMpadded } from '../../src/main/writing/export/word/omml.ts'
import { fitImage, imageSize, loadImage } from '../../src/main/writing/export/word/assets.ts'
import { paragraphStyles, A4, MARGIN, TEXT_WIDTH, STYLE_PRESETS, textWidthPx, wordStyleOptions } from '../../src/main/writing/export/word/styles.ts'
import { resolveLayout } from '../../src/main/writing/export/layout.ts'
import { anchorName } from '../../src/shared/writing/citations/index.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')
const ASSETS = join(FIXTURES, 'assets')

function load(name) {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(
    readFileSync(join(FIXTURES, `references-${name === 'en-paper' ? 'en' : 'zh'}.json`), 'utf8')
  )
  return { ...parseManuscript(file, references), references }
}

function inputOf(name, overrides = {}) {
  const { doc, references } = load(name)
  return { doc, references, assetsDir: ASSETS, baseName: name, ...overrides }
}

async function build(name, options) {
  return buildDocx(inputOf(name), options)
}

function partOf(data, name) {
  const files = unzipSync(data)
  const bytes = files[name]
  assert.ok(bytes, `missing ${name}`)
  return strFromU8(bytes)
}

const documentOf = (data) => partOf(data, 'word/document.xml')
const stylesOf = (data) => partOf(data, 'word/styles.xml')

function styleBlock(styles, id) {
  const match = new RegExp(`<w:style [^>]*w:styleId="${id}"[^>]*>([\\s\\S]*?)</w:style>`).exec(styles)
  assert.ok(match, `style ${id} is defined`)
  return match[1]
}

/** The text a bookmark covers, tags stripped — what a `REF` to it prints. */
function bookmarkText(document, name) {
  const match = new RegExp(
    `<w:bookmarkStart w:name="${name}" w:id="(\\d+)"/>([\\s\\S]*?)<w:bookmarkEnd w:id="\\1"/>`
  ).exec(document)
  return match ? match[2].replace(/<[^>]+>/g, '') : null
}

// ---------------------------------------------------------------------------
// Package structure
// ---------------------------------------------------------------------------

test('an exported .docx is a zip with the parts Word needs', async () => {
  const { data } = await build('zh-proposal')
  for (const name of [
    '[Content_Types].xml',
    'word/document.xml',
    'word/styles.xml',
    'word/numbering.xml',
    '_rels/.rels',
    'word/_rels/document.xml.rels'
  ]) {
    partOf(data, name)
  }
})

test('exportDocx is the frozen contract: one ${baseName}.docx and Chinese warnings', async () => {
  const result = await exportDocx(inputOf('zh-proposal'))
  assert.equal(result.files.length, 1)
  assert.equal(result.files[0].path, 'zh-proposal.docx')
  assert.ok(result.files[0].data instanceof Uint8Array)
  assert.deepEqual(result.warnings, [])
})

// ---------------------------------------------------------------------------
// Styles and page
// ---------------------------------------------------------------------------

test('every style the manuscript uses is a named Word style', async () => {
  const ids = paragraphStyles(STYLE_PRESETS.zh).map((style) => style.id)
  for (const id of [
    'Normal',
    'Title',
    'Heading1',
    'Heading2',
    'Heading3',
    'Caption',
    'TableCaption',
    'Quote',
    'ListParagraph',
    'Bibliography',
    'FootnoteText',
    'TableText',
    'TOCHeading'
  ]) {
    assert.ok(ids.includes(id), `style ${id}`)
  }
  const styles = stylesOf((await build('zh-proposal')).data)
  for (const id of ['Title', 'Heading1', 'Heading2', 'Heading3']) {
    assert.ok(!/2E74B5|1F4D78/i.test(styleBlock(styles, id)), `${id} is not Office blue`)
  }
})

test('the Chinese preset is 宋体 12pt body, 黑体 headings, 1.5 spacing and a 2-character indent', async () => {
  const styles = stylesOf((await build('zh-proposal')).data)
  const normal = styleBlock(styles, 'Normal')
  assert.ok(normal.includes('w:eastAsia="SimSun"'), 'Chinese body font is set as eastAsia')
  assert.ok(normal.includes('w:ascii="Times New Roman"'))
  assert.ok(normal.includes('w:sz w:val="24"'), '12 pt = 24 half-points')
  assert.ok(normal.includes('w:line="360" w:lineRule="auto"'), '1.5 line spacing')
  assert.ok(normal.includes('w:firstLine="480"') && normal.includes('w:firstLineChars="200"'))
  for (const level of [1, 2, 3]) {
    const heading = styleBlock(styles, `Heading${level}`)
    assert.ok(heading.includes('w:eastAsia="SimHei"'), `Heading${level} uses 黑体`)
    assert.ok(heading.includes(`w:outlineLvl w:val="${level - 1}"/>`), 'outline level counts from 0')
  }
})

test('the English preset is Times New Roman 12pt throughout, bold headings, no indent', async () => {
  const styles = stylesOf((await build('en-paper')).data)
  const normal = styleBlock(styles, 'Normal')
  assert.ok(normal.includes('w:eastAsia="Times New Roman"'))
  assert.ok(!normal.includes('SimSun') && !normal.includes('SimHei'))
  assert.ok(normal.includes('w:sz w:val="24"'))
  assert.ok(!normal.includes('w:firstLineChars'), 'English body has no first-line indent')
  const heading = styleBlock(styles, 'Heading1')
  assert.ok(heading.includes('w:eastAsia="Times New Roman"'))
  assert.ok(heading.includes('<w:b/>'), 'English headings are bold')
  assert.ok(!heading.includes('w:b w:val="false"'))
})

test('the Word preset is the shared layout, with Word’s font names for the two roles', () => {
  for (const lang of ['zh', 'en']) {
    const layout = resolveLayout(lang)
    assert.deepEqual(wordStyleOptions(layout), STYLE_PRESETS[lang])
    assert.equal(STYLE_PRESETS[lang].bodySizePt, layout.bodySizePt)
    assert.deepEqual([...STYLE_PRESETS[lang].headingSizesPt], [...layout.headingSizesPt])
    assert.equal(STYLE_PRESETS[lang].lineSpacing, layout.lineSpacing)
    assert.equal(STYLE_PRESETS[lang].firstLineIndentChars, layout.firstLineIndentChars)
    assert.equal(STYLE_PRESETS[lang].headingBold, layout.headingBold)
  }
  // 宋体 body with Times for Latin; 黑体 headings on both scripts.
  assert.deepEqual([STYLE_PRESETS.zh.bodyFontEastAsia, STYLE_PRESETS.zh.bodyFontLatin], ['SimSun', 'Times New Roman'])
  assert.deepEqual(
    [STYLE_PRESETS.zh.headingFontEastAsia, STYLE_PRESETS.zh.headingFontLatin],
    ['SimHei', 'SimHei']
  )
  for (const key of ['bodyFontLatin', 'bodyFontEastAsia', 'headingFontLatin', 'headingFontEastAsia']) {
    assert.equal(STYLE_PRESETS.en[key], 'Times New Roman', `English ${key}`)
  }
  // The role → name table is Word's alone: a layout that swaps the roles swaps
  // the faces Word writes, which a hard-coded preset could not do.
  const swapped = wordStyleOptions({ ...resolveLayout('zh'), fonts: { body: 'sans', heading: 'serif' } })
  assert.equal(swapped.bodyFontEastAsia, 'SimHei')
  assert.equal(swapped.headingFontEastAsia, 'SimSun')
})

test('layout numbers reach the stylesheet, so the .docx and the PDF cannot drift', () => {
  const options = wordStyleOptions(resolveLayout('zh', { bodySizePt: 10, lineSpacing: 2, headingSizesPt: [18, 16, 14] }))
  const styleOf = (id) => paragraphStyles(options).find((style) => style.id === id)
  const normal = styleOf('Normal')
  assert.equal(normal.run.size, 20, '10 pt body is 20 half-points')
  assert.equal(normal.paragraph.spacing.line, 480, '2× line spacing is 480 twips')
  assert.equal(normal.paragraph.indent.firstLine, 400, '2 characters × 10 pt × 20 twips')
  assert.equal(styleOf('Heading1').run.size, 36)
  assert.equal(styleOf('Title').run.size, 36)
})

test('the page is A4 with 2.5 cm margins and a centred page number', async () => {
  const { data } = await build('zh-proposal')
  const document = documentOf(data)
  assert.ok(document.includes('w:w="11906"') && document.includes('w:h="16838"'), 'A4')
  assert.ok(document.includes('w:top="1417"') && document.includes('w:left="1417"'), '2.5 cm margins')
  const rels = partOf(data, 'word/_rels/document.xml.rels')
  const footerId = document.match(/<w:footerReference w:type="default" r:id="([^"]+)"/)[1]
  const target = new RegExp(`Id="${footerId}"[^>]*Target="([^"]+)"`).exec(rels)[1]
  const footer = partOf(data, `word/${target}`)
  assert.ok(footer.includes('<w:jc w:val="center"/>'), 'footer is centred')
  assert.ok(footer.includes('PAGE'), 'footer holds a PAGE field')
})

// ---------------------------------------------------------------------------
// Fields, numbers, cross references
// ---------------------------------------------------------------------------

test('figure and table captions are SEQ fields with the plan’s number cached', async () => {
  const { data, fields } = await build('stress')
  const document = documentOf(data)
  const seqs = [...document.matchAll(/<w:fldSimple w:instr="SEQ (图|表) \\\* ARABIC"><w:r><w:t[^>]*>(\d+)<\/w:t>/g)]
  assert.equal(seqs.length, 3, 'two figures and one table')
  assert.deepEqual(seqs.map((match) => [match[1], match[2]]), [['图', '1'], ['图', '2'], ['表', '1']])
  assert.ok(fields >= seqs.length)
})

test('cross references are REF fields, and every one of them has a bookmark', async () => {
  const { data } = await build('stress')
  const document = documentOf(data)
  const names = [...document.matchAll(/REF (\S+) \\h/g)].map((match) => match[1])
  assert.ok(names.length >= 4, 'every cross_ref becomes a REF field')
  for (const name of new Set(names)) {
    assert.ok(document.includes(`w:name="${name}"`), `bookmark ${name} exists`)
  }
  assert.ok(names.includes('am_st_fig_1'))
})

test('a document without heading numbering writes text, not a REF to an empty bookmark', async () => {
  const doc = schema.node('doc', { lang: 'en', headingNumbering: false }, [
    schema.node('heading', { level: 1, id: 'intro' }, [schema.text('Introduction')]),
    schema.node('paragraph', null, [schema.text('See '), schema.node('cross_ref', { target: 'intro', form: 'number' })])
  ])
  const { data } = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'unnumbered' })
  const document = documentOf(data)
  // A REF to a bookmark that holds nothing prints "Error! Reference source not
  // found." in Word, so an unnumbered heading is referenced by its words: the
  // plan resolved them, and all four exports print the same.
  assert.ok(document.includes('w:name="am_intro"'), 'the heading is still an anchor for the TOC')
  assert.ok(!document.includes('REF am_intro'), 'no field to a heading with no number')
  assert.match(document, /<w:t[^>]*>Introduction<\/w:t>/)
})

test('a REF to a deleted object degrades to plain text instead of an error message', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [schema.text('见图'), schema.node('cross_ref', { target: 'gone', form: 'label' })])
  ])
  const { data } = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'gone' })
  const document = documentOf(data)
  assert.ok(!document.includes('REF am_gone'))
  assert.ok(document.includes('??'))
})

test('the anchor names used by fields are stable and Word-safe', () => {
  assert.equal(anchorName('zh-fig-pipeline'), 'am_zh_fig_pipeline')
  assert.equal(anchorName('a.b/c'), 'am_a_b_c')
  assert.match(anchorName('x'), /^[A-Za-z][A-Za-z0-9_]*$/)
})

// ---------------------------------------------------------------------------
// Equations
// ---------------------------------------------------------------------------

test('display equations are native OMML with SEQ-numbered, bookmarked numbers', async () => {
  const { data } = await build('stress')
  const document = documentOf(data)
  const bodies = [...document.matchAll(/<m:oMath[^>]*>([\s\S]*?)<\/m:oMath>/g)].map((match) => match[1])
  assert.ok(bodies.length >= 4, 'inline and display equations are OMML')
  for (const body of bodies) {
    // mathml2omml 0.5.0 leaves the operand of a big operator outside `m:e`,
    // which Word draws as an empty box; `fixOmml` moves it in, so an n-ary
    // operator may not keep an empty operand.
    if (body.includes('<m:nary>')) assert.ok(!/<m:e\/><\/m:nary>/.test(body), 'big operator has its operand')
  }
  // Equation numbers are SEQ fields too, cached with the plan's number, so
  // Word renumbers them when one is inserted above.
  const seqs = [...document.matchAll(/<w:fldSimple w:instr="SEQ 式 \\\* ARABIC"><w:r><w:t[^>]*>(\d+)<\/w:t>/g)]
  assert.deepEqual(seqs.map((match) => match[1]), ['1', '2'])
  assert.equal(bookmarkText(document, 'am_st_eq_1'), '(1)')
  assert.equal(bookmarkText(document, 'am_st_eq_2'), '(2)')
})

test('fixOmml moves a big operator operand in and leaves correct OMML alone', () => {
  const broken =
    '<m:oMath xmlns:m="m"><m:nary><m:naryPr><m:chr m:val="∫"/></m:naryPr><m:e/></m:nary><m:r><m:t>x</m:t></m:r></m:oMath>'
  const fixed = fixOmml(broken)
  assert.ok(fixed.includes('<m:e><m:r><m:t>x</m:t></m:r></m:e>'))
  const already = '<m:oMath xmlns:m="m"><m:r><m:t>y</m:t></m:r></m:oMath>'
  assert.equal(fixOmml(already), already)
  assert.equal(latexToOmml('\\frac{'), null, 'a parse failure is reported, not thrown')

  // Consecutive big operators nest: the inner sum takes the operand before the
  // outer one takes the inner one, or the inner sum keeps an empty box.
  const nested = latexToOmml('\\sum_{i=1}^{n}\\sum_{j=1}^{m} x_{ij}')
  assert.ok(nested)
  assert.equal((nested.match(/<m:nary>/g) ?? []).length, 2)
  assert.ok(!nested.includes('<m:e/>'), 'every big operator has its operand')
})

test('multi-letter identifiers are marked upright, function names are not', () => {
  // MathML already renders a multi-letter `<mi>` upright; mathml2omml only
  // sees it with `mathvariant="normal"`. `\mathrm{pre}` is exactly that case.
  assert.equal(markUpright('<mi>pre</mi>'), '<mi mathvariant="normal">pre</mi>')
  assert.equal(markUpright('<mi>x</mi>'), '<mi>x</mi>', 'single letters stay italic variables')
  assert.equal(markUpright('<mi mathvariant="bold">v</mi>'), '<mi mathvariant="bold">v</mi>', 'an explicit variant wins')
  // A function name is followed by U+2061 and has to stay bare, or the import
  // side would read `\sin` back as `\mathrm{sin}`.
  assert.equal(markUpright('<mi>sin</mi><mo>⁡</mo>'), '<mi>sin</mi><mo>⁡</mo>')
  // Bold text arrives as math-alphanumeric code points; those keep their glyph.
  assert.equal(markUpright('<mi>𝐚𝐛</mi>'), '<mi>𝐚𝐛</mi>')
})

test('the exported OMML says "upright" with m:nor and no bogus style', () => {
  const omml = latexToOmml('\\mathrm{pre}(\\cdot)')
  assert.ok(omml, 'conversion succeeds')
  assert.match(omml, /<m:nor\/>/)
  assert.doesNotMatch(omml, /undefined/)
  assert.doesNotMatch(omml, /<m:sty /)

  const stray = '<m:r><m:rPr><m:nor/><m:sty m:val="undefined"/></m:rPr><m:t>d</m:t></m:r>'
  assert.equal(fixOmml(stray), '<m:r><m:rPr><m:nor/></m:rPr><m:t>d</m:t></m:r>')
})

test('temml’s mpadded is rewritten to mrow, so mathml2omml no longer warns', () => {
  assert.equal(stripMpadded('<mpadded lspace="0"><mi>x</mi></mpadded>'), '<mrow lspace="0"><mi>x</mi></mrow>')
  assert.equal(stripMpadded('<mpadded/>'), '<mrow/>')
  assert.equal(stripMpadded('<mroot><mi>x</mi></mroot>'), '<mroot><mi>x</mi></mroot>', 'other elements untouched')

  // These are the two fixture formulas that used to print
  // "Type not supported: mpadded" from the converter on export.
  const warn = console.warn
  const seen = []
  console.warn = (...args) => seen.push(args.join(' '))
  try {
    for (const latex of ['\\mathrm{pre}(\\cdot)', '\\left|\\{u\\in V\\}\\right|', '\\sqrt{\\pi}']) {
      const omml = latexToOmml(latex)
      assert.ok(omml, latex)
      assert.ok(omml.includes('m:oMath'), latex)
    }
  } finally {
    console.warn = warn
  }
  assert.deepEqual(seen, [], 'no converter warnings on stderr')
})

test('a formula that cannot convert keeps its LaTeX and adds one Chinese warning', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [schema.text('坏公式'), schema.node('math_inline', { latex: '\\frac{' })]),
    schema.node('math_display', { id: 'bad', latex: '\\unknowncommand{x}' })
  ])
  const result = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'badmath' })
  assert.equal(result.mathFailures.length, 2)
  assert.deepEqual(result.warnings, ['2 条公式未能转换'])
  const document = documentOf(result.data)
  assert.ok(document.includes('$\\frac{$'), 'the source stays visible')
  assert.ok(document.includes('$\\unknowncommand{x}$'))
})

// ---------------------------------------------------------------------------
// Footnotes, lists, tables
// ---------------------------------------------------------------------------

test('footnotes are real footnotes, with the Footnote Text style', async () => {
  const { data } = await build('zh-proposal')
  const footnotes = partOf(data, 'word/footnotes.xml')
  const document = documentOf(data)
  assert.ok(document.includes('<w:footnoteReference'), 'the body has a footnote reference run')
  assert.ok(footnotes.includes('实验使用 3 万字的文稿'), 'the body text lives in footnotes.xml')
  assert.ok(!document.includes('实验使用 3 万字的文稿'), 'and not in the main body')
  assert.ok(footnotes.includes('w:pStyle w:val="FootnoteText"'))
  assert.ok(footnotes.includes('w:rStyle w:val="FootnoteReference"'))
})

test('lists use Word numbering, and an ordered list keeps its start number', async () => {
  const { data } = await build('stress')
  const document = documentOf(data)
  const numbering = partOf(data, 'word/numbering.xml')
  const ids = [...document.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((match) => match[1])
  assert.ok(new Set(ids).size >= 2, 'the bullet and ordered lists are different lists')
  assert.ok(numbering.includes('w:numFmt w:val="bullet"'))
  assert.ok(numbering.includes('w:numFmt w:val="decimal"'))
  assert.ok(/<w:start w:val="3"\/>/.test(numbering), 'the ordered list starts at 3')
})

test('a merged cell is written as gridSpan / vMerge, and the grid stays rectangular', async () => {
  const { data } = await build('stress')
  const document = documentOf(data)
  const table = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(document)[0]
  assert.ok(table.includes('<w:gridSpan w:val="2"/>'), 'horizontal merge')
  assert.ok(table.includes('<w:vMerge w:val="restart"/>'), 'vertical merge start')
  assert.ok(table.includes('<w:vMerge w:val="continue"/>'), 'vertical merge continuation')
  assert.ok(table.includes('<w:gridSpan w:val="4"/>'), 'four-column merge')
})

test('header rows repeat on every page and no row is split across pages', async () => {
  const { data } = await build('stress')
  const document = documentOf(data)
  assert.ok(document.includes('<w:tblHeader/>'), 'header row repeats')
  const rows = document.split('<w:tr>').length - 1
  const noSplit = document.split('<w:cantSplit/>').length - 1
  assert.ok(rows >= 4)
  assert.equal(noSplit, rows, 'every row is kept whole')
})

test('a three-line table: thick top and bottom rules, a thin rule under the header', async () => {
  const { data } = await build('zh-proposal')
  const document = documentOf(data)
  const table = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(document)[0]
  assert.ok(table.includes('<w:top w:val="single" w:color="000000" w:sz="12"/>'))
  assert.ok(table.includes('<w:bottom w:val="single" w:color="000000" w:sz="12"/>'))
  assert.ok(table.includes('<w:insideH w:val="none"'))
  assert.ok(table.includes('<w:tcBorders><w:bottom w:val="single" w:color="000000" w:sz="6"/>'), 'header rule')
  assert.ok(table.includes('w:pStyle w:val="TableText"'), 'cell text has its own style')
})

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

test('images are read from assets/, keep their own ratio and fit the text column', async () => {
  const proposal = await build('zh-proposal')
  const extent = /<wp:extent cx="(\d+)" cy="(\d+)"\/>/.exec(documentOf(proposal.data))
  assert.ok(extent)
  // 480 × 200 px at 96 dpi → EMU at 9525 per pixel.
  assert.deepEqual([Number(extent[1]), Number(extent[2])], [480 * 9525, 200 * 9525])

  const stress = await build('stress')
  const extents = [...documentOf(stress.data).matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((match) => [
    Number(match[1]) / 9525,
    Number(match[2]) / 9525
  ])
  assert.equal(extents.length, 2)
  for (const [width, height] of extents) {
    assert.ok(width <= textWidthPx(), 'never wider than the text column')
    assert.ok(Math.abs(height / width - 200 / 480) < 0.01, 'the file’s own ratio is kept')
  }
  assert.equal(extents[1][0], textWidthPx(), 'an oversized picture is scaled down to the column')
})

test('a missing image becomes alt text and one warning, not a failed export', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('figure', { id: 'fig' }, [
      schema.node('image', { src: 'assets/not-here.png', alt: '示意图', width: 300, height: 200 }),
      schema.node('figure_caption', null, [schema.text('缺失的图')])
    ])
  ])
  const result = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'missing' })
  assert.deepEqual(result.warnings, ['1 张图片未能读取'])
  assert.ok(documentOf(result.data).includes('示意图'))
})

test('image helpers read the real file size and refuse to leave assets/', () => {
  const image = loadImage(ASSETS, 'assets/architecture.png')
  assert.ok(image)
  assert.equal(image.kind, 'png')
  assert.deepEqual([image.width, image.height], [480, 200])
  assert.equal(loadImage(ASSETS, '../document.json'), null)
  assert.equal(loadImage(ASSETS, 'assets/../../../etc/passwd'), null)
  const bytes = new Uint8Array(readFileSync(join(ASSETS, 'photo.png')))
  assert.deepEqual(imageSize(bytes), { width: 480, height: 200 })

  // A 2000 px wide picture is scaled to the column; a small one keeps its size.
  assert.deepEqual(fitImage({ naturalWidth: 2000, naturalHeight: 1000, requestedWidth: 640, maxWidth: 604 }), {
    width: 604,
    height: 302
  })
  assert.deepEqual(fitImage({ naturalWidth: 300, naturalHeight: 200, requestedWidth: 0, maxWidth: 604 }), {
    width: 300,
    height: 200
  })
  assert.deepEqual(
    fitImage({ naturalWidth: 400, naturalHeight: 3000, requestedWidth: 400, maxWidth: 604, maxHeight: 900 }),
    { width: 120, height: 900 }
  )
})

// ---------------------------------------------------------------------------
// Bibliography
// ---------------------------------------------------------------------------

test('the bibliography prints the citation module’s entries with a hanging indent', async () => {
  const { data, plan } = await build('zh-proposal')
  const document = documentOf(data)
  assert.ok(plan.citation.entries.length > 0)
  for (const entry of plan.citation.entries) {
    assert.ok(document.includes(entry.text), `entry ${entry.id}`)
    assert.ok(document.includes(`>${entry.label}</w:t>`), `label ${entry.label}`)
  }
  const bibliography = styleBlock(stylesOf(data), 'Bibliography')
  assert.ok(bibliography.includes('w:left="419"') && bibliography.includes('w:hanging="419"'))
  assert.ok(document.includes('<w:tab w:val="left" w:pos="420"/>'), 'entries align on the hanging line')
  assert.ok(document.includes('<w:tab/></w:r>'), 'the label and the entry are separated by a real tab')
})

// ---------------------------------------------------------------------------
// Table of contents (opt-in)
// ---------------------------------------------------------------------------

test('the toc node puts a Heading 1–3 field where the author placed it, filled from the headings', async () => {
  // The fixture's `toc` sits right after the title, which is where a proposal
  // puts it; the field is a real Word TOC over Heading 1–3.
  const built = await build('zh-proposal')
  const document = documentOf(built.data)
  assert.ok(document.includes('TOC \\h \\o &quot;1-3&quot;'), 'a real TOC field over Heading 1–3')
  assert.ok(document.includes('<w:pageBreakBefore/>'), 'the TOC starts on its own page')
  assert.ok(document.includes('<w:t xml:space="preserve">目录</w:t>'))
  // Filled before Word updates it: the entries carry the numbering the body prints.
  assert.ok(document.includes('研究背景与意义'), 'entries are filled from the headings')
  assert.ok(document.includes('摘要'), 'an unnumbered heading is listed by its words')
  const toc = document.slice(document.indexOf('w:sdt'), document.indexOf('</w:sdt>'))
  assert.ok(!toc.includes('>目录<'), 'the TOC does not list its own title')
  // The pre-filled entries link to the headings' own bookmarks, so a click in
  // the list jumps to the section before Word has ever updated the field.
  assert.match(toc, /w:anchor="am_zh_h1_background"/)
  assert.ok(document.includes('w:name="am_zh_h1_background"'), 'the heading carries the bookmark')

  // No node, no list: the document says where its front matter is.
  const withoutNode = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('title', null, [schema.text('无目录')]),
    schema.node('heading', { level: 1, id: 'h' }, [schema.text('一')]),
    schema.node('paragraph', null, [schema.text('正文')])
  ])
  const bare = await buildDocx({ doc: withoutNode, references: [], assetsDir: ASSETS, baseName: 'bare' })
  assert.ok(!documentOf(bare.data).includes('TOC \\h'), 'no toc node, no field')

  // The old option still works for a caller that predates the node.
  const asked = await buildDocx({ doc: withoutNode, references: [], assetsDir: ASSETS, baseName: 'bare' }, { toc: true })
  assert.ok(documentOf(asked.data).includes('TOC \\h'), 'options.toc still inserts one')
})

test('the package asks Word to update fields when the document opens', async () => {
  // The cached values are already right; this is what makes Word renumber and
  // repaginate after the reader edits, which is the difference between a TOC
  // that keeps saying "3" and one that follows the document.
  const built = await build('zh-proposal')
  const settings = partOf(built.data, 'word/settings.xml')
  assert.match(settings, /<w:updateFields(?:\s+w:val="(?:true|1)")?\s*\/>/, 'settings.xml asks for an update')
})

test('an unnumbered heading gets no number in Word, and a cross-ref to it prints its words', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('heading', { level: 1, id: 'a' }, [schema.text('一')]),
    schema.node('heading', { level: 1, id: 'abs', numbered: false }, [schema.text('摘要')]),
    schema.node('heading', { level: 1, id: 'b' }, [schema.text('二')]),
    schema.node('paragraph', null, [
      schema.text('见'),
      schema.node('cross_ref', { target: 'abs', form: 'label' })
    ])
  ])
  const result = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'loose' })
  const document = documentOf(result.data)
  const headings = [...document.matchAll(/<w:pStyle w:val="Heading1"\/>([\s\S]*?)<\/w:p>/g)].map((match) =>
    [...match[1].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((run) => run[1]).join('')
  )
  assert.deepEqual(headings, ['1　一', '摘要', '2　二'], 'the unnumbered heading prints no number')
  // The field has no bookmark for a heading without a number, so the run is
  // literal text: "见摘要" and never "见节 ".
  assert.match(document, /<w:t[^>]*>摘要<\/w:t>/)
  // Word cannot REF a heading's words, so no bookmark is written for it.
  assert.ok(!document.includes('REF _Ref'), 'no REF field to a numberless heading')
})

// ---------------------------------------------------------------------------
// All three samples
// ---------------------------------------------------------------------------

test('all three samples export, and none of them loses a formula', async () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const result = await build(name)
    assert.deepEqual(result.mathFailures, [], `${name}: ${result.mathFailures.join(', ')}`)
    assert.deepEqual(result.warnings, [], name)
    assert.ok(result.data.length > 5000, `${name} is a real file`)
    assert.ok(result.fields >= 3, `${name} has fields`)
  }
})

test('a document with no figures, citations or title still exports cleanly', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('paragraph', null, [schema.text('只有一段。')])
  ])
  const { data, plan } = await buildDocx({ doc, references: [], assetsDir: ASSETS, baseName: 'plain' })
  assert.ok(data.length > 3000)
  assert.deepEqual(plan.citation.entries, [])
  assert.ok(documentOf(data).includes('只有一段。'))
})
