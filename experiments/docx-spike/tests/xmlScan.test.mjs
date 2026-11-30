import assert from 'node:assert/strict'
import test from 'node:test'

import { decodeEntities, scanXml, textOf, walk, findAll, first } from '../lib/xmlScan.ts'

const SAMPLE = `<?xml version="1.0"?>
<w:document xmlns:w="w"><w:body>
  <!-- a comment with <tags> -->
  <w:p w:rsidR="00A"><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">一、引言</w:t></w:r></w:p>
  <w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>加粗 28 半磅</w:t></w:r></w:p>
  <w:p/>
  <w:p><w:r><w:t>a&amp;b &#x4E2D; &lt;c&gt;</w:t></w:r></w:p>
</w:body></w:document>`

test('scanXml records exact source spans', () => {
  const { roots } = scanXml(SAMPLE)
  assert.equal(roots.length, 1)
  assert.equal(roots[0].tag, 'w:document')
  const paragraphs = findAll(roots[0], 'w:p')
  assert.equal(paragraphs.length, 4)
  // Every span must slice back to the same tag.
  for (const p of paragraphs) {
    const source = SAMPLE.slice(p.start, p.end)
    assert.ok(source.startsWith('<w:p'))
    assert.ok(source.endsWith('</w:p>') || source.endsWith('/>'))
  }
  // Comments are skipped without confusing the element nesting.
  assert.equal(first(roots[0], 'w:body').children.length, 4)
})

test('scanXml handles self-closing elements at any depth', () => {
  const { roots } = scanXml('<a><b/><c><d x="1"/></c></a>')
  const b = first(roots[0], 'b')
  assert.equal(b.selfClosing, true)
  assert.equal(b.end, b.start + 4)
  assert.equal(b.closeStart, b.end)
  const d = first(roots[0], 'd')
  assert.equal(d.attrs.x, '1')
})

test('scanXml parses attributes with quotes and entities', () => {
  const { roots } = scanXml('<a x="1 &amp; 2" y=\'single\' z="" w:val="中文"/>')
  assert.equal(roots[0].attrs.x, '1 & 2')
  assert.equal(roots[0].attrs.y, 'single')
  assert.equal(roots[0].attrs.z, '')
  assert.equal(roots[0].attrs['w:val'], '中文')
})

test('scanXml rejects broken nesting instead of guessing', () => {
  assert.throws(() => scanXml('<a><b></a></b>'), /does not match/)
  assert.throws(() => scanXml('<a><b>'), /unclosed element/)
  assert.throws(() => scanXml('</a>'), /without open tag/)
})

test('scanXml walks text in document order', () => {
  const { roots } = scanXml('<a><b>1</b><c>2</c></a>')
  const texts = [...walk(roots[0])].flatMap((el) => (el.name === 'b' || el.name === 'c' ? [el.name] : []))
  assert.deepEqual(texts, ['b', 'c'])
})

test('textOf decodes entities from the original source', () => {
  const xml = '<a><t>a&amp;b &#x4E2D; &lt;c&gt;</t></a>'
  const { roots } = scanXml(xml)
  const t = first(roots[0], 't')
  assert.equal(textOf(xml, t), 'a&b 中 <c>')
})

test('decodeEntities maps every character back to its source offset', () => {
  const source = '<t>a&amp;b</t>'
  const start = source.indexOf('>') + 1
  const end = source.indexOf('</t>')
  const decoded = decodeEntities(source, start, end)
  assert.equal(decoded.text, 'a&b')
  assert.equal(decoded.starts.length, decoded.text.length + 1)
  // 'a' at source 3, '&' entity starts at 4, 'b' at 9.
  assert.deepEqual(decoded.starts, [3, 4, 9, 10])
})
