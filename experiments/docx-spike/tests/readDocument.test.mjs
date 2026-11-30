import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { readDocx, readText } from '../lib/docxZip.ts'
import { readDocument } from '../lib/readDocument.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures')

function load(name) {
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, name))))
  const model = readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml'),
    footnotesXml: readText(pkg, 'word/footnotes.xml'),
    commentsXml: readText(pkg, 'word/comments.xml'),
    settingsXml: readText(pkg, 'word/settings.xml')
  })
  return { pkg, model }
}

const thesis = load('thesis.docx')
const byText = (needle) => thesis.model.paragraphs.find((p) => p.text.includes(needle))

test('paragraphs get stable, gapless indices in document order', () => {
  thesis.model.paragraphs.forEach((p, i) => assert.equal(p.index, i))
  const title = thesis.model.paragraphs[0]
  assert.equal(title.text, '基于深度学习的古籍文字识别方法研究')
  assert.equal(title.style, 'Title')
})

test('headings carry their level from pStyle, not from text guessing', () => {
  const levels = thesis.model.paragraphs
    .filter((p) => p.kind === 'heading')
    .map((p) => `${p.text}@${p.level}`)
  assert.deepEqual(levels, [
    '一、研究背景与意义@1',
    '二、国内外研究现状@1',
    '2.1 传统方法@2',
    '2.2 深度学习方法@2',
    '2.2.1 检测阶段@3',
    '2.2.2 识别阶段@3',
    '三、研究内容与方法@1',
    '四、进度安排@1',
    '参考文献@1'
  ])
})

test('ordered lists are numbered across consecutive items', () => {
  const items = thesis.model.paragraphs.filter((p) => p.list === 'ol')
  assert.deepEqual(
    items.map((p) => p.listNumber),
    [1, 2, 3, 4, 5, 6]
  )
  assert.equal(items[0].style, 'ListNumber')
})

test('bullet lists are marked ul and carry no ordinal', () => {
  const items = thesis.model.paragraphs.filter((p) => p.list === 'ul')
  assert.equal(items.length, 3)
  for (const item of items) assert.equal(item.listNumber, null)
})

test('run ranges tile the paragraph text exactly', () => {
  for (const p of thesis.model.paragraphs) {
    let at = 0
    for (const run of p.runs) {
      assert.equal(run.start, at, `run starts where the last one ended in 「${p.text.slice(0, 12)}」`)
      assert.equal(run.text, p.text.slice(run.start, run.end))
      at = run.end
    }
    assert.equal(at, p.text.length)
  }
})

test('mixed formatting in one paragraph is kept per run', () => {
  const p = byText('第一，构建')
  assert.equal(p.runs.length, 9)
  const bold = p.runs.find((r) => r.text === '大规模')
  assert.equal(bold.props.bold, true)
  const italic = p.runs.find((r) => r.text === '多字体')
  assert.equal(italic.props.italic, true)
  assert.equal(italic.props.bold, undefined)
  const small = p.runs.find((r) => r.text === '轻量化')
  assert.equal(small.props.sizeHalfPoints, 28)
  assert.equal(small.props.color, '1D5E4D')
  const fancy = p.runs.find((r) => r.text === '开源')
  assert.deepEqual(fancy.props, { bold: true, italic: true, underline: true })
})

test('table cells are paragraphs with their logical row and column', () => {
  const cells = thesis.model.paragraphs.filter((p) => p.kind === 'tableCell')
  assert.equal(cells.length, 9)
  assert.deepEqual(
    cells.map((c) => `${c.table.row},${c.table.col}:${c.text}`),
    ['0,0:数据集', '0,1:页数', '0,2:字符数', '1,0:Train', '1,1:4000', '1,2:1,280,000', '2,0:Test', '2,1:1000', '2,2:320,000']
  )
  assert.ok(cells.every((c) => c.table.tableIndex === 0))
})

test('OMML equations are not lost', () => {
  const maths = thesis.model.paragraphs.filter((p) => p.hasMath)
  assert.equal(maths.length, 2)
  assert.equal(maths[0].objects.find((o) => o.type === 'math').text, 'E=mc2')
  assert.equal(maths[1].objects.find((o) => o.type === 'math').text, '12')
})

test('images are reported with their relationship id', () => {
  const images = thesis.model.paragraphs.filter((p) => p.hasImage)
  assert.equal(images.length, 2)
  assert.ok(images[0].objects.some((o) => o.type === 'image' && o.embed.startsWith('rId')))
  // An inline image shares its paragraph with text, which the writer must refuse.
  const mixed = byText('图 2 中的红色标记')
  assert.equal(mixed.hasImage, true)
  assert.equal(mixed.runs.length, 3)
})

test('footnote references are kept in place with their note text', () => {
  const p = byText('这里引用一条脚注')
  assert.equal(p.hasNoteRef, true)
  assert.deepEqual(p.objects.filter((o) => o.type === 'footnoteRef').map((o) => o.id), [1])
  assert.equal(thesis.model.footnotes.get(1), ' 脚注：数据集的授权协议见附录 A。'.trim())
  const noteParagraphs = thesis.model.paragraphs.filter((p) => p.kind === 'footnote')
  assert.equal(noteParagraphs.length, 1)
  assert.equal(noteParagraphs[0].footnoteId, 1)
})

test('hyperlinks contribute their text to the paragraph', () => {
  const p = byText('公开数据集主页')
  assert.equal(p.text, '详见 公开数据集主页 这一页。')
})

test('existing revisions are read in review state, deleted text kept aside', () => {
  const tracked = load('tracked.docx').model
  const p = tracked.paragraphs.find((x) => x.text.includes('古籍数字化'))
  assert.match(p.text, /基础工作。/)
  assert.match(p.activeText, /重要基础工作/)
  assert.equal(p.revisions.deleted, 1)
  assert.equal(p.revisions.inserted, 1)
  assert.deepEqual(p.revisions.authors, ['审阅者'])
  assert.equal(p.displayText, '古籍数字化是文化传承的重要基础工作。近年来，深度学习在文字识别领域取得了显著进展，但面向竖排、繁体、异体字密集的古籍页面，现有方法的准确率仍然不足。')
})

test('revision runs are flagged per run', () => {
  const tracked = load('tracked.docx').model
  const p = tracked.paragraphs.find((x) => x.text.includes('第一，构建'))
  const inserted = p.runs.filter((r) => r.inserted)
  assert.equal(inserted.length, 1)
  assert.equal(inserted[0].text, '第一，构建')
  assert.equal(inserted[0].author, '审阅者')
})

test('fields are read as their result text and reported as a hazard', () => {
  const fields = load('fields.docx').model
  const toc = fields.paragraphs.find((p) => p.text.startsWith('一、研究背景与意义\t1'))
  assert.ok(toc, 'TOC result paragraph exists')
  const fieldPara = fields.paragraphs.find((p) => p.text === '见第 3 页。')
  assert.ok(fieldPara.objects.some((o) => o.type === 'field' && /PAGEREF/.test(o.instruction)))
  assert.ok(fields.hazards.some((h) => h.kind === 'field' && /TOC|PAGEREF/.test(h.detail)))
})

test('content controls are marked on their paragraphs', () => {
  const controls = load('controls.docx').model
  const inControl = controls.paragraphs.filter((p) => p.inContentControl)
  assert.ok(inControl.length >= 2)
  assert.ok(controls.hazards.some((h) => h.kind === 'contentControl'))
  // The inline control's text still reads as part of the sentence, and the
  // paragraph it sits in is flagged as non-editable.
  const p = controls.paragraphs.find((x) => x.text.startsWith('数据集构建：'))
  assert.equal(p.text, '数据集构建：以公开古籍扫描件为基础，人工校对 5000 页。')
  assert.equal(p.inContentControl, true)
})

test('text boxes are separate paragraphs tagged textbox', () => {
  const textbox = load('textbox.docx').model
  const boxes = textbox.paragraphs.filter((p) => p.kind === 'textbox')
  assert.equal(boxes.length, 1)
  assert.equal(boxes[0].text, '文本框里的说明文字')
  assert.ok(textbox.hazards.some((h) => h.kind === 'textbox'))
})

test('section breaks are flagged on the paragraph that ends the section', () => {
  const sections = load('sections.docx').model
  const breaks = sections.paragraphs.filter((p) => p.sectionBreak)
  assert.equal(breaks.length, 2)
  assert.ok(sections.hazards.some((h) => h.kind === 'sectionBreak' && h.detail === 'continuous'))
})

test('nested tables are reported, and their inner text still reads', () => {
  const nested = load('nested.docx').model
  assert.ok(nested.hazards.some((h) => h.kind === 'nestedTable'))
  assert.ok(nested.paragraphs.some((p) => p.text === '内层第一行'))
  const depths = new Set(nested.paragraphs.filter((p) => p.kind === 'tableCell').map((p) => p.table.depth))
  assert.ok(depths.size >= 1)
})

test('comments are detected even when python-docx wrote them', () => {
  const comments = load('comments.docx').model
  assert.ok(comments.hazards.some((h) => h.kind === 'comment'))
})

test('list numbering also comes from the style, not only from direct numPr', () => {
  // python-docx's ListNumber style carries the numPr, so the paragraphs
  // themselves have none.  Dropping styles.xml must not silently turn the
  // list into plain text: this pins the dependency the plan calls out.
  const pkg = readDocx(new Uint8Array(readFileSync(join(FIXTURES, 'thesis.docx'))))
  const withoutStyles = readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml')
  })
  assert.equal(withoutStyles.paragraphs.filter((p) => p.list === 'ol').length, 0)

  const withStyles = readDocument({
    documentXml: readText(pkg, 'word/document.xml'),
    stylesXml: readText(pkg, 'word/styles.xml'),
    numberingXml: readText(pkg, 'word/numbering.xml')
  })
  assert.deepEqual(
    withStyles.paragraphs.filter((p) => p.list === 'ol').map((p) => p.listNumber),
    [1, 2, 3, 4, 5, 6]
  )
})

test('reading is deterministic: same file, same model', () => {
  const again = load('thesis.docx').model
  assert.deepEqual(
    again.paragraphs.map((p) => [p.index, p.kind, p.style, p.text]),
    thesis.model.paragraphs.map((p) => [p.index, p.kind, p.style, p.text])
  )
})

test('every paragraph remembers where it starts in document.xml', () => {
  const xml = thesis.model.xml
  for (const p of thesis.model.paragraphs) {
    if (p.kind === 'footnote') continue
    assert.equal(xml.slice(p.xmlStart, p.xmlStart + 4), '<w:p', `paragraph ${p.index} offset points at a w:p`)
  }
})
