/**
 * Paragraph layout in the four exports, and back in through the .docx import.
 *
 * The source file's attributes mean the same thing everywhere: an alignment,
 * a first-line indent and a left indent on a paragraph (and on a heading or the
 * title), an alignment on a figure, table or display equation, and a page
 * break. Word and Typst write all of them; LaTeX writes all but the object
 * alignment of an equation; Markdown, which has no such concepts, writes the
 * page break as a comment and leaves alignment to the reader's stylesheet.
 * Those last two are stated in the tests, not silently dropped.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'

import { importDocx } from '../../src/main/writing/import/docx/index.ts'
import { generateLatex } from '../../src/main/writing/export/text/latex.ts'
import { generateMarkdown } from '../../src/main/writing/export/text/markdown.ts'
import { generateTypst } from '../../src/main/writing/export/typst/source.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { buildPlan } from '../../src/main/writing/export/plan.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'

const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const text = (value) => schema.text(value)
const para = (value, attrs = null) => node('paragraph', attrs, [text(value)])

/** One manuscript containing every layout the task asked for. */
function manuscript() {
  return schema.node('doc', null, [
    node('title', null, [text('标题')]),
    node('heading', { level: 1, id: 'h1', align: 'left' }, [text('一')]),
    para('右对齐', { align: 'right', indentFirst: false, indentLeft: 1 }),
    para('两字缩进', { align: 'justify', indentFirst: true, indentLeft: 0 }),
    node('page_break'),
    para('新页'),
    node('table_block', { id: 't1', align: 'right' }, [
      node('table_caption', null, [text('表')]),
      node('table', { grid: null }, [
        node('table_row', null, [node('table_cell', null, [para('格')])])
      ])
    ]),
    node('math_display', { id: 'e1', latex: 'x^2', align: 'left' })
  ])
}

const input = () => ({ doc: manuscript(), references: [], assetsDir: '/nonexistent', baseName: 'layout' })

function documentXml(data) {
  return strFromU8(unzipSync(data)['word/document.xml'])
}

test('the plan carries the layout of every block, and the page break', () => {
  const plan = buildPlan(manuscript(), [])
  const paragraph = plan.blocks.find((block) => block.kind === 'paragraph' && block.align === 'right')
  assert.equal(paragraph.indentFirst, false)
  assert.equal(paragraph.indentLeft, 1)
  const heading = plan.blocks.find((block) => block.kind === 'heading')
  assert.equal(heading.align, 'left')
  const table = plan.blocks.find((block) => block.kind === 'table')
  assert.equal(table.align, 'right')
  const equation = plan.blocks.find((block) => block.kind === 'equation')
  assert.equal(equation.align, 'left')
  assert.ok(plan.blocks.some((block) => block.kind === 'page_break'))
})

test('Word writes alignment, indents, the page break and the table alignment', async () => {
  const { data } = await buildDocx(input())
  const xml = documentXml(data)

  // Paragraph: right, no first line, one unit (two hanzi) of left indent.
  assert.match(xml, /<w:jc w:val="right"\/>/)
  assert.match(xml, /<w:ind [^>]*w:firstLine="0"/)
  assert.match(xml, /<w:ind [^>]*w:left="480"/)
  // Explicitly justified: Word's own "both".
  assert.match(xml, /<w:jc w:val="both"\/>/)
  // First-line indent on, in Word's hundredths of a character.
  assert.match(xml, /<w:ind [^>]*w:firstLineChars="200"/)
  // The heading's own alignment.
  assert.match(xml, /<w:pStyle w:val="Heading1"\/><w:jc w:val="left"\/>/)
  // The break is a run, not a property of the next paragraph.
  assert.match(xml, /<w:br w:type="page"\/>/)
  // The table carries the alignment in its own properties.
  assert.match(xml, /<w:tblPr>[\s\S]*?<w:jc w:val="right"\/>/)
})

test('Typst writes the same layout in its own scoped rules', () => {
  const { source } = generateTypst(input())
  assert.match(source, /#align\(left\)\[= 一 /)
  assert.match(source, /#align\(right\)\[#pad\(left: 2em\)\[#set par\(first-line-indent: 0em\)\n右对齐\]\]/)
  assert.match(source, /#set par\(first-line-indent: 2em\)\n两字缩进/)
  assert.match(source, /#pagebreak\(\)/)
  assert.match(source, /#align\(right\)\[#figure\(\n  kind: table,/)
  assert.match(source, /#align\(left\)\[\$ x\^2 \$/)
})

test('LaTeX writes alignment, indents and the page break', () => {
  const { tex } = generateLatex(input())
  assert.match(tex, /\\begin\{flushleft\}\n\\section\{一\}/)
  assert.match(tex, /\{\\raggedleft \\setlength\{\\leftskip\}\{2em\} \\noindent 右对齐\\par\}/)
  assert.match(tex, /\{\\indent 两字缩进\\par\}/)
  assert.match(tex, /\\newpage/)
  assert.match(tex, /\\begin\{table\}\[htbp\]\n  \\raggedleft/)
  // The numbered equation keeps its tab layout, so its alignment is not applied.
  assert.match(tex, /\\begin\{equation\}/)
})

test('Markdown has no alignment of its own, and keeps the break as a comment', () => {
  const { markdown } = generateMarkdown(input())
  assert.match(markdown, /<!-- page break -->/)
  assert.doesNotMatch(markdown, /text-align|first-line-indent|pagebreak/)
  // Content is untouched: the words and the table row are still there.
  assert.match(markdown, /右对齐/)
  assert.match(markdown, /格/)
})

test('.docx import reads alignment, indents and the page break back', async () => {
  const { data } = await buildDocx(input())
  const imported = await importDocx(data)
  const doc = imported.manuscript.doc
  const blocks = []
  doc.forEach((child) => blocks.push(child))

  const right = blocks.find((child) => child.type.name === 'paragraph' && child.textContent === '右对齐')
  assert.equal(right.attrs.align, 'right')
  assert.equal(right.attrs.indentFirst, false)
  assert.equal(right.attrs.indentLeft, 1)

  const firstLine = blocks.find((child) => child.type.name === 'paragraph' && child.textContent === '两字缩进')
  assert.equal(firstLine.attrs.align, 'justify')
  assert.equal(firstLine.attrs.indentFirst, true)
  assert.equal(firstLine.attrs.indentLeft, 0)

  const heading = blocks.find((child) => child.type.name === 'heading')
  assert.equal(heading.attrs.align, 'left')

  const breaks = blocks.filter((child) => child.type.name === 'page_break')
  assert.equal(breaks.length, 1)
})
