import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { generateTypst } from '../../src/main/writing/export/typst/source.ts'
import { exportPdf, exportPdfWith, fontWarnings, pdfEnvironment } from '../../src/main/writing/export/typst/index.ts'
import { translateMath } from '../../src/main/writing/export/typst/latexMath.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'
import { minDuration } from '../helpers/timing.mjs'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')
const ASSETS = join(FIXTURES, 'assets')
const WORKSPACE = join(import.meta.dirname, '..', '..')

function load(name) {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(
    readFileSync(join(FIXTURES, `references-${name === 'en-paper' ? 'en' : 'zh'}.json`), 'utf8')
  )
  return { ...parseManuscript(file, references), references }
}

const inputOf = (name) => ({ ...load(name), assetsDir: ASSETS, baseName: name })

function pageCount(pdf) {
  // Typst writes the page tree count; `pdfinfo` would do the same, but tests
  // should not depend on poppler being installed.
  const text = Buffer.from(pdf).toString('latin1')
  const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]))
  assert.ok(counts.length, 'the PDF has a page tree')
  return Math.max(...counts)
}

// ---------------------------------------------------------------------------
// Source generation
// ---------------------------------------------------------------------------

test('the prelude sets Word’s page: A4, 2.5 cm, centred page numbers', () => {
  const { source } = generateTypst(inputOf('zh-proposal'))
  assert.match(source, /paper: "a4"/)
  assert.match(source, /margin: 2\.5cm/)
  assert.match(source, /number-align: center/)
  // Bundled faces only: no system font may be named anywhere in the source.
  assert.match(source, /font: \("Libertinus Serif", "Noto Serif SC"\)/)
  assert.match(source, /font: \("Libertinus Serif", "Noto Sans SC"\)/)
  assert.doesNotMatch(source, /SimSun|SimHei|Songti|Times New Roman/)
})

test('headings are numbered from Typst counters, not from the plan', () => {
  const { source, plan } = generateTypst(inputOf('zh-proposal'))
  assert.match(source, /numbering: "1\.1\.1"/)
  // A heading is written as `= text <label>`; the level of the `=` signs is the
  // only thing that decides 1 / 1.1 / 1.1.1. The fixture opens with an
  // unnumbered 摘要, so the first `=` heading is 1 研究背景与意义.
  const numbered = plan.blocks.filter((block) => block.kind === 'heading' && block.numbered)
  assert.match(source, new RegExp(`^= ${numbered[0].runs[0].text}`, 'm'))
  // The number itself must not be in the source: two sources of numbering is
  // exactly how a PDF and a .docx drift apart.
  for (const block of numbered) {
    assert.doesNotMatch(source, new RegExp(`^= ${block.number}\\s`, 'm'))
  }
})

test('an unnumbered heading is written with numbering: none, and the counter resumes after it', () => {
  const { source, plan } = generateTypst(inputOf('zh-proposal'))
  const loose = plan.blocks.find((block) => block.kind === 'heading' && !block.numbered)
  assert.ok(loose, 'the fixture has an unnumbered 摘要')
  assert.match(source, new RegExp(`^#heading\\(numbering: none, level: 1\\)\\[${loose.runs[0].text}\\]`, 'm'))
  // The next numbered section must still read 1. Typst steps the counter at the
  // heading, so the restored value is the one *before* it — 0 for section 1.
  const next = plan.blocks.find((block) => block.kind === 'heading' && block.numbered)
  assert.equal(next.number, '1')
  assert.match(source, /#counter\(heading\)\.update\(\(0,\)\)/)
})

test('a skipped number restores the counter one step back, at any level', () => {
  // Generated from a small document rather than the fixture: the interesting
  // shape is an unnumbered *second*-level heading whose next numbered heading is
  // 1.1, where "restore the next number" and "restore one before it" differ by a
  // whole section. Measured against the compiler — see the PDF check.
  const doc = manuscriptSchema.nodeFromJSON({
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'heading', attrs: { level: 1, id: 'h1' }, content: [{ type: 'text', text: '一' }] },
      { type: 'heading', attrs: { level: 2, id: 'h2', numbered: false }, content: [{ type: 'text', text: '附注' }] },
      { type: 'heading', attrs: { level: 2, id: 'h3' }, content: [{ type: 'text', text: '一节' }] }
    ]
  })
  const generated = generateTypst({ doc, references: [], assetsDir: '/tmp', baseName: 'counter' })
  // 附注 sits under section 1 and the heading after it is 1.1: the restored
  // counter is (1, 0), so the next heading steps to 1.1 and not 1.2.
  assert.match(generated.source, /#counter\(heading\)\.update\(\(1, 0,\)\)/)
})

test('the toc block becomes #outline at the place the author put it', () => {
  const { source, plan } = generateTypst(inputOf('zh-proposal'))
  // Front matter starts its own page, but weakly: a list that is already the
  // first block must not leave a blank page in front of it.
  assert.match(source, /#pagebreak\(weak: true\)\n#outline\(depth: 3\)/)
  // The outline sits right where the toc node is: after the title, before the
  // first section, and it prints no heading of its own.
  const title = source.indexOf('#align(center)')
  const outline = source.indexOf('#outline(')
  const abstract = source.indexOf('#heading(numbering: none')
  assert.ok(title < outline && outline < abstract)
  // The list's own entries are not written as text: Typst derives them.
  assert.doesNotMatch(source, /1\\u3000研究背景与意义/)
  void plan
})

test('a long table repeats its header row on every page', () => {
  const { source } = generateTypst(inputOf('stress'))
  assert.match(source, /kind: table/)
  assert.match(source, /table\.header\(/)
  // The header block has to come before the body rows, or Typst repeats nothing.
  const header = source.indexOf('table.header(')
  const caption = source.indexOf('caption:', header)
  assert.ok(header > 0 && caption > header)
})

test('a long table continues across pages with its header, instead of being cut off', async () => {
  // `#show figure: set block(breakable: false)` keeps a caption with its figure,
  // but applied to a table it silently *drops* every row past the first page —
  // measured on a 180-row table: 25 rows printed. The prelude therefore makes
  // tables breakable again, which is what `table.header` is for.
  const { source } = generateTypst(inputOf('zh-proposal'))
  assert.match(source, /#show figure\.where\(kind: table\): set block\(breakable: true\)/)
  assert.match(source, /table\.header\(/)

  // And the rule really does keep the rows: the same document, one table of
  // 180 rows, compiles to several pages with the header repeated on each.
  const { NodeCompiler } = await import('@myriaddreamin/typst-ts-node-compiler')
  const rows = Array.from({ length: 180 }, (_, index) => `    [行 ${index + 1}], [${index * 7}], [${index * 13}],`)
  const prelude = source.slice(0, source.indexOf('#align(center)'))
  const document = `${prelude}
#figure(kind: table, table(
  columns: (1fr, 1fr, 1fr),
  table.header([名称], [数量], [合计]),
${rows.join('\n')}
), caption: [一张很长的表])
`
  const compiler = NodeCompiler.create({
    workspace: WORKSPACE,
    fontArgs: [{ fontPaths: [join(WORKSPACE, 'resources', 'fonts')] }]
  })
  const result = compiler.compile({ mainFileContent: document })
  if (result.hasError()) result.printErrors()
  assert.equal(result.hasError(), false)
  const pdf = compiler.pdf({ mainFileContent: document })
  const pages = pageCount(Buffer.from(pdf))
  assert.ok(pages > 1, `a 180-row table spans pages (got ${pages})`)
})

test('figures are images from the assets folder, shadowed under a neutral name', () => {
  const { source, shadows } = generateTypst(inputOf('zh-proposal'))
  assert.match(source, /image\("\/__image1\.png"/)
  assert.equal(shadows.size, 1)
  assert.ok(shadows.get('__image1.png').length > 1000)
  // The manuscript's own path never reaches the generated source.
  assert.doesNotMatch(source, /assets\/pipeline\.png/)
})

test('a missing image becomes a labelled placeholder, not a crash', () => {
  const input = { ...inputOf('zh-proposal'), assetsDir: join(FIXTURES, 'nowhere') }
  const { source, shadows } = generateTypst(input)
  assert.equal(shadows.size, 0)
  assert.match(source, /block\(fill: luma\(244\)/)
})

test('the bibliography is inline text in the citation module’s order', () => {
  const { source, plan } = generateTypst(inputOf('zh-proposal'))
  assert.match(source, /#grid\(/)
  for (const entry of plan.blocks.find((block) => block.kind === 'bibliography').entries) {
    assert.ok(source.includes(entry.label), `label ${entry.label} printed`)
    assert.ok(source.includes(entry.text.slice(0, 40)), `entry ${entry.id} printed`)
  }
})

test('the .bib is written beside the PDF, in the same order', () => {
  const { bib, plan } = generateTypst(inputOf('zh-proposal'))
  const entries = plan.blocks.find((block) => block.kind === 'bibliography').entries
  for (const entry of entries) assert.match(bib, new RegExp(`@\\w+\\{${entry.id},`))
})

// ---------------------------------------------------------------------------
// Maths
// ---------------------------------------------------------------------------

test('the fixtures translate with no lost formula', () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const { failedMath } = generateTypst(inputOf(name))
    assert.deepEqual(failedMath, [], `${name} has no untranslatable formula`)
  }
})

test('a formula with no Typst equivalent keeps its LaTeX and is counted', async () => {
  // `\foobar` is not a Typst command; the translator must say so rather than
  // emitting something that fails the whole compile.
  const translated = translateMath('\\foobar{x}')
  assert.ok(translated.problem, 'the translator reports a problem')
  assert.match(translated.source, /foobar/)

  // And the exporter turns that count into the reader-facing warning. The
  // fixture file is edited as JSON: `doc.toJSON()` is the document node only,
  // and `parseManuscript` wants the envelope around it.
  const file = JSON.parse(readFileSync(join(FIXTURES, 'zh-proposal.json'), 'utf8'))
  const references = JSON.parse(readFileSync(join(FIXTURES, 'references-zh.json'), 'utf8'))
  // Exactly one formula, so the count in the warning is this one and not "all
  // of them": a bug that drops every formula would still pass a loose test.
  let replaced = 0
  const broken = JSON.parse(JSON.stringify(file), (key, value) => {
    if (key !== 'latex' || typeof value !== 'string' || replaced > 0) return value
    replaced += 1
    return '\\foobar{x}'
  })
  assert.equal(replaced, 1)
  const input = { ...parseManuscript(broken, references), references, assetsDir: ASSETS, baseName: 'broken' }
  const output = await exportPdfWith(input, { env: { packaged: false, appPath: WORKSPACE } })
  assert.equal(output.warnings.length, 1)
  assert.match(output.warnings[0], /^1 条公式未能转换/)
  assert.ok(output.files[0].data.length > 10_000, 'the PDF still compiles')
})

test('a short list is kept on one page; a longer one may break', () => {
  const doc = (count) =>
    manuscriptSchema.node('doc', { lang: 'zh', headingNumbering: false }, [
      manuscriptSchema.node(
        'ordered_list',
        { order: 1 },
        Array.from({ length: count }, (_, index) =>
          manuscriptSchema.node('list_item', null, [
            manuscriptSchema.node('paragraph', null, [manuscriptSchema.text(`第 ${index + 1} 项`)])
          ])
        )
      )
    ])
  const input = (count) => ({
    doc: doc(count),
    references: [],
    assetsDir: ASSETS,
    baseName: 'list'
  })
  const short = generateTypst(input(3)).source
  assert.match(short, /#block\(breakable: false\)\[/, '三项的列表没有被锁成一页')
  assert.match(short, /第 3 项/)
  const long = generateTypst(input(5)).source
  assert.doesNotMatch(long, /#block\(breakable: false\)\[/, '长列表也被锁成了一页')
})

test('maths that TeX writes but Typst does not still translate', () => {
  const cases = [
    ['\\tau(v)', 'tau (v)'],
    ['N(v)=\\left|\\{u\\in V \\mid \\tau(u)=\\tau(v)\\}\\right|', null],
    ['C(n)=O(n\\log n)', null],
    ['\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}', null],
    ['\\int_0^\\infty e^{-x^2}\\,\\mathrm{d}x', null]
  ]
  for (const [latex, expected] of cases) {
    const { source, problem } = translateMath(latex)
    assert.equal(problem, null, `${latex} translates`)
    if (expected) assert.equal(source, expected)
    // Never the original LaTeX: a `\` in Typst maths is an escape, and would
    // compile into something that is not the formula.
    assert.doesNotMatch(source, /\\[a-zA-Z]+/)
  }
})

// ---------------------------------------------------------------------------
// Chinese punctuation
// ---------------------------------------------------------------------------

/**
 * Compiles one document with the bundled fonts, the way an export does.
 *
 * The prelude of the fixture export is reused rather than a hand-written one:
 * the question these tests ask is what the *export's* settings do to a comma.
 */
async function compileTypst(document) {
  const { NodeCompiler } = await import('@myriaddreamin/typst-ts-node-compiler')
  const compiler = NodeCompiler.create({
    workspace: WORKSPACE,
    fontArgs: [{ fontPaths: [join(WORKSPACE, 'resources', 'fonts')] }]
  })
  const compiled = compiler.compile({ mainFileContent: document })
  if (compiled.hasError()) compiled.printErrors()
  assert.equal(compiled.hasError(), false, 'the document compiles')
  return { compiler, compiled }
}

/** The `#set` rules of a fixture export, without the manuscript. */
function preludeOf(name) {
  const { source } = generateTypst(inputOf(name))
  return source.slice(0, source.indexOf('#align(center)'))
}

/**
 * The advance of every `，` in a document, in pt, in source order.
 *
 * `pdftotext -bbox` reports word boxes and a Chinese sentence is one word, so
 * the two glyph origins are read from Typst itself: the comma and the character
 * after it are each put in a `#[…]` block carrying a label, a trailing `context`
 * block reports both positions through `metadata`, and `query` hands them back.
 * Wrapping a character in `#[…]` leaves the layout alone — measured: the same
 * advances with and without it — so this is the comma the reader gets.
 *
 * A comma that ends a line has no advance to measure and is reported as null.
 */
async function commaAdvances(text, prelude) {
  const fields = []
  let labelled = ''
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const next = text[i + 1]
    if (char === '，' && next && /[\u4e00-\u9fff]/.test(next)) {
      count += 1
      labelled += `#[，]#label("c${count}")#[${next}]#label("n${count}")`
      fields.push(`c${count}: locate(<c${count}>).position(), n${count}: locate(<n${count}>).position()`)
      i += 1
    } else {
      labelled += char
    }
  }
  assert.ok(count > 0, 'the paragraph has commas to measure')
  const { compiler, compiled } = await compileTypst(
    `${prelude}\n${labelled}\n#context [\n  #metadata((\n    ${fields.join(',\n    ')}\n  )) <commas>\n]\n`
  )
  const [positions] = compiler.query(compiled.result, { selector: '<commas>', field: 'value' })
  const advances = []
  for (let i = 1; i <= count; i++) {
    const comma = positions[`c${i}`]
    const next = positions[`n${i}`]
    // `x` is a length: "38.17pt". Positions on different lines are not an advance.
    const sameLine = comma.page === next.page && comma.y === next.y
    advances.push(sameLine ? Number.parseFloat(next.x) - Number.parseFloat(comma.x) : null)
  }
  return advances
}

// A paragraph of the kind the PDF used to break badly: about four lines in the
// 16 cm column, commas in the middle of sentences and none of them next to
// another mark, so every one of them must keep a whole character of width.
const PUNCTUATION_PARAGRAPH =
  '基于结构化文档模型的方法把结构与外观分离，源文件只记录这一段是二级标题的文本，导出时再由各目标格式的渲染器决定外观，' +
  '这种分离让同一份内容可以在不同的输出格式之间迁移，而不会出现格式错乱，本文的实验也验证了这一点，存储与导出的边界保持清晰。'

test('a full-width comma keeps its 1em advance in a justified line (zh)', async () => {
  // Typst's default (Knuth-Plass) breaker fills a Chinese line by squeezing the
  // blank after a full-width comma: a 12pt comma advanced 6.62pt, which prints
  // it like a Latin comma followed by a space. The prelude therefore asks for
  // the greedy breaker, which fills to the natural width and justifies by letter
  // spacing alone, as Word does; this test measures the comma itself.
  const prelude = preludeOf('zh-proposal')

  const advances = await commaAdvances(PUNCTUATION_PARAGRAPH, prelude)
  const measured = advances.filter((advance) => advance !== null)
  assert.ok(measured.length >= 4, `measured ${measured.length} commas mid-line`)
  for (const advance of measured) {
    // 12pt body text: a full-width comma is one em. A justified line adds up to
    // ~0.3pt of letter spacing per character (measured 12.26–12.28), while a
    // squeezed comma is at least 1.3pt short (measured 9.54 as the kindest),
    // so half a point separates the two.
    assert.ok(Math.abs(advance - 12) < 0.6, `comma advance ${advance.toFixed(2)}pt is one em`)
  }
  assert.match(prelude, /linebreaks: "simple"/, 'Chinese lines are broken greedily')
})

test('the greedy breaker is what keeps the comma wide, not a narrower column', async () => {
  // The same paragraph under the optimiser, to pin *why* the prelude asks for
  // `linebreaks: "simple"`: if a Typst upgrade stops squeezing the punctuation,
  // this test is the reminder that the workaround can go.
  const prelude = preludeOf('zh-proposal').replace('  linebreaks: "simple",', '  linebreaks: "optimized",')
  const advances = (await commaAdvances(PUNCTUATION_PARAGRAPH, prelude)).filter((a) => a !== null)
  assert.ok(
    advances.some((advance) => advance < 11),
    `the optimiser squeezes at least one comma (${advances.map((a) => a.toFixed(1)).join(', ')})`
  )
})

test('English keeps Typst’s optimiser, which has no full-width punctuation', () => {
  assert.doesNotMatch(preludeOf('en-paper'), /linebreaks: "simple"/)
})

test('consecutive punctuation still closes up by half an em', async () => {
  // GB/T 15834 and every Chinese word processor set 」「 with one of the two
  // blanks removed, and that rule is Typst's own — it is not the justification
  // squeeze this file turned off, so it has to survive. Two characters either
  // side of the pair are labelled (wrapping the pair itself would split it into
  // separate runs, and then Typst has nothing to close up): 甲 + 」 + 「 spans
  // 2.5 em instead of 3.
  const prelude = preludeOf('zh-proposal')
  const { compiler, compiled } = await compileTypst(
    `${prelude}\n短句#[甲]#label("before")」「#[乙]#label("after")短句\n` +
      '#context [\n  #metadata((before: locate(<before>).position(), after: locate(<after>).position())) <pair>\n]\n'
  )
  const [positions] = compiler.query(compiled.result, { selector: '<pair>', field: 'value' })
  const span = Number.parseFloat(positions.after.x) - Number.parseFloat(positions.before.x)
  assert.ok(Math.abs(span - 30) < 0.6, `」「 spans ${span.toFixed(2)}pt`)
})

// ---------------------------------------------------------------------------
// Compiling
// ---------------------------------------------------------------------------

test('every fixture compiles to an A4 PDF with the bundled fonts', async () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const { ms, result: output } = await minDuration(
      () => exportPdfWith(inputOf(name), { env: { packaged: false, appPath: WORKSPACE } }),
      3
    )
    const pdf = output.files[0]
    assert.equal(pdf.path, `${name}.pdf`)
    assert.ok(pdf.data.length > 10_000, `${name} has a real PDF`)
    const pages = pageCount(pdf.data)
    assert.ok(pages >= 1 && pages <= 6, `${name} is ${pages} pages`)
    assert.deepEqual(output.warnings, [], `${name} has nothing to warn about`)
    // The companion .bib is what a reader submits with the .tex.
    assert.equal(output.files[1].path, `${name}.bib`)
    assert.match(Buffer.from(output.files[1].data).toString('utf8'), /@\w+\{/)
    assert.ok(ms < 10_000, `${name} compiled in ${Math.round(ms)}ms`)
  }
})

test('the PDF page size is A4, from the paper setting', async () => {
  const output = await exportPdfWith(inputOf('en-paper'), { env: { packaged: false, appPath: WORKSPACE } })
  const text = Buffer.from(output.files[0].data).toString('latin1')
  // 595.28 × 841.89 pt, the A4 MediaBox Typst writes.
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text)
  assert.ok(box, 'the PDF declares a MediaBox')
  assert.ok(Math.abs(Number(box[1]) - 595.28) < 1, `width ${box[1]}`)
  assert.ok(Math.abs(Number(box[2]) - 841.89) < 1, `height ${box[2]}`)
})

test('the fonts embedded are the bundled ones, not the machine’s', async () => {
  const output = await exportPdfWith(inputOf('zh-proposal'), { env: { packaged: false, appPath: WORKSPACE } })
  const text = Buffer.from(output.files[0].data).toString('latin1')
  for (const family of ['NotoSerifSC', 'NotoSansSC', 'LibertinusSerif']) {
    assert.ok(text.includes(family), `${family} is embedded`)
  }
  for (const system of ['SimSun', 'SimHei', 'Songti', 'PingFang', 'Helvetica']) {
    assert.ok(!text.includes(system), `${system} is not used`)
  }
})

test('the exporter finds fonts without being configured (dev and packaged)', async () => {
  // What `exportPdf` does when the main process never called `configurePdf`:
  // still the bundled copy, never a system fallback.
  const env = pdfEnvironment()
  assert.ok(env.packaged === false || env.packaged === true)
  const output = await exportPdf(inputOf('en-paper'))
  assert.equal(output.files[0].path, 'en-paper.pdf')
})

test('a packaged layout (fonts only beside app.asar) compiles too', async () => {
  // The one difference a packaged app has: the faces are at
  // `process.resourcesPath/fonts` and `appPath` is the archive. A symlink stands
  // in for the extraResources copy so the test does not duplicate 13 MB.
  const resources = mkdtempSync(join(tmpdir(), 'aside-packaged-'))
  try {
    symlinkSync(join(WORKSPACE, 'resources', 'fonts'), join(resources, 'fonts'))
    const output = await exportPdfWith(inputOf('en-paper'), {
      env: { packaged: true, appPath: join(resources, 'app.asar'), resourcesPath: resources }
    })
    assert.ok(output.files[0].data.length > 10_000)
    assert.deepEqual(output.warnings, [])
  } finally {
    rmSync(resources, { recursive: true, force: true })
  }
})

test('a missing font folder is an error the reader can act on', async () => {
  await assert.rejects(
    exportPdfWith(inputOf('zh-proposal'), {
      env: { packaged: false, appPath: WORKSPACE, override: join(FIXTURES, 'nowhere') }
    }),
    /字体/
  )
})

test('an unknown font family fails the export instead of falling back silently', () => {
  // Typst reports an unknown family as a *warning* and renders with whatever it
  // finds; for a shipped app that is exactly the tofu-in-production failure the
  // bundle exists to prevent, so the exporter turns it into an error.
  const warning = { shortDiagnostics: [{ message: 'unknown font family: SimSun' }] }
  assert.equal(fontWarnings(warning), 'SimSun')
  assert.equal(fontWarnings({ shortDiagnostics: [{ message: 'unrelated' }] }), null)
  assert.equal(fontWarnings(null), null)
})
