/**
 * A manuscript whose references no longer resolve still exports.
 *
 * A figure deleted after it was cross-referenced, or a library item removed
 * after it was cited: the editor prints `??` / `[?]` and the file saves (see
 * `tests/writing/fixObjects.test.mjs`). Every exporter has to survive the same
 * document — `#ref` to a label Typst does not have aborts the whole compile,
 * which lost the entire PDF to one dangling reference.
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { unzipSync, strFromU8 } from 'fflate'

import { generateTypst } from '../../src/main/writing/export/typst/source.ts'
import { exportPdfWith } from '../../src/main/writing/export/typst/index.ts'
import { buildDocx } from '../../src/main/writing/export/word/index.ts'
import { generateLatex } from '../../src/main/writing/export/text/latex.ts'
import { generateMarkdown } from '../../src/main/writing/export/text/markdown.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

const WORKSPACE = join(import.meta.dirname, '..', '..')
const ASSETS = join(import.meta.dirname, '..', 'fixtures', 'writing', 'assets')
const WORDS = ['前面的话', '中间的话', '后面的话', '结尾段落']

const file = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '悬空引用' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '前面的话' },
          { type: 'cross_ref', attrs: { target: 'gone', form: 'label' } },
          { type: 'text', text: '中间的话' },
          { type: 'citation', attrs: { ids: ['deleted-item'] } },
          { type: 'text', text: '后面的话' }
        ]
      },
      { type: 'paragraph', content: [{ type: 'text', text: '结尾段落' }] }
    ]
  }
}

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-chat-fix-objects-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

/** The document, parsed through the same loader the editor uses. */
function input() {
  const { doc } = parseManuscript(file, [])
  return { doc, references: [], assetsDir: ASSETS, baseName: 'dangling' }
}

/** Typst writes the page tree count; `pdfinfo` would do the same. */
function pageCount(pdf) {
  const text = Buffer.from(pdf).toString('latin1')
  const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((match) => Number(match[1]))
  assert.ok(counts.length, 'the PDF has a page tree')
  return Math.max(...counts)
}

test('objects#4 悬空 cross_ref：Typst 源打印 ??，不再写一个指向不存在 label 的 #ref', () => {
  const { source } = generateTypst(input())
  assert.match(source, /\?\?/)
  assert.doesNotMatch(source, /#ref\(<m_gone/)
  for (const word of WORDS) assert.ok(source.includes(word), `the source keeps ${word}`)
})

test('objects#4 悬空 cross_ref：PDF 真的编得出来（修之前是 "label does not exist"）', async (t) => {
  const root = await workspace(t)
  const output = await exportPdfWith(input(), { env: { packaged: false, appPath: WORKSPACE }, target: root })
  const pdf = output.files[0]
  assert.equal(pdf.path, 'dangling.pdf')
  assert.ok(pdf.data.length > 10_000, `a real PDF came out (${pdf.data.length} bytes)`)
  assert.ok(pageCount(pdf.data) >= 1)
  assert.deepEqual(output.warnings, [])
})

test('objects#4 悬空 citation 也照样编（回归：这一条修之前就能过）', async (t) => {
  const root = await workspace(t)
  const onlyCitation = {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '悬空文献' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '前面的话' }, { type: 'citation', attrs: { ids: ['deleted-item'] } }] }
      ]
    }
  }
  const { doc } = parseManuscript(onlyCitation, [])
  const output = await exportPdfWith(
    { doc, references: [], assetsDir: ASSETS, baseName: 'dangling-citation' },
    { env: { packaged: false, appPath: WORKSPACE }, target: root }
  )
  assert.ok(output.files[0].data.length > 10_000)
})

test('objects#4 docx / LaTeX / Markdown 都保留悬空引用两侧的文字', async () => {
  const source = input()
  const docx = await buildDocx(source, {})
  const xml = strFromU8(unzipSync(docx.data)['word/document.xml'])
  for (const word of WORDS) assert.ok(xml.includes(word), `docx keeps ${word}`)
  const tex = generateLatex(source).tex
  for (const word of WORDS) assert.ok(tex.includes(word), `LaTeX keeps ${word}`)
  const markdown = generateMarkdown(source).markdown
  for (const word of WORDS) assert.ok(markdown.includes(word), `Markdown keeps ${word}`)
})
