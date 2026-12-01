import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { parseManuscript } from '../schema/json.ts'
import { generateTypst, label, MACOS_FONTS, setImageLoader, typstMath } from '../export/typst.ts'
import { makeSampleImage } from '../samples/images.ts'

const SAMPLES = join(import.meta.dirname, '..', 'samples')

function load(name) {
  const file = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(readFileSync(join(SAMPLES, `${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`), 'utf8'))
  return parseManuscript(file, refs)
}

function sourceOf(name) {
  setImageLoader((src) => makeSampleImage(src)?.data ?? null)
  const { doc, references } = load(name)
  const generated = generateTypst(doc, references)
  setImageLoader(null)
  return generated
}

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

test('the prelude fixes A4, 2.5 cm margins, 1.5-ish leading and centred page numbers', () => {
  const { source } = sourceOf('zh-proposal')
  assert.match(source, /#set page\(paper: "a4", margin: 2\.5cm, numbering: "1", number-align: center\)/)
  assert.match(source, /#set text\(font: \("Songti SC", "Times New Roman", "PingFang SC"\), size: 12pt/)
  assert.match(source, /first-line-indent: \(amount: 2em, all: true\)/)
})

test('headings use Typst numbering and carry a label so they can be referenced', () => {
  const { source } = sourceOf('zh-proposal')
  assert.match(source, /^= 研究背景与意义 <m_zh-h1-background>$/m)
  assert.match(source, /^== 国内外研究现状 <m_zh-h2-related>$/m)
  // The heading number is Typst's, not a literal: inserting a section renumbers
  // everything without touching the generated text.
  assert.ok(!source.includes('1.1 国内外研究现状'))
})

test('figures and tables are Typst figures with their own counters and supplements', () => {
  const { source } = sourceOf('zh-proposal')
  assert.match(source, /#figure\(/)
  assert.match(source, /#show figure\.where\(kind: table\): set figure\(supplement: \[表\]\)/)
  // A table must be `kind: table`, or its caption reads 图 2 instead of 表 1.
  assert.match(source, /kind: table/)
  // The three-line table rule is a stroke function, not per-cell borders.
  assert.match(source, /#set table\(stroke: sanxian/)
})

test('a display equation is a labelled Typst equation, and its number comes from Typst', () => {
  const { source } = sourceOf('stress')
  assert.match(source, /\$ integral_0\^\(infinity\).*\$ <m_st-eq-1>/)
  assert.match(source, /#set math\.equation\(numbering: "\(1\)"\)/)
})

test('cross references are Typst refs with our own label, so the wording matches the other exports', () => {
  const { source } = sourceOf('stress')
  assert.match(source, /图 #ref\(<m_st-fig-1>, supplement: none\)/)
  // The number form must not print a label.
  assert.match(source, /式 #ref\(<m_st-eq-2>, supplement: none\)/)
})

test('citation markers come from citeproc, so the numbers match the Word export', () => {
  const { source } = sourceOf('zh-proposal')
  // `\[1\]` is the escaped bracket Typst needs inside a text run.
  assert.match(source, /#text\(baseline: -0\.42em, size: 0\.72em\)\[\\\[1\\\]\]/)
})

test('footnotes are Typst footnotes, with their paragraphs inside', () => {
  const { source } = sourceOf('zh-proposal')
  assert.match(source, /#footnote\[实验使用 3 万字的文稿/)
  // Multi-paragraph footnotes keep their break.
  const stress = sourceOf('stress').source
  assert.match(stress, /#footnote\[脚注正文，可以有多段。[\s\S]*?第二段脚注/)
})

test('an image is referenced through the virtual filesystem, never a path on disk', () => {
  const { source, shadows } = sourceOf('zh-proposal')
  // Root-relative in the source, keyed by file name for `mapShadow`.
  assert.match(source, /image\("\/__image1\.png", width:/)
  assert.equal(shadows.size, 1)
  assert.ok(shadows.has('__image1.png'))
  assert.ok(shadows.get('__image1.png').length > 0)
  // The manuscript's own `assets/` path must not leak into the generated file.
  assert.ok(!source.includes('assets/pipeline.png'))
})

test('a superscript keeps CJK legible (a baseline shift, not Typst’s typographic script)', () => {
  const { source } = sourceOf('stress')
  // `#super` shrinks a CJK character to a dot in Typst; the exporter shifts the
  // baseline instead.
  assert.match(source, /#text\(baseline: -0\.42em, size: 0\.72em\)\[上标\]/)
  assert.match(source, /#text\(baseline: 0\.22em, size: 0\.72em\)\[下标\]/)
})

test('the bibliography is written as text, so it is the GB/T 7714 list and not Typst’s own CSL pass', () => {
  const { source } = sourceOf('zh-proposal')
  assert.match(source, /王磊, 赵敏\. 基于 ProseMirror 的学术写作系统设计与实现\[J\]\. 软件学报/)
  // No `#bibliography(...)`: Typst's CSL support differs from citeproc's, and
  // the two lists would disagree with Word's.
  assert.ok(!source.includes('#bibliography('))
})

test('text that contains Typst markup characters is escaped', () => {
  const doc = parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: false },
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '价格 $5 与 #号 与 @at 与 [方括号] 与 *星号*' }] }
        ]
      }
    },
    []
  ).doc
  const { source } = generateTypst(doc, [])
  assert.ok(source.includes('\\$5'), '$ is escaped')
  assert.ok(source.includes('\\#号'), '# is escaped')
  assert.ok(source.includes('\\@at'), '@ is escaped')
  assert.ok(source.includes('\\[方括号\\]'), 'brackets are escaped')
})

test('a label is a valid Typst identifier for every manuscript id', () => {
  assert.equal(label('zh-fig-1'), 'm_zh-fig-1')
  assert.equal(label('a.b/c'), 'm_a_b_c')
  assert.match(label('任意 id'), /^m_[A-Za-z0-9_-]*$/)
})

test('the font stack names fonts a real machine can have, with a documented fallback', () => {
  assert.ok(MACOS_FONTS.body.includes('Songti SC'))
  assert.ok(MACOS_FONTS.heading.includes('Heiti SC'))
  assert.ok(MACOS_FONTS.body.includes('Times New Roman'), 'Latin text falls through to Times')
  // Empty `files` means "use the system fonts", which is what the spike
  // measures; a shipped app has to embed fonts instead.
  assert.equal(MACOS_FONTS.files, undefined)
})

// ---------------------------------------------------------------------------
// LaTeX → Typst math
// ---------------------------------------------------------------------------

test('typstMath translates the constructs MathLive produces', () => {
  const cases = [
    ['x^2', 'x^2'],
    ['v\\in V', 'v in V'],
    ['\\alpha^2+\\beta_3=\\gamma', 'alpha^2 + beta_3 = gamma'],
    ['\\frac{a}{b}', 'frac(a, b)'],
    ['\\frac{\\sqrt{\\pi}}{2}', 'frac(sqrt(pi), 2)'],
    ['\\sqrt[3]{x+1}', 'root(x + 1, 3)'],
    ['\\sum_{k=1}^{n} a_k', 'sum_(k = 1)^n a_k'],
    ['\\int_{0}^{\\infty} e^{-x^{2}}\\,dx', 'integral_0^(infinity) e^(-x^2) dif x'],
    ['\\mathrm{pre}(\\cdot)', 'upright("pre") (dot.op)'],
    ['\\text{其中 } x>0', '"其中 " x > 0'],
    // LaTeX's `\{` is a literal brace, which Typst needs escaped in text.
    ['\\left|\\{u\\in V\\}\\right|', '| { u in V } |']
  ]
  for (const [latex, expected] of cases) {
    assert.equal(typstMath(latex), expected, latex)
  }
})

test('typstMath handles matrices with the right delimiters', () => {
  assert.equal(typstMath('\\begin{matrix} a & b \\\\ c & d \\end{matrix}'), 'mat(a, b; c, d)')
  assert.equal(
    typstMath('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'),
    'mat(delim: #(("(", ")")), a, b; c, d)'
  )
  assert.equal(
    typstMath('\\begin{bmatrix} a \\\\ b \\end{bmatrix}'),
    'mat(delim: #(("[", "]")), a; b)'
  )
})

test('typstMath leaves an unknown command as a symbol rather than dropping it', () => {
  // An unknown control sequence must survive: a wrong symbol is visible, a
  // dropped one silently changes the formula.
  assert.equal(typstMath('\\weirdsymbol + x'), 'weirdsymbol + x')
})

test('every equation in the samples translates to balanced Typst math', () => {
  // The real proof is that Typst compiles the generated document (see
  // scripts/exportAll.ts); this is the cheap structural check that catches a
  // parser change before the compile, with the offending formula in the
  // message.
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const { doc } = load(name)
    doc.descendants((node) => {
      if (node.type.name !== 'math_inline' && node.type.name !== 'math_display') return true
      const latex = node.attrs.latex
      const translated = typstMath(latex)
      const opens = (translated.match(/\(/g) ?? []).length
      const closes = (translated.match(/\)/g) ?? []).length
      assert.equal(opens, closes, `${latex} → ${translated}`)
      assert.ok(!translated.includes(String.fromCharCode(92)), `${latex} → ${translated} keeps a backslash`)
      return false
    })
  }
})
