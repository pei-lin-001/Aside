/**
 * Word import edge cases borrowed from the reference libraries' own test suites.
 *
 * Each test name carries the case it was translated from:
 *   ~/Dev/aside-refs/mwilliamson_mammoth.js/test/docx/*.tests.js (BSD-2-Clause)
 *   ~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/docx/paragraphParser.test.ts (Apache-2.0)
 *
 * Where our schema deliberately differs from the reference (we merge text runs
 * with equal marks, we have no bookmark nodes, a tab is a space), the test says
 * so in a comment; everything else is expected to behave the way Word shows
 * the file.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { strToU8, zipSync } from 'fflate'

import { importDocx } from '../../src/main/writing/import/docx/index.ts'

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function documentXml(body) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${body}</w:body></w:document>`
}

function stylesXml(styles) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W_NS}">${styles}</w:styles>`
}

function numberingXml(numbering) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W_NS}">${numbering}</w:numbering>`
}

function footnotesXml(notes) {
  return `<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="${W_NS}">${notes}</w:footnotes>`
}

function relsXml(rels) {
  return `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`
}

function packageOf(parts) {
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])))
}

/** Import a hand-written body; every extra part is optional. */
async function importBody(body, extra = {}, options) {
  const parts = { 'word/document.xml': documentXml(body), ...extra }
  return importDocx(packageOf(parts), options)
}

const docOf = (result) => result.manuscript.doc.toJSON()

function collect(node, matches, out = []) {
  if (matches(node)) out.push(node)
  for (const child of node.content ?? []) collect(child, matches, out)
  return out
}

const textOf = (node) => (node.type === 'text' ? node.text : (node.content ?? []).map(textOf).join(''))
const types = (json) => (json.content ?? []).map((node) => node.type)
const warnings = (result) => result.warnings.join(' | ')

/** The text of a paragraph together with the marks it carries. */
function markedText(json) {
  return (json.content ?? []).flatMap((paragraph) =>
    (paragraph.content ?? []).map((node) => ({
      text: node.text,
      marks: (node.marks ?? []).map((mark) => mark.type)
    }))
  )
}

// ---------------------------------------------------------------------------
// styles-reader.tests.js
// ---------------------------------------------------------------------------

test('styles-reader: paragraph style can be found by ID', async () => {
  const result = await importBody('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>', {
    'word/styles.xml': stylesXml('<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>')
  })
  const headings = collect(docOf(result), (node) => node.type === 'heading')
  assert.equal(headings.length, 1)
  assert.equal(headings[0].attrs.level, 1)
})

test('styles-reader: style name is null if w:name element does not exist', async () => {
  const result = await importBody('<w:p><w:pPr><w:pStyle w:val="MyStyle"/></w:pPr><w:r><w:t>无名样式</w:t></w:r></w:p>', {
    'word/styles.xml': stylesXml('<w:style w:type="paragraph" w:styleId="MyStyle"/>')
  })
  // No name and no outline level: nothing says this is a heading, and the text
  // must still arrive as an ordinary paragraph. (A style whose *id* is
  // `Heading1` is still read as a heading on purpose: Word's built-in ids are
  // recognised even when the name is missing, which is how a localized file
  // without `w:name` keeps its structure.)
  assert.deepEqual(types(docOf(result)), ['paragraph'])
  assert.equal(textOf(docOf(result)), '无名样式')
})

test('styles-reader: paragraph and character styles are distinct', async () => {
  const result = await importBody('<w:p><w:pPr><w:pStyle w:val="Custom1"/></w:pPr><w:r><w:t>正文</w:t></w:r></w:p>', {
    'word/styles.xml': stylesXml(
      '<w:style w:type="character" w:styleId="Custom1"><w:name w:val="Heading 1"/></w:style>'
    )
  })
  // A `pStyle` pointing at a character style names nothing: Word shows a plain
  // paragraph, not a heading. (A style id that is itself a built-in heading id
  // is still read as a heading, name or not.)
  assert.deepEqual(types(docOf(result)), ['paragraph'])
})

test('styles-reader: when multiple style elements have same style ID then only first element is used', async () => {
  const result = await importBody('<w:p><w:pPr><w:pStyle w:val="H1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>', {
    'word/styles.xml': stylesXml(
      '<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="Heading 1"/></w:style>' +
        '<w:style w:type="paragraph" w:styleId="H1"><w:name w:val="Normal"/></w:style>'
    )
  })
  assert.deepEqual(types(docOf(result)), ['heading'])
})

test('body-reader: warning is emitted when paragraph style cannot be found', async () => {
  const result = await importBody('<w:p><w:pPr><w:pStyle w:val="Nope"/></w:pPr><w:r><w:t>正文</w:t></w:r></w:p>')
  assert.equal(textOf(docOf(result)), '正文')
  // mammoth warns here; our warning list is an aggregated set of sentences, and
  // an undefined style loses nothing visible, so it stays silent.
  test.todo('undefined style ID is reported as a warning')
})

// ---------------------------------------------------------------------------
// numbering-xml.tests.js / body-reader.tests.js (numbering)
// ---------------------------------------------------------------------------

const DECIMAL_0 = numberingXml(
  '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>'
)

test('body-reader: when numbering properties are missing w:ilvl then level of 0 is assumed', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>条目</w:t></w:r></w:p>',
    { 'word/numbering.xml': DECIMAL_0 }
  )
  assert.deepEqual(types(docOf(result)), ['ordered_list'])
  assert.equal(textOf(docOf(result)), '条目')
})

test('body-reader: numbering properties are ignored if w:numId is missing', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>段落</w:t></w:r></w:p>',
    { 'word/numbering.xml': DECIMAL_0 }
  )
  assert.deepEqual(types(docOf(result)), ['paragraph'])
})

test('body-reader: paragraph has numbering from paragraph style if present', async () => {
  const result = await importBody('<w:p><w:pPr><w:pStyle w:val="List"/></w:pPr><w:r><w:t>样式列表</w:t></w:r></w:p>', {
    'word/styles.xml': stylesXml(
      '<w:style w:type="paragraph" w:styleId="List"><w:name w:val="List Paragraph"/>' +
        '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>'
    ),
    'word/numbering.xml': DECIMAL_0
  })
  assert.deepEqual(types(docOf(result)), ['ordered_list'])
})

test('body-reader: numbering properties in paragraph properties takes precedence over numbering in paragraph style', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:pStyle w:val="Bullet"/><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>直排编号</w:t></w:r></w:p>',
    {
      'word/styles.xml': stylesXml(
        '<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="List Paragraph"/>' +
          '<w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr></w:style>'
      ),
      'word/numbering.xml': numberingXml(
        '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>' +
          '<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
          '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>' +
          '<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>'
      )
    }
  )
  assert.deepEqual(types(docOf(result)), ['ordered_list'])
})

test('numbering-xml: w:num element referencing non-existent w:abstractNumId is ignored', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:numPr><w:numId w:val="9"/></w:numPr></w:pPr><w:r><w:t>悬空编号</w:t></w:r></w:p>',
    {
      'word/numbering.xml': numberingXml('<w:num w:numId="9"><w:abstractNumId w:val="77"/></w:num>')
    }
  )
  // No level to read: the text survives as a plain paragraph.
  assert.deepEqual(types(docOf(result)), ['paragraph'])
  assert.equal(textOf(docOf(result)), '悬空编号')
})

test('numbering-xml: when level is missing w:numFmt then level is ordered', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>无格式</w:t></w:r></w:p>',
    {
      'word/numbering.xml': numberingXml(
        '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"/></w:abstractNum>' +
          '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>'
      )
    }
  )
  assert.deepEqual(types(docOf(result)), ['ordered_list'])
})

test('numbering-xml: given previous other level with index of 0 when level is missing w:ilvl then level is ignored', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>项目</w:t></w:r></w:p>',
    {
      'word/numbering.xml': numberingXml(
        '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>' +
          '<w:lvl><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>' +
          '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>'
      )
    }
  )
  // The first `w:ilvl="0"` level wins; the malformed one after it is ignored,
  // so the item stays a bullet.
  assert.deepEqual(types(docOf(result)), ['bullet_list'])
})

// ---------------------------------------------------------------------------
// notes-reader.tests.js
// ---------------------------------------------------------------------------

for (const type of ['separator', 'continuationSeparator']) {
  test(`notes-reader: footnotes of type ${type} are ignored`, async () => {
    const result = await importBody(
      '<w:p><w:r><w:t>正文</w:t><w:footnoteReference w:id="1"/></w:r></w:p>',
      {
        'word/footnotes.xml': footnotesXml(
          `<w:footnote w:id="1" w:type="${type}"><w:p><w:r><w:t>分隔符</w:t></w:r></w:p></w:footnote>`
        )
      }
    )
    const notes = collect(docOf(result), (node) => node.type === 'footnote')
    assert.equal(notes.length, 0, 'a separator is not a note')
    assert.equal(textOf(docOf(result)), '正文')
  })
}

test('notes-reader: ID and body of footnote are read', async () => {
  const result = await importBody(
    '<w:p><w:r><w:t>正文</w:t><w:footnoteReference w:id="2"/></w:r></w:p>',
    {
      'word/footnotes.xml': footnotesXml('<w:footnote w:id="2"><w:p><w:r><w:t>注文</w:t></w:r></w:p></w:footnote>')
    }
  )
  const notes = collect(docOf(result), (node) => node.type === 'footnote')
  assert.equal(notes.length, 1)
  assert.equal(textOf(notes[0]), '注文')
})

// ---------------------------------------------------------------------------
// body-reader.tests.js (runs, breaks, hyperlinks, bookmarks)
// ---------------------------------------------------------------------------

test('body-reader: run properties not included as child of run', async () => {
  const result = await importBody(
    '<w:p><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>粗体</w:t></w:r></w:p>'
  )
  assert.deepEqual(markedText(docOf(result)), [{ text: '粗体', marks: ['strong'] }])
})

test('paragraphParser: keeps run-boundary ordering when runs share formatting', async () => {
  const result = await importBody(
    '<w:p><w:r><w:rPr><w:b/></w:rPr></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>one</w:t></w:r>' +
      '<w:r><w:rPr><w:b/></w:rPr><w:t>two</w:t></w:r><w:r><w:t>plain</w:t></w:r></w:p>'
  )
  // The leading empty run leaves nothing behind; equal marks merge into one
  // text node, which is how our schema stores emphasis (the reference keeps
  // runs apart because it writes the file back).
  assert.deepEqual(markedText(docOf(result)), [
    { text: 'onetwo', marks: ['strong'] },
    { text: 'plain', marks: [] }
  ])
})

test('body-reader: w:tab is read as document tab element', async () => {
  const result = await importBody('<w:p><w:r><w:t>前</w:t><w:tab/><w:t>后</w:t></w:r></w:p>')
  assert.equal(textOf(docOf(result)), '前 后')
})

test('body-reader: w:br without explicit type is read as line break', async () => {
  const result = await importBody('<w:p><w:r><w:t>x</w:t><w:br/><w:t>y</w:t></w:r></w:p>')
  assert.equal(textOf(docOf(result)), 'x y')
})

test('body-reader: w:br with textWrapping type is read as line break', async () => {
  const result = await importBody('<w:p><w:r><w:t>x</w:t><w:br w:type="textWrapping"/><w:t>y</w:t></w:r></w:p>')
  assert.equal(textOf(docOf(result)), 'x y')
})

test('body-reader: w:br with page type is read as page break', async () => {
  const result = await importBody('<w:p><w:r><w:t>x</w:t><w:br w:type="page"/><w:t>y</w:t></w:r></w:p>')
  assert.deepEqual(types(docOf(result)), ['paragraph', 'page_break', 'paragraph'])
})

test('body-reader: w:br with column type is read as column break', async () => {
  const result = await importBody('<w:p><w:r><w:t>x</w:t><w:br w:type="column"/><w:t>y</w:t></w:r></w:p>')
  // Columns are pagination, not content: the break goes, the words stay.
  assert.deepEqual(types(docOf(result)), ['paragraph'])
  assert.equal(textOf(docOf(result)), 'xy')
})

test('body-reader: warning on breaks that aren\'t recognised', async () => {
  const result = await importBody('<w:p><w:r><w:t>x</w:t><w:br w:type="unknownBreakType"/><w:t>y</w:t></w:r></w:p>')
  assert.equal(textOf(docOf(result)), 'x y')
  test.todo('an unknown w:br type is reported as a warning')
})

test('body-reader: w:sym with a private-use code point is not pasted into the text', async () => {
  const result = await importBody(
    '<w:p><w:r><w:t>x</w:t><w:sym w:font="Dingwings" w:char="F028"/><w:t>y</w:t></w:r></w:p>'
  )
  // Wingdings/Symbol code points live in the private use area; Word draws them
  // through the embedded font, an editor without that font shows tofu.
  assert.equal(/[\uE000-\uF8FF]/.test(textOf(docOf(result))), false, 'no private-use character in the text')
  assert.equal(textOf(docOf(result)), 'xy')
  assert.match(warnings(result), /符号/)
})

test('body-reader: w:hyperlink is read as external hyperlink if it has a relationship ID', async () => {
  const result = await importBody('<w:p><w:hyperlink r:id="rId42"><w:r><w:t>外链</w:t></w:r></w:hyperlink></w:p>', {
    'word/_rels/document.xml.rels': relsXml(
      '<Relationship Id="rId42" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/>'
    )
  })
  const marks = markedText(docOf(result))
  assert.equal(marks[0].text, '外链')
  assert.ok(marks[0].marks.includes('link'))
})

test('body-reader: w:hyperlink is ignored if it does not have a relationship ID nor anchor', async () => {
  const result = await importBody('<w:p><w:hyperlink><w:r><w:t>无目标</w:t></w:r></w:hyperlink></w:p>')
  assert.deepEqual(markedText(docOf(result)), [{ text: '无目标', marks: [] }])
})

test('body-reader: w:hyperlink is read as internal hyperlink if it has an anchor', async () => {
  const result = await importBody(
    '<w:p><w:hyperlink w:anchor="_Toc1"><w:r><w:t>内链</w:t></w:r></w:hyperlink></w:p>'
  )
  // Bookmarks do not exist in the manuscript schema, so an in-document link
  // becomes its text.
  assert.deepEqual(markedText(docOf(result)), [{ text: '内链', marks: [] }])
})

test('body-reader: _GoBack bookmark is ignored', async () => {
  const result = await importBody(
    '<w:p><w:bookmarkStart w:id="0" w:name="_GoBack"/><w:r><w:t>正文</w:t></w:r>' +
      '<w:bookmarkEnd w:id="0"/></w:p>'
  )
  assert.equal(textOf(docOf(result)), '正文')
  assert.equal(warnings(result), '')
})

test('body-reader: complex fields keep the result and drop the instruction', async () => {
  const result = await importBody(
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText> REF _Ref1 \\h </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>图 1</w:t></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
  )
  assert.equal(textOf(docOf(result)), '图 1')
  // The REF becomes its text; mammoth stays silent, we count it because the
  // cross-reference is no longer live.
  assert.match(warnings(result), /交叉引用/)
})

test('body-reader: a field with no result leaves no instruction text', async () => {
  const result = await importBody(
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
      '<w:r><w:instrText> PAGE </w:instrText></w:r>' +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>后文</w:t></w:r></w:p>'
  )
  assert.equal(textOf(docOf(result)), '后文')
})

test('paragraphParser: keeps a simple field that lives inside an inline SDT', async () => {
  const result = await importBody(
    '<w:p><w:sdt><w:sdtPr><w:alias w:val="title-control"/></w:sdtPr><w:sdtContent>' +
      '<w:fldSimple w:instr="TITLE"><w:r><w:t>Cached title</w:t></w:r></w:fldSimple>' +
      '</w:sdtContent></w:sdt></w:p>'
  )
  assert.equal(textOf(docOf(result)), 'Cached title')
})

test('body-reader: emits warning on unrecognised element', async () => {
  const result = await importBody(
    '<w:p><w:r><w:t>a</w:t></w:r></w:p><w:bogusElement><w:p><w:r><w:t>藏在里面</w:t></w:r></w:p></w:bogusElement>' +
      '<w:p><w:r><w:t>b</w:t></w:r></w:p>'
  )
  // The import must not stop at an element it does not know, and the paragraphs
  // around it must still arrive.
  assert.deepEqual(types(docOf(result)), ['paragraph', 'paragraph', 'paragraph'])
  assert.equal(textOf(docOf(result)), 'a藏在里面b')
  test.todo('an unrecognised element is reported as a warning')
})

// ---------------------------------------------------------------------------
// body-reader.tests.js (table, revisions)
// ---------------------------------------------------------------------------

test('body-reader: w:gridSpan is read as colSpan for table cell', async () => {
  const result = await importBody(
    '<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>合并</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  )
  const cells = collect(docOf(result), (node) => node.type === 'table_cell')
  assert.equal(cells.length, 1)
  assert.equal(cells[0].attrs.colspan, 2)
  assert.equal(textOf(cells[0]), '合并')
})

test('body-reader: paragraph properties inside a table cell are read', async () => {
  const result = await importBody(
    '<w:tbl><w:tr><w:tc><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>表内标题</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    { 'word/styles.xml': stylesXml('<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>') }
  )
  const cell = collect(docOf(result), (node) => node.type === 'table_cell')[0]
  // Our schema wants a cell to start with a paragraph (`paragraph block*`), so
  // a heading that opens a cell keeps an empty paragraph in front of it.
  assert.deepEqual((cell.content ?? []).map((node) => node.type), ['paragraph', 'heading'])
  assert.equal(textOf(cell), '表内标题')
})

test('body-reader: warning if non-row in table', async () => {
  const result = await importBody(
    '<w:tbl><w:p><w:r><w:t>散段落</w:t></w:r></w:p><w:tr><w:tc><w:p><w:r><w:t>格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  )
  // The stray paragraph is not a row; the row that follows must still arrive.
  assert.equal(textOf(docOf(result)), '格')
  test.todo('a non-row element in a table is reported as a warning')
})

test('body-reader: children of w:ins are converted normally', async () => {
  const result = await importBody(
    '<w:p><w:r><w:t>a</w:t></w:r><w:ins w:id="1" w:author="老师"><w:r><w:t>插入</w:t></w:r></w:ins></w:p>',
    {},
    { revisions: 'accept' }
  )
  assert.equal(textOf(docOf(result)), 'a插入')
})

test('body-reader: w:moveFrom elements are ignored', async () => {
  const result = await importBody(
    '<w:p><w:r><w:t>a</w:t></w:r><w:moveFrom w:id="1" w:author="老师"><w:r><w:t>移走</w:t></w:r></w:moveFrom>' +
      '<w:moveTo w:id="2" w:author="老师"><w:r><w:t>移到</w:t></w:r></w:moveTo></w:p>',
    {},
    { revisions: 'accept' }
  )
  assert.equal(textOf(docOf(result)), 'a移到')
})

test('body-reader: content of deleted paragraph is prepended to next paragraph', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:rPr><w:del/></w:rPr></w:pPr><w:r><w:t>One</w:t></w:r></w:p><w:p><w:r><w:t>Two</w:t></w:r></w:p>',
    {},
    { revisions: 'accept' }
  )
  // A deleted paragraph mark joins the paragraph with the next one in Word;
  // we keep the two paragraphs and say that a paragraph mark changed.
  assert.equal(textOf(docOf(result)), 'OneTwo')
  assert.match(warnings(result), /修订/)
  test.todo('a deleted paragraph mark does not join the paragraphs as Word shows them')
})

// ---------------------------------------------------------------------------
// styles-reader.tests.js (character styles are a separate namespace)
// ---------------------------------------------------------------------------

test('styles-reader: character style can be found by ID', async () => {
  const result = await importBody(
    '<w:p><w:r><w:rPr><w:rStyle w:val="a5"/></w:rPr><w:t>重点</w:t></w:r><w:r><w:t>普通</w:t></w:r></w:p>',
    {
      // A Chinese Word writes 「加粗」 with an opaque id like `a5`; the name is
      // what says it is bold.
      'word/styles.xml': stylesXml(
        '<w:style w:type="character" w:styleId="a5"><w:name w:val="加粗"/></w:style>'
      )
    }
  )
  assert.deepEqual(markedText(docOf(result)), [
    { text: '重点', marks: ['strong'] },
    { text: '普通', marks: [] }
  ])
})

test('styles-reader: the heading-number run is recognised through the character style name', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' +
      '<w:r><w:rPr><w:rStyle w:val="NumberChar"/></w:rPr><w:t>1 </w:t></w:r>' +
      '<w:r><w:t>研究背景</w:t></w:r></w:p>',
    {
      'word/styles.xml': stylesXml(
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>' +
          '<w:style w:type="character" w:styleId="NumberChar"><w:name w:val="Aside Heading Number"/></w:style>'
      )
    }
  )
  const [heading] = collect(docOf(result), (node) => node.type === 'heading')
  // A renamed copy of our own number style still marks the number run, so the
  // number stays out of the heading's words and the heading stays numbered.
  assert.equal(textOf(heading), '研究背景')
  assert.equal(heading.attrs.numbered, true)
})

test('styles-reader: a paragraph style and a character style may share an ID', async () => {
  const result = await importBody(
    '<w:p><w:pPr><w:pStyle w:val="Same"/></w:pPr><w:r><w:t>标题文字</w:t></w:r>' +
      '<w:r><w:rPr><w:rStyle w:val="Same"/></w:rPr><w:t>加粗文字</w:t></w:r></w:p>',
    {
      'word/styles.xml': stylesXml(
        '<w:style w:type="paragraph" w:styleId="Same"><w:name w:val="Heading 2"/></w:style>' +
          '<w:style w:type="character" w:styleId="Same"><w:name w:val="加粗"/></w:style>'
      )
    }
  )
  const [heading] = collect(docOf(result), (node) => node.type === 'heading')
  // `w:pStyle` reads the paragraph table (a level-2 heading), `w:rStyle` the
  // character table (bold); neither sees the other.
  assert.equal(heading.attrs.level, 2)
  assert.deepEqual(markedText(docOf(result)), [
    { text: '标题文字', marks: [] },
    { text: '加粗文字', marks: ['strong'] }
  ])
})
