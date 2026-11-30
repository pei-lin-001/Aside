import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { readDocx, readText } from '../lib/docxZip.ts'
import { readDocument } from '../lib/readDocument.ts'
import { collectMedia } from '../lib/media.ts'
import { renderDocument } from '../lib/render.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

function load(name) {
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, name))))
  const model = readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml')
  })
  return { pkg, model, media: collectMedia(pkg) }
}

const { model, media } = load('thesis.docx')
const html = renderDocument(model, { media, footnotes: model.footnotes }).html

test('every paragraph carries its index for click-to-select', () => {
  for (const p of model.paragraphs) {
    if (p.kind === 'footnote') continue
    assert.ok(html.includes(`data-p="${p.index}"`), `paragraph ${p.index} is addressable`)
  }
})

test('headings render at their outline level, not all as h1', () => {
  assert.match(html, /<h1 data-p="3"><span>一、研究背景与意义<\/span><\/h1>/)
  assert.match(html, /<h2 data-p="8"><span>2\.1 传统方法<\/span><\/h2>/)
  assert.match(html, /<h3 data-p="11"><span>2\.2\.1 检测阶段<\/span><\/h3>/)
})

test('lists become real lists with the right start ordinal', () => {
  assert.match(html, /<ol><li data-p="16">/)
  assert.match(html, /<ul><li data-p="20">/)
  // The second ordered list starts at 4, not 1: otherwise "（4）" would render
  // as "1." and the numbering would contradict the text.
  assert.match(html, /<ol start="4"><li data-p="43">/)
})

test('run formatting is kept as inline classes and styles', () => {
  assert.match(html, /<span class="b">大规模<\/span>/)
  assert.match(html, /<span class="i">多字体<\/span>/)
  assert.match(html, /<span class="b i u">开源<\/span>/)
  assert.match(html, /style="font-size:14.0pt;color:#1D5E4D"/)
})

test('table cells are grouped into rows', () => {
  const rows = html.match(/<tr>/g) ?? []
  assert.equal(rows.length, 3)
  assert.match(html, /<td data-p="24"><span class="b">数据集<\/span><\/td>/)
})

test('images are inlined from the package, not guessed from a path', () => {
  assert.match(html, /<img src="data:image\/png;base64,/)
  assert.equal(media.size, 2)
})

test('equations and footnote references get their own markers', () => {
  assert.match(html, /<span class="math" title="E=mc2">/)
  assert.match(html, /<sup class="note" title="[^"]*授权协议[^"]*">\[1\]<\/sup>/)
})

test('text box paragraphs render as an aside, not as body text', () => {
  const boxed = load('textbox.docx')
  const boxedHtml = renderDocument(boxed.model, { media: boxed.media }).html
  assert.match(boxedHtml, /<aside class="textbox" data-p="\d+"><span>文本框里的说明文字<\/span><\/aside>/)
  // The host paragraph keeps its own text and does not absorb the box's.
  assert.match(boxedHtml, /<p data-p="2"><span>正文里有一个文本框：<\/span>/)
})

test('existing revisions render in review state: the new text, not the deleted one', () => {
  const tracked = load('tracked.docx')
  const trackedHtml = renderDocument(tracked.model, { media: tracked.media }).html
  assert.match(trackedHtml, /古籍数字化是文化传承的重要基础工作/)
  assert.doesNotMatch(trackedHtml, /文化传承的基础工作/)
})

test('HTML text is escaped, so a document cannot inject markup', () => {
  const hostile = {
    ...model,
    paragraphs: [
      {
        ...model.paragraphs[0],
        index: 0,
        text: '<script>alert(1)</script>',
        activeText: '<script>alert(1)</script>',
        displayText: '<script>alert(1)</script>',
        runs: [{ start: 0, end: 25, text: '<script>alert(1)</script>', props: {} }],
        objects: [],
        hasImage: false
      }
    ]
  }
  const out = renderDocument(hostile, {}).html
  assert.doesNotMatch(out, /<script>/)
  assert.match(out, /&lt;script&gt;/)
})

test('a document with no paragraphs renders an empty page, not an error', () => {
  const out = renderDocument({ ...model, paragraphs: [] }, {}).html
  assert.equal(out, '')
})
