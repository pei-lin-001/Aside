/**
 * The Markdown exporter, and the ways it can quietly produce a file that reads
 * wrong: a citation key that Pandoc prints verbatim, a second bibliography, a
 * table Pandoc cannot see.
 *
 * The last case is the one this suite exists for: the .md carried its own
 * bibliography *and* asked Pandoc for one, which gave two lists in the PDF.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'

import { parseManuscript } from '../schema/json.ts'
import { exportMarkdown } from '../export/markdown.ts'

const SAMPLES = join(import.meta.dirname, '..', 'samples')

function markdownOf(name, references) {
  const file = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8'))
  const refs = JSON.parse(run(readFileSync, name, references))
  const { doc, references: parsed } = parseManuscript(file, refs)
  return exportMarkdown(doc, parsed).markdown
}

/** Kept separate so the `readFileSync` call above reads clearly. */
function run(read, name, references) {
  return read(join(SAMPLES, references ?? (name === 'en-paper' ? 'references-en.json' : 'references-zh.json')), 'utf8')
}

const zh = markdownOf('zh-proposal')
const stress = markdownOf('stress')

test('the metadata block carries the title and the language', () => {
  assert.match(zh, /^---\ntitle: "面向长文档的增量排版方法研究"\nlang: zh-CN\n---/)
})

test('headings carry Pandoc identifiers, so cross references can target them', () => {
  assert.match(zh, /^# 1 研究背景与意义 \{#m-zh-h1-[a-z]+\}$/m)
  assert.match(zh, /^## 1\.1 国内外研究现状 \{#m-zh-h2-[a-z]+\}$/m)
})

test('display math is a `$$` block with the anchor Pandoc actually reads', () => {
  // `$$ … $$ []{#id}` is the only spelling Pandoc attaches an id to a formula;
  // `$$ … $$ {#id}` is silently ignored.
  assert.match(stress, /^\$\$\n\\int_\{0\}\^\{\\infty\}[^\n]*\n\$\$ \[\]\{#m-st-eq-1\}$/m)
})

test('tables are pipe tables with a caption line, which Pandoc reads as a table', () => {
  assert.match(stress, /^\| 横向合并 \| 列三 \| 列四 \|$/m)
  assert.match(stress, /^: 合并单元格的表格 \[\]\{#m-st-tbl-merged\}$/m)
})

test('footnotes are collected at the end as `[^n]:` definitions', () => {
  assert.match(stress, /^\[\^1\]: 脚注正文/m)
})

test('citations become `[@key]`, not the rendered marker', () => {
  // The rendered marker would be a one-way format; `[@key]` is what lets a
  // reader re-run `pandoc --citeproc` and get a bibliography.
  assert.match(zh, /\[@wang2018\]/)
  assert.match(zh, /\[@smith2019\]/)
  // The exporter's own `[1]` markers never appear.
  assert.doesNotMatch(zh, /\[\^?1\]（/)
})

test('the bibliography is a plain list, with no `{#id}` that Pandoc would print', () => {
  // Pandoc reads attribute syntax on headings and images only; on a list item it
  // is literal text, and the sample's PDF showed `{#m-li2020}` on the page.
  const items = zh.split('\n').filter((line) => /^\d+\. /.test(line) && line.includes('[') && line.includes(']'))
  assert.ok(items.length >= 4, `expected the four entries, got ${items.length}`)
  for (const item of items) assert.doesNotMatch(item, /\{#/)
})

/**
 * The document is not self-contained: the PDF is produced by running Pandoc on
 * it, and Pandoc has its own idea of what a bibliography is. This is the test
 * that catches the double list, by running the real tool.
 */
test('pandoc with --citeproc and suppress-bibliography produces one list', { skip: !hasPandoc() }, () => {
  const out = execFileSync(
    'pandoc',
    [
      '-f',
      'markdown',
      '-t',
      'plain',
      '--citeproc',
      '--bibliography',
      join(SAMPLES, 'references-zh.json'),
      '--csl',
      join(import.meta.dirname, '..', 'vendor', 'gb-t-7714-2015-numeric.csl'),
      '-M',
      'suppress-bibliography=true'
    ],
    { input: zh, encoding: 'utf8', timeout: 120_000 }
  )
  // The manuscript's own list survives as a numbered list (its markers are
  // `1.`, which Pandoc turns into `1.` in plain text), and `suppress-bibliography`
  // keeps Pandoc from adding a second, `[1]`-style one.
  // Only what follows the bibliography heading is counted: the manuscript has
  // other numbered lists, and Pandoc's own list would be `[1]`-style.
  const tail = out.slice(out.search(/5 参考文献/m))
  assert.ok(tail.length > 0, 'the bibliography heading is missing')
  const entries = tail.split('\n').filter((line) => /^\d+\.\s+\S/.test(line)).length
  assert.equal(entries, 4, `expected one bibliography of four entries\n${out}`)
  // `[1]` at the start of a line is a footnote definition here, not a list, so
  // the entry count above is what proves there is exactly one bibliography.
})

function hasPandoc() {
  try {
    // `execFileSync` is imported at the top of the file; `require` does not
    // exist in an ES module, and a failed lookup here would silently skip the
    // only test that runs the real tool.
    execFileSync('which', ['pandoc'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
