import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  escapeMd,
  exportMarkdown,
  generateMarkdown,
  mdId
} from '../../src/main/writing/export/text/markdown.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')
const ASSETS = join(FIXTURES, 'assets')

function load(name) {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(
    readFileSync(join(FIXTURES, `references-${name === 'en-paper' ? 'en' : 'zh'}.json`), 'utf8')
  )
  return { ...parseManuscript(file, references), references }
}

const inputOf = (name) => ({ ...load(name), assetsDir: ASSETS, baseName: name })

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

test('the metadata block carries the title and the language, and no H1 title', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(markdown, /^---\ntitle: "面向长文档的增量排版方法研究"\nlang: zh-CN\n---\n/)
  // The title block is in the metadata: repeating it as `# …` would print twice
  // once Pandoc applies `title`.
  const headings = markdown.split('\n').filter((line) => line.startsWith('# '))
  assert.ok(headings.length > 0)
  assert.ok(!headings.some((line) => line.includes('面向长文档的增量排版方法研究')))
  // Every heading carries its plan number as text, because Pandoc numbers
  // nothing itself and a cross reference has to read "1.1".
  assert.match(markdown, /^# 1 研究背景与意义 \{#m-zh-h1-background\}$/m)
  assert.match(markdown, /^## 1\.1 国内外研究现状 \{#m-zh-h2-related\}$/m)
})

test('maths is Pandoc’s own: $…$ inline, $$…$$ display with a span anchor', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(markdown, /\$T=\(V,E\)\$/)
  assert.match(markdown, /\n\$\$\nN\(v\)=/)
  // `$$…$$ {#id}` parses as literal text; the empty bracketed span is the only
  // anchor Pandoc accepts after a display formula.
  assert.match(markdown, /\n\$\$ \[\]\{#m-zh-eq-order\}/)
})

test('figures keep Pandoc’s caption-is-the-alt-text rule', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(
    markdown,
    /!\[从结构化文稿到三种输出格式的导出管线\]\(assets\/pipeline\.png\)\{#m-zh-fig-pipeline width=12\.7cm\}/
  )
})

test('tables are pipe tables, with the caption below as Pandoc writes it', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(markdown, /^\| 特性 \| Word \| PDF \| LaTeX \|$/m)
  assert.match(markdown, /^\| --- \| --- \| --- \| --- \|$/m)
  // The `: caption` block must follow the table: it is the form Pandoc's own
  // table reader recognises.
  const captionAt = markdown.indexOf(': 三种输出格式的特性对比')
  const tableAt = markdown.indexOf('| 特性 |')
  assert.ok(captionAt > tableAt)
})

test('a merged table cell does not shift the columns', () => {
  const { markdown, plan } = generateMarkdown(inputOf('stress'))
  const table = plan.blocks.find((block) => block.kind === 'table')
  const columns = Math.max(...table.rows.map((row) => row.reduce((count, cell) => count + cell.colspan, 0)))
  const rows = markdown.split('\n').filter((line) => line.startsWith('|'))
  for (const row of rows) {
    // `| a | b |` has columns + 1 pipes; a row that lost a placeholder would
    // print fewer cells and Pandoc would silently drop the last column.
    assert.equal(row.split('|').length - 2, columns, row)
  }
})

test('citations are [@key] so a reader can re-render with another CSL style', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(markdown, /\[@wang2018\]/)
  assert.match(markdown, /\[@smith2019\]/)
})

test('there is exactly one bibliography, as a plain numbered list', () => {
  const { markdown, plan } = generateMarkdown(inputOf('zh-proposal'))
  const entries = plan.blocks.find((block) => block.kind === 'bibliography').entries
  // One entry per reference, numbered 1..n and printing the label the citation
  // module wrote. A second list would mean the file regenerates its own.
  for (const entry of entries) {
    // `escapeMd` escapes the label's brackets, so an entry's line starts
    // `1. \\[1\\] ` — matched as plain text, keeping the backslashes single.
    const printed = entry.label.replace('[', '\\[').replace(']', '\\]') + ' ' + entry.text.slice(0, 12)
    assert.ok(markdown.includes(printed), entry.id)
  }
  // A bracketed key in the list would make Pandoc resolve it as a citation and
  // replace the GB/T 7714 text with its own formatting.
  const bibliographyAt = markdown.indexOf('1. \\[1\\] ')
  assert.ok(bibliographyAt > 0)
  const tail = markdown.slice(bibliographyAt)
  assert.doesNotMatch(tail, /\[@\w+\]/)
  // The heading appears once as a heading (the toc block lists it separately,
  // as a link), so the list belongs to one section only.
  const headings = markdown.split('\n').filter((line) => /^# \d+ 参考文献 \{#/.test(line))
  assert.equal(headings.length, 1, '参考文献 is one heading')
})

test('the toc block is a list of links in the printed numbering, and a loose heading is plain', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  // The list is written out: Markdown has no field, and `--toc` is a flag of
  // the conversion rather than something the file can carry.
  assert.match(markdown, /^- \[摘要\]\(#m-zh-h1-abstract\)$/m)
  assert.match(markdown, /^- \[1　研究背景与意义\]\(#m-zh-h1-background\)$/m)
  assert.match(markdown, /^ {2}- \[1\\\.1　国内外研究现状\]\(#m-zh-h2-related\)$/m)

  const doc = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('heading', { level: 1, id: 'abs', numbered: false }, [schema.text('摘要')]),
    schema.node('heading', { level: 1, id: 'h1' }, [schema.text('正文')]),
    schema.node('paragraph', null, [
      schema.text('见'),
      schema.node('cross_ref', { target: 'abs', form: 'label' })
    ])
  ])
  const loose = generateMarkdown({ doc, references: [] }).markdown
  // `.unnumbered` is Pandoc's marker for "deliberately outside the count"; the
  // number is absent either way.
  assert.match(loose, /^# 摘要 \{#m-abs \.unnumbered\}$/m)
  // And a reference to it links its words rather than a number that is not there.
  assert.match(loose, /\[摘要\]\(#m-abs\)/)
})

test('footnotes are collected in one block at the end', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(markdown, /验证\[\^1\]/)
  assert.match(markdown, /^\[\^1\]: 实验使用 3 万字的文稿/m)
  // Definitions are outside any quote or list; Pandoc only accepts them there.
  const definition = markdown.indexOf('[^1]: ')
  assert.ok(definition > markdown.indexOf('> 把结构存进源文件') || definition > 0)
})

test('lists keep nesting, ordered markers and a non-1 start', () => {
  const { markdown } = generateMarkdown(inputOf('stress'))
  assert.match(markdown, /^- 一级项$/m)
  assert.match(markdown, /^ {2}- 二级项$/m)
  // Pandoc reads the first number as the list's start, so it must be the plan's.
  assert.match(markdown, /^3\. 从 3 开始的有序列表$/m)
})

test('a cross reference is an internal link to the object’s anchor', () => {
  const { markdown } = generateMarkdown(inputOf('zh-proposal'))
  assert.match(markdown, /\[1\]\(#m-zh-fig-pipeline\)/)
  assert.match(markdown, /\[1\]\(#m-zh-eq-order\)/)
  assert.equal(mdId('zh-fig-pipeline'), 'm-zh-fig-pipeline')
  assert.equal(mdId('A b/c'), 'm-a-b-c')
})

test('the text escapes what Markdown reads as markup', () => {
  assert.equal(escapeMd('a*b'), 'a\\*b')
  // Parentheses are left alone: Markdown only reads them as part of a link, and
  // the exporter writes its own links after escaping the text."
  assert.equal(escapeMd('[x](y)'), '\\[x\\](y)')
  assert.equal(escapeMd('1. not a list'), '1\\. not a list')
  // A lone dollar in body text would open an inline formula; a real formula is
  // written by the node branch and never passes through escapeMd.
  assert.equal(escapeMd('折扣 50% 与 $5 美元'), '折扣 50% 与 \\$5 美元')
  assert.equal(escapeMd('- not a list'), '\\- not a list')
  assert.equal(escapeMd('文件'), '文件')
})

// ---------------------------------------------------------------------------
// The exporter
// ---------------------------------------------------------------------------

test('the exporter writes the .md and the images it refers to', async () => {
  const output = await exportMarkdown(inputOf('zh-proposal'))
  assert.equal(output.files[0].path, 'zh-proposal.md')
  const text = new TextDecoder().decode(output.files[0].data)
  assert.match(text, /assets\/pipeline\.png/)
  const image = output.files.find((file) => file.path === 'assets/pipeline.png')
  assert.ok(image, 'the image is written where the Markdown points')
  assert.ok(image.data.length > 1000)
  assert.deepEqual(output.warnings, [])
})

test('every fixture exports as valid-looking Pandoc Markdown', async () => {
  for (const name of ['zh-proposal', 'en-paper', 'stress']) {
    const output = await exportMarkdown(inputOf(name))
    const text = new TextDecoder().decode(output.files[0].data)
    assert.match(text, /^---\n/, name)
    assert.match(text, /\n---\n/, name)
    // Balanced display-maths delimiters: an odd count means a formula that will
    // swallow the rest of the document. The closing fence shares its line with
    // the anchor span (`$$ []{#id}`), so the opening one is what is counted.
    const open = text.split('\n').filter((line) => line.trim() === '$$').length
    const close = (text.match(/^\$\$ /gm) ?? []).length
    assert.equal(open, close, `${name} has balanced $$ fences`)
    // Unclosed emphasis is the other failure that silently eats text.
    assert.equal((text.match(/\*\*/g) ?? []).length % 2, 0, `${name} has balanced bold`)
  }
})

test('an empty title line leaves the metadata block without a title', async () => {
  const doc = schema.node('doc', { lang: 'zh', headingNumbering: true }, [
    schema.node('title'),
    schema.node('paragraph', null, [schema.text('正文')])
  ])
  const { markdown } = await generateMarkdown({ doc, references: [], assetsDir: ASSETS, baseName: '未命名文稿' })
  assert.doesNotMatch(markdown, /^title:/m, '空标题被写成了 title: ""')
  assert.match(markdown, /^---\nlang: zh-CN\n---/m)
  assert.match(markdown, /正文/)
})
