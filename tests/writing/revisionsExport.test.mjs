import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { manuscriptSchema } from '../../src/shared/writing/schema/schema.ts'
import { generateMarkdown } from '../../src/main/writing/export/text/markdown.ts'
import { generateLatex } from '../../src/main/writing/export/text/latex.ts'
import { generateTypst } from '../../src/main/writing/export/typst/source.ts'

/**
 * Every output except Word is defined as "accept all": a manuscript exported
 * while a rewrite is still undecided must not print both the old and the new
 * sentence. Word is the one format that keeps the pair as tracked changes.
 */
const schema = manuscriptSchema
const mark = (type, id) =>
  schema.marks[type].create({ id, author: '模型', time: '2026-12-01T00:00:00Z' })

function document() {
  return schema.node('doc', { lang: 'zh', headingNumbering: false }, [
    schema.node('title', null, [schema.text('修订导出')]),
    schema.node('paragraph', null, [
      schema.text('保留'),
      schema.text('新说法', [mark('suggestion_insert', 's1')]),
      schema.text('旧说法', [mark('suggestion_delete', 'd1')])
    ])
  ])
}

test('Markdown, LaTeX and Typst all export the accepted text, never both versions', async (t) => {
  const assetsDir = await mkdtemp(join(tmpdir(), 'revisions-export-'))
  t.after(() => rm(assetsDir, { recursive: true, force: true }))
  const doc = document()
  const references = []

  const markdown = generateMarkdown({ doc, references }).markdown
  assert.match(markdown, /保留新说法/)
  assert.doesNotMatch(markdown, /旧说法/)

  const latex = generateLatex({ doc, references }).tex
  assert.match(latex, /保留新说法/)
  assert.doesNotMatch(latex, /旧说法/)

  const typst = generateTypst({ doc, references, assetsDir, baseName: '修订导出' }).source
  assert.match(typst, /保留新说法/)
  assert.doesNotMatch(typst, /旧说法/)
})
