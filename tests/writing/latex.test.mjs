import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { escapeTex, generateLatex, texCiteKey, texLabel, texPath } from '../../src/main/writing/export/text/latex.ts'
import { bibtex } from '../../src/main/writing/export/text/bibtex.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'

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

/** `xelatex` on PATH, or null: the compile test skips on a machine without it. */
function xelatex() {
  try {
    execFileSync('xelatex', ['--version'], { stdio: 'ignore' })
    return 'xelatex'
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

test('the Chinese document is ctexart, the English one article', () => {
  const zh = generateLatex(inputOf('zh-proposal'))
  assert.match(zh.tex, /\\documentclass\[12pt,a4paper\]\{ctexart\}/)
  const en = generateLatex(inputOf('en-paper'))
  assert.match(en.tex, /\\documentclass\[12pt,a4paper\]\{article\}/)
  for (const tex of [zh.tex, en.tex]) {
    assert.match(tex, /\\usepackage\[margin=2\.5cm\]\{geometry\}/)
    assert.match(tex, /\\setstretch\{1\.670\}/)
  }
})

test('fonts are named by bundled file, guarded, never as a system font', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  assert.match(tex, /\\IfFileExists\{LibertinusSerif-Regular\.otf\}/)
  assert.match(tex, /\\setCJKmainfont\{NotoSerifSC-Regular\.ttf\}/)
  assert.match(tex, /\\setCJKsansfont\{NotoSansSC-Regular\.ttf\}/)
  // A macOS-only name would compile here and fail on a reader's Linux.
  assert.doesNotMatch(tex, /SimSun|SimHei|Songti SC|STSong/)
})

test('headings are numbered by LaTeX, in 黑体, without the ctex prefix', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  assert.match(tex, /\\section\{研究背景与意义\}/)
  assert.match(tex, /section\/name = \{,\}/)
  assert.match(tex, /section\/format = \{\\asidetheiti\\Large\}/)
  // The plan numbers headings; LaTeX must number them itself or the two disagree
  // after an edit.
  assert.doesNotMatch(tex, /\\section\{1\s/)
})

test('an unnumbered heading is \\section*, still in the toc, and the count resumes after it', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  // 摘要 is the fixture's unnumbered opening section.
  assert.match(tex, /\\section\*\{摘要\}/)
  // The starred section takes no number but is listed, which is what Word's TOC
  // field and Typst's outline also do.
  assert.match(tex, /\\addcontentsline\{toc\}\{section\}\{摘要\}/)
  // The numbered sections after it are still 1, 2, …: a starred section does
  // not step LaTeX's counter.
  assert.match(tex, /\\section\{研究背景与意义\}/)
})

test('the toc node becomes \\tableofcontents, and a cross-ref to a loose heading prints its words', () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('toc'),
    schema.node('heading', { level: 1, id: 'abs', numbered: false }, [schema.text('摘要')]),
    schema.node('heading', { level: 1, id: 'h1' }, [schema.text('正文')]),
    schema.node('paragraph', null, [
      schema.text('见'),
      schema.node('cross_ref', { target: 'abs', form: 'label' })
    ])
  ])
  const { tex } = generateLatex({ doc, references: [] })
  assert.match(tex, /\\tableofcontents/)
  // A \\ref to a starred section would print the *next* section's number, so the
  // resolved words are written instead.
  assert.doesNotMatch(tex, /\\ref\{m_abs\}/)
  assert.match(tex, /摘要/)
})

test('labels are sanitised so a manuscript id is always a legal \\label', () => {
  assert.equal(texLabel('zh-h1-background'), 'm_zh-h1-background')
  assert.equal(texLabel('a b/c'), 'm_a_b_c')
  const { tex } = generateLatex(inputOf('zh-proposal'))
  assert.match(tex, /\\label\{m_zh-fig-pipeline\}/)
  assert.match(tex, /\\label\{m_zh-tbl-formats\}/)
})

test('figures and tables carry a caption and a label, images by relative path', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  assert.match(tex, /\\includegraphics\[width=[\d.]+\\linewidth\]\{assets\/pipeline\.png\}/)
  assert.match(tex, /\\begin\{figure\}\[htbp\]/)
  assert.match(tex, /\\begin\{table\}\[htbp\]/)
  assert.match(tex, /\\toprule/)
  assert.match(tex, /\\bottomrule/)
  // 三线表: no vertical rules, no \hline grid.
  assert.doesNotMatch(tex, /\\hline/)
})

test('a merged cell uses multicolumn / multirow, not a placeholder', () => {
  const { tex } = generateLatex(inputOf('stress'))
  assert.match(tex, /\\multicolumn\{2\}/)
  assert.match(tex, /\\multirow\{2\}/)
})

test('equations are display maths with a number and a label', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  assert.match(tex, /\\begin\{equation\}/)
  assert.match(tex, /\\label\{m_zh-eq-/)
  // The LaTeX is passed through untouched: it *is* LaTeX already.
  assert.match(tex, /N\(v\)=/)
})

test('citations are \\cite of the plan’s keys, the list is thebibliography', () => {
  const { tex, plan } = generateLatex(inputOf('zh-proposal'))
  const entries = plan.blocks.find((block) => block.kind === 'bibliography').entries
  for (const entry of entries) {
    assert.match(tex, new RegExp(`\\\\bibitem\\{${texCiteKey(entry.id)}\}`))
  }
  assert.match(tex, new RegExp(`\\\\cite\\{${texCiteKey('wang2018')}\\}`))
  // natbib is what prints [1] and compresses [1–3].
  assert.match(tex, /\\usepackage\[super,square,sort&compress\]\{natbib\}/)
})

test('a cross reference prints its label and a \\ref to the number', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  // "如图 图 1 所示" in the source text is the manuscript's own duplication; the
  // exporter adds only the label the plan asked for.
  assert.match(tex, /图~\\ref\{m_zh-fig-pipeline\}/)
})

test('lists keep their nesting and their starting number', () => {
  const { tex } = generateLatex(inputOf('stress'))
  assert.match(tex, /\\begin\{enumerate\}\[start=3\]/)
  assert.match(tex, /\\begin\{itemize\}/)
})

test('footnotes are real \\footnote, quotes are the quote environment', () => {
  const { tex } = generateLatex(inputOf('zh-proposal'))
  assert.match(tex, /\\footnote\{实验使用 3 万字的文稿/)
  assert.match(tex, /\\begin\{quote\}/)
})

test('the text escapes what LaTeX reads as markup', () => {
  assert.equal(escapeTex('a & b'), 'a \\& b')
  assert.equal(escapeTex('50%'), '50\\%')
  assert.equal(escapeTex('$x$'), '\\$x\\$')
  assert.equal(escapeTex('a_b'), 'a\\_b')
  assert.equal(escapeTex('文件'), '文件')
  // A URL keeps its characters: it goes through `\\url`.
  assert.equal(texPath('a/b c.png'), 'a/b c.png')
})

test('the .bib holds every reference, keyed by the same key as \\cite', () => {
  const { bib, tex, plan } = generateLatex(inputOf('zh-proposal'))
  const entries = plan.blocks.find((block) => block.kind === 'bibliography').entries
  for (const entry of entries) {
    // One key, two files: the `.bib` entry and every `\cite` name the same
    // string, which is what makes `bibliography: 'bibtex'` a drop-in switch.
    assert.match(bib, new RegExp(`@\\w+\\{${texCiteKey(entry.id)},`))
    assert.ok(tex.includes(`\\bibitem{${texCiteKey(entry.id)}}`), `\\bibitem for ${entry.id}`)
  }
})

test('the .bib is valid enough for BibTeX’s parser: balanced braces', () => {
  const { bib } = generateLatex(inputOf('stress'))
  let depth = 0
  for (const char of bib) {
    if (char === '{') depth += 1
    if (char === '}') depth -= 1
    assert.ok(depth >= 0, 'no closing brace before its opener')
  }
  assert.equal(depth, 0)
  // Even an empty reference list writes the header comment only.
  assert.doesNotMatch(bibtex([]), /@/)
})

// ---------------------------------------------------------------------------
// Compiling
// ---------------------------------------------------------------------------

test('the exported .tex compiles with xelatex, fonts and all', async (t) => {
  const engine = xelatex()
  if (!engine) {
    t.skip('xelatex is not installed')
    return
  }
  const { exportTex } = await import('../../src/main/writing/export/text/latex.ts')
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const output = await exportTex(inputOf(name))
    const dir = mkdtempSync(join(tmpdir(), `aside-tex-${name}-`))
    try {
      for (const file of output.files) {
        const path = join(dir, file.path)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, file.data)
      }
      const run = () =>
        execFileSync(engine, ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], {
          cwd: dir,
          stdio: 'pipe',
          // Two passes: the first resolves nothing, the second the refs.
        })
      run()
      run()
      const pdf = readFileSync(join(dir, `${name}.pdf`))
      assert.ok(pdf.length > 5_000, `${name}.pdf is a real PDF`)
      // References must resolve: an unresolved one prints "??" in the PDF.
      const log = readFileSync(join(dir, `${name}.log`), 'utf8')
      assert.doesNotMatch(log, /Reference .* undefined/)
      assert.doesNotMatch(log, /Citation .* undefined/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('the exported .tex carries the fonts it names, so it compiles elsewhere', async () => {
  const { exportTex } = await import('../../src/main/writing/export/text/latex.ts')
  const output = await exportTex(inputOf('zh-proposal'))
  const names = output.files.map((file) => file.path)
  for (const face of [
    'LibertinusSerif-Regular.otf',
    'NotoSerifSC-Regular.ttf',
    'NotoSansSC-Regular.ttf',
    'NotoSansSC-Bold.ttf'
  ]) {
    assert.ok(names.includes(face), `${face} is written beside the .tex`)
  }
  // The image is written where `\includegraphics` looks for it.
  assert.ok(names.includes('assets/pipeline.png'))
  // An English export needs no Chinese face: 12 MB of unused font is a waste.
  const en = await exportTex(inputOf('en-paper'))
  assert.ok(!en.files.some((file) => file.path.startsWith('Noto')))
})
