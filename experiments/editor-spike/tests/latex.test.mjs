import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { parseManuscript } from '../schema/json.ts'
import { escapeTex, escapeUrl, exportLatex, texLabel } from '../export/latex.ts'
import { bibtex, bibKey, toBibTeX } from '../export/bibtex.ts'
import { makeSampleImage } from '../samples/images.ts'

const SAMPLES = join(import.meta.dirname, '..', 'samples')

function load(name) {
  const file = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(readFileSync(join(SAMPLES, `${name === 'en-paper' ? 'references-en' : 'references-zh'}.json`), 'utf8'))
  return parseManuscript(file, refs)
}

function texOf(name, options = {}) {
  const { doc, references } = load(name)
  return exportLatex(doc, references, { bibName: name, ...options })
}

/** True when a TeX installation is available, so the compile check can skip. */
function hasXelatex() {
  try {
    execFileSync('which', ['xelatex'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

test('the preamble is ctexart with the plan’s fonts, spacing and A4 margins', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /\\documentclass\[12pt,a4paper\]\{ctexart\}/)
  assert.match(tex, /\\usepackage\[margin=2\.5cm\]\{geometry\}/)
  assert.match(tex, /\\setstretch\{1\.5\}/)
  assert.match(tex, /\\setCJKmainfont\{Songti SC\}/)
  assert.match(tex, /\\renewcommand\{\\figurename\}\{图\}/)
  assert.match(tex, /\\pagestyle\{plain\}/)
})

test('an English document uses article, not ctexart', () => {
  const { tex } = texOf('en-paper')
  assert.match(tex, /\\documentclass\[12pt,a4paper\]\{article\}/)
  assert.doesNotMatch(tex, /setCJKmainfont/)
})

test('headings, figures, tables and equations all carry a label', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /\\section\{研究背景与意义\}\\label\{m_zh-h1-background\}/)
  assert.match(tex, /\\subsection\{国内外研究现状\}\\label\{m_zh-h2-related\}/)
  assert.match(tex, /\\caption\{从结构化文稿到三种输出格式的导出管线\}[\s\S]*?\\label\{m_zh-fig-pipeline\}/)
  assert.match(tex, /\\label\{m_zh-tbl-formats\}/)
  assert.match(tex, /\\begin\{equation\}[\s\S]*?\\label\{m_zh-eq-order\}/)
})

test('cross references are \\ref, never a stored number', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /导出管线如图 \\ref\{m_zh-fig-pipeline\} 所示/)
  assert.match(tex, /各格式的特性对比见表 \\ref\{m_zh-tbl-formats\}/)
  assert.match(tex, /由式 \\ref\{m_zh-eq-order\} 可知/)
  // No stored number survives *outside* the body text: the sentence "这里引用
  // 图 3" is the author's prose and must be kept verbatim, so the assertion is
  // on the \ref count rather than on the absence of the string.
  assert.equal((tex.match(/\\ref\{/g) ?? []).length, 3, 'one \\ref per cross_ref')
})

test('citations are natbib \\cite with the CSL keys', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /\\cite\{m_wang2018\}/)
  assert.match(tex, /\\usepackage\[numbers,super,square,sort&compress\]\{natbib\}/)
})

test('footnotes are real \\footnote commands in place', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /该上界在实验中得到验证\\footnote\{实验使用 3 万字的文稿/)
})

test('text and inline math keep their LaTeX', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /\$T=\(V,E\)\$/)
  assert.match(tex, /\$v\\in V\$/)
  assert.match(tex, /\\textbf\{导致同一份内容/)
  assert.match(tex, /\\emph\{结构\}/)
})

test('lists become itemize/enumerate, nested lists inside the item', () => {
  const { tex } = texOf('stress')
  assert.match(tex, /\\begin\{itemize\}\n {2}\\item 一级项\n\\begin\{itemize\}\n {2}\\item 二级项\n\\end\{itemize\}\n {2}\\item 一级项二\n\\end\{itemize\}/)
  assert.match(tex, /\\begin\{enumerate\}\[start=3\]/)
})

test('a merged table uses booktabs plus multicolumn/multirow, with the covered cells blank', () => {
  const { tex } = texOf('stress')
  // The cell content contains a nested `tabular`, so the *outer* one is taken
  // by counting: the last `\end{tabular}` closes it.
  const start = tex.indexOf('\\begin{tabular}{cccc}')
  const table = tex.slice(start, tex.lastIndexOf('\\end{tabular}'))
  assert.match(table, /\\toprule/)
  assert.match(table, /\\midrule/)
  assert.match(table, /\\bottomrule/)
  assert.match(table, /\\multicolumn\{2\}\{c\}\{横向合并\}/)
  assert.match(table, /\\multirow\{2\}\{\*\}\{纵向合并\}/)
  // The row below a rowspan starts with an empty slot, or the merge shifts.
  assert.match(table, /\\\\\n {5}& b2 & c2 & d2/)
})

test('the bibliography is inline by default, with the CSL text and a key per item', () => {
  const { tex } = texOf('zh-proposal')
  assert.match(tex, /\\begin\{thebibliography\}\{99\}/)
  assert.match(tex, /\\bibitem\{m_wang2018\} 王磊, 赵敏\./)
  assert.match(tex, /\\end\{thebibliography\}/)
  // `bibtex` mode is available for a journal template: numbering then belongs
  // to BibTeX, so the inline list is replaced by a \\bibliography{} hook.
  const bibtexMode = texOf('zh-proposal', { bibliography: 'bibtex' })
  assert.match(bibtexMode.tex, /\\bibliographystyle\{unsrtnat\}/)
  assert.match(bibtexMode.tex, /\\bibliography\{zh-proposal\}/)
  // The manuscript's own "参考文献" heading stays; only the *entries* move to
  // BibTeX, so the environment must not be written twice.
  assert.equal((bibtexMode.tex.match(/\\begin\{thebibliography\}/g) ?? []).length, 0)
})

test('the .bib file has one entry per reference, with the fields BibTeX can hold', () => {
  const { bib } = texOf('zh-proposal')
  assert.match(bib, /@article\{wang2018,/)
  assert.match(bib, /@book\{smith2019,/)
  assert.match(bib, /author = \{李, 明 and 王, 芳\},/)
  assert.match(bib, /pages = \{1--10\},/)
  assert.match(bib, /doi = \{10\.11897\/SP\.J\.1016\.2020\.00001\},/)
  // A thesis is mapped to its own entry type, as a reference manager would.
  assert.match(bib, /@phdthesis\{zhang2021,/)
})

test('BibTeX keys and LaTeX labels are safe identifiers', () => {
  assert.equal(bibKey('li2020'), 'li2020')
  assert.equal(bibKey('a/b:c'), 'a_b:c')
  assert.equal(texLabel('zh-fig-1'), 'm_zh-fig-1')
  assert.match(texLabel('任意 id'), /^m_[A-Za-z0-9:._-]*$/)
})

test('LaTeX special characters are escaped', () => {
  assert.equal(escapeTex('100% & $5 #1 _x {y} ~z ^w'), '100\\% \\& \\$5 \\#1 \\_x \\{y\\} \\textasciitilde{}z \\textasciicircum{}w')
  assert.equal(escapeTex('a--b'), 'a-{}-b', 'a page range must not become an en dash')
  assert.equal(escapeUrl('https://a/b%20c'), 'https://a/b\\%20c')
})

test('an untranslatable BibTeX type falls back to @misc instead of failing', () => {
  const entry = toBibTeX({ id: 'weird', type: 'dataset', title: 'Data' })
  assert.match(entry, /^@misc\{weird,/)
})

test('bibtex handles an empty reference list', () => {
  assert.match(bibtex([]), /^% Generated by/)
})

// ---------------------------------------------------------------------------
// The real compile
// ---------------------------------------------------------------------------

test('xelatex compiles all three samples', { skip: hasXelatex() ? false : 'no TeX installation' }, () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const { tex, bib } = texOf(name)
    const dir = mkdtempSync(join(tmpdir(), 'spike-tex-'))
    try {
      mkdirSync(join(dir, 'assets'), { recursive: true })
      for (const [file, width, height] of [
        ['pipeline.png', 480, 180],
        ['architecture.png', 460, 200],
        ['photo.png', 400, 300],
        ['wide.png', 640, 120]
      ]) {
        writeFileSync(join(dir, 'assets', file), Buffer.from(makeSampleImage(file, width, height).data))
      }
      writeFileSync(join(dir, `${name}.tex`), tex)
      writeFileSync(join(dir, `${name}.bib`), bib)
      let output = ''
      try {
        output = execFileSync('xelatex', ['-interaction=nonstopmode', '-halt-on-error', `${name}.tex`], {
          cwd: dir,
          stdio: 'pipe',
          timeout: 120_000
        }).toString()
      } catch (error) {
        const log = error.stdout?.toString() ?? ''
        const failure = log.split('\n').filter((line) => line.startsWith('!') || line.startsWith('l.')).slice(0, 6)
        assert.fail(`${name} failed to compile:\n${failure.join('\n')}`)
      }
      assert.ok(output.length > 0)
      assert.ok(existsSync(join(dir, `${name}.pdf`)), `${name}.pdf was produced`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

test('Markdown is Pandoc-flavoured: metadata, $…$, [^1], [@key], {#id}', async () => {
  const { exportMarkdown } = await import('../export/markdown.ts')
  const { doc, references } = load('zh-proposal')
  const { markdown } = exportMarkdown(doc, references)
  assert.match(markdown, /^---\ntitle: "面向长文档的增量排版方法研究"\nlang: zh-CN\n---/)
  assert.match(markdown, /# 1 研究背景与意义 \{#m-zh-h1-background\}/)
  assert.match(markdown, /已有的结构化编辑器多采用树形文档模型\[@wang2018\]/)
  assert.match(markdown, /\$T=\(V,E\)\$/)
  assert.match(markdown, /该上界在实验中得到验证\[\^1\]/)
  assert.match(markdown, /^\[\^1\]: 实验使用 3 万字的文稿/m)
  // Pandoc reads a `: caption` block *after* the table, and that is the only
  // place it accepts one; the anchor is a bracketed span inside the caption.
  assert.match(markdown, /^: 三种输出格式的特性对比 \[\]\{#m-zh-tbl-formats\}$/m)
})

test('a Markdown display equation is anchored with an empty bracketed span', async () => {
  const { exportMarkdown } = await import('../export/markdown.ts')
  const { doc, references } = load('zh-proposal')
  const { markdown } = exportMarkdown(doc, references)
  // `$$…$$ {#id}` parses as literal text in Pandoc; `$$…$$ []{#id}` is an
  // anchor, which is what a cross reference links to.
  assert.match(markdown, /\$\$\nN\(v\)=.*?\n\$\$ \[\]\{#m-zh-eq-order\}/s)
  assert.match(markdown, /由式 \[1\]\(#m-zh-eq-order\) 可知/)
})

test('Markdown escapes its own syntax characters and flattens a caption for alt text', async () => {
  const { escapeMd, exportMarkdown } = await import('../export/markdown.ts')
  assert.equal(escapeMd('a*b_c[d]'), 'a\\*b\\_c\\[d\\]')
  assert.equal(escapeMd('1. not a list'), '1\\. not a list')
  const { doc, references } = load('stress')
  const { markdown } = exportMarkdown(doc, references)
  assert.match(markdown, /^!\[第一张图，含斜体图题\]\(assets\/photo\.png\)\{#m-st-fig-1 width=10\.6cm\}$/m)
})
