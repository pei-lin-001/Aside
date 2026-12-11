import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { createAnchor, resolveAnchor, ATOM } from '../../src/shared/writing/anchor/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'
import { manuscriptSchema as schema } from '../../src/shared/writing/schema/schema.ts'
import { minDuration } from '../helpers/timing.mjs'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')

function load(name, refs = 'references-zh') {
  const file = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'))
  const references = JSON.parse(readFileSync(join(FIXTURES, `${refs}.json`), 'utf8'))
  return { file, references, ...parseManuscript(file, references) }
}

/** A document from plain paragraph strings, for the small cases. */
function docOf(...texts) {
  return parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: texts.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
      }
    },
    []
  ).doc
}

function withSections(sections) {
  const content = []
  for (const [heading, ...paragraphs] of sections) {
    content.push({
      type: 'heading',
      attrs: { level: 1, id: `h-${heading}` },
      content: [{ type: 'text', text: heading }]
    })
    for (const paragraph of paragraphs) content.push({ type: 'paragraph', content: [{ type: 'text', text: paragraph }] })
  }
  return parseManuscript(
    { schemaVersion: 1, doc: { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content } },
    []
  ).doc
}

/** Position of `needle` in the document, as a selection range. */
function rangeOf(doc, needle, occurrence = 0) {
  let found = null
  let seen = 0
  doc.descendants((node, pos) => {
    if (found || !node.isText) return !found
    let at = node.text.indexOf(needle)
    while (at >= 0) {
      if (seen === occurrence) {
        found = { from: pos + at, to: pos + at + needle.length }
        return false
      }
      seen += 1
      at = node.text.indexOf(needle, at + 1)
    }
    return true
  })
  assert.ok(found, `nothing matched "${needle}" at occurrence ${occurrence}`)
  return found
}

/**
 * Index of the top-level paragraph whose text contains `needle`.
 *
 * By content, not by a constant: the fixture is edited by other work too, and a
 * hard-coded index silently points at the wrong block afterwards.
 */
function blockIndexOf(docOrFile, needle) {
  const content = (docOrFile.doc ?? docOrFile).content
  const index = content.findIndex(
    (node) => node.type === 'paragraph' && JSON.stringify(node).includes(needle)
  )
  assert.ok(index >= 0, `no paragraph holds "${needle}"`)
  return index
}

/** The edit that a future ProseMirror transaction would make: rebuild, reparse. */
function edited(file, mutate) {
  const clone = structuredClone(file)
  mutate(clone.doc)
  return parseManuscript(clone, []).doc
}

/** The text a block at `index` holds, for assertions on a rebuilt document. */
function blockText(doc, index) {
  let text = ''
  doc.forEach((node, _offset, i) => {
    if (i === index) text = node.textContent
  })
  return text
}

// ---------------------------------------------------------------------------
// Creating and resolving
// ---------------------------------------------------------------------------

test('a fresh anchor resolves to exactly the range it was made from', () => {
  const { file, doc } = load('zh-proposal')
  const { from, to } = rangeOf(doc, '传统的所见即所得编辑器')
  const anchor = createAnchor(doc, from, to)
  assert.equal(anchor.version, 1)
  assert.equal(anchor.exact, '传统的所见即所得编辑器')
  assert.equal(anchor.prefix.length, 32)
  assert.equal(anchor.suffix.length, 32)
  assert.deepEqual(anchor.headingPath, ['研究背景与意义'])
  assert.equal(anchor.blockIndex, blockIndexOf(file, '传统的所见即所得编辑器'))

  const resolved = resolveAnchor(doc, anchor)
  assert.deepEqual(resolved, { from, to, exact: true })
})

test('positions are real PM positions: a cross-block selection covers both blocks', () => {
  const doc = withSections([
    ['第一章', '甲的句子。', '乙的句子。'],
    ['第二章', '丙的句子。']
  ])
  const start = rangeOf(doc, '甲的句子').from
  const end = rangeOf(doc, '乙的句子').to
  const anchor = createAnchor(doc, start, end)
  assert.equal(anchor.exact, '甲的句子。\n乙的句子')
  assert.deepEqual(resolveAnchor(doc, anchor), { from: start, to: end, exact: true })
})

test('a selection containing a formula or a citation keeps its atoms', () => {
  const { doc } = load('stress')
  const start = rangeOf(doc, '行内公式').from
  // The inline formula sits right after the text `行内公式 `.
  const formula = start + '行内公式 '.length
  const anchor = createAnchor(doc, start, formula + 1)
  assert.ok(anchor.exact.includes(ATOM), `expected a placeholder, got ${JSON.stringify(anchor.exact)}`)
  assert.deepEqual(resolveAnchor(doc, anchor), { from: start, to: formula + 1, exact: true })

  const citation = rangeOf(doc, '单条引用')
  const citeAnchor = createAnchor(doc, citation.from, citation.to + 1)
  assert.ok(citeAnchor.exact.includes(ATOM))
  assert.deepEqual(resolveAnchor(doc, citeAnchor), { from: citation.from, to: citation.to + 1, exact: true })
})

test('every random selection in a fixture round-trips through create and resolve', () => {
  const { doc } = load('stress')
  const positions = []
  doc.descendants((node, pos) => {
    if (node.isText) for (let i = 0; i < node.text.length; i += 1) positions.push(pos + i)
    return true
  })
  for (let n = 0; n < 40; n += 1) {
    const index = Math.floor((n * 7919) % (positions.length - 6))
    const from = positions[index]
    const to = positions[Math.min(positions.length - 1, index + 1 + (n % 4))] + 1
    const anchor = createAnchor(doc, from, to)
    if (!anchor.exact.trim()) continue
    assert.deepEqual(resolveAnchor(doc, anchor), { from, to, exact: true }, `${from}-${to}`)
  }
})

// ---------------------------------------------------------------------------
// Editing around and inside the selection
// ---------------------------------------------------------------------------

test('paragraphs inserted above the selection do not move it', () => {
  const { file, doc } = load('zh-proposal')
  const { from, to } = rangeOf(doc, '传统的所见即所得编辑器')
  const anchor = createAnchor(doc, from, to)

  const after = edited(file, (doc) => {
    doc.content.splice(2, 0, { type: 'paragraph', content: [{ type: 'text', text: '插入的一段' }] })
    doc.content.splice(3, 0, { type: 'paragraph', content: [{ type: 'text', text: '又一段' }] })
  })
  const resolved = resolveAnchor(after, anchor)
  assert.ok(resolved)
  assert.equal(resolved.exact, true)
  assert.equal(after.textBetween(resolved.from, resolved.to, '\n', () => ATOM), '传统的所见即所得编辑器')
  assert.notEqual(resolved.from, from, 'the position has to move with the text')
})

test('a paragraph deleted above the selection keeps it findable', () => {
  const { file, doc } = load('zh-proposal')
  const { from, to } = rangeOf(doc, '结构化的操作日志')
  const anchor = createAnchor(doc, from, to)
  const after = edited(file, (doc) => {
    doc.content.splice(2, 1)
  })
  const resolved = resolveAnchor(after, anchor)
  assert.ok(resolved)
  assert.equal(after.textBetween(resolved.from, resolved.to, '\n', () => ATOM), '结构化的操作日志')
})

test('a few characters changed inside the selection resolve approximately', () => {
  const { file, doc } = load('zh-proposal')
  const { from, to } = rangeOf(doc, '传统的所见即所得编辑器把结构')
  const anchor = createAnchor(doc, from, to)

  const after = edited(file, (doc) => {
    const paragraph = doc.content[blockIndexOf(doc, '传统的所见即所得编辑器')]
    const text = paragraph.content.find((node) => node.type === 'text')
    text.text = text.text.replace('所见即所得编辑器把结构', '所见即所得编辑器将结构')
  })
  const resolved = resolveAnchor(after, anchor)
  assert.ok(resolved, 'a two-character edit must still resolve')
  assert.equal(resolved.exact, false)
  const found = after.textBetween(resolved.from, resolved.to, '\n', () => ATOM)
  assert.ok(found.includes('所见即所得编辑器'), found)
})

test('an edited selection is still confined to its own section', () => {
  const doc = withSections([
    ['第一章', '甲段的内容。'],
    ['第二章', '同一个句子的内容。'],
    ['第三章', '同一个句子的内容，但稍有不同。']
  ])
  const { from, to } = rangeOf(doc, '同一个句子的内容。', 0)
  const anchor = createAnchor(doc, from, to)
  assert.deepEqual(anchor.headingPath, ['第二章'])

  // The second chapter's sentence is rewritten; the third chapter keeps an
  // identical sentence. The anchor must stay in chapter two, not jump forward.
  const clone = doc.toJSON()
  clone.content[3].content[0].text = '同一个句子的内容，被改写了。'
  const after = parseManuscript({ schemaVersion: 1, doc: clone }, []).doc
  const resolved = resolveAnchor(after, anchor)
  assert.ok(resolved)
  assert.equal(resolved.exact, false)
  assert.ok(after.textBetween(resolved.from, resolved.to, '\n', () => ATOM).startsWith('同一个句子'))
})

test('the same text twice is told apart by its surrounding words', () => {
  const doc = docOf('甲说：关键结论如下。', '乙写：关键结论如下，还有补充。')
  const first = rangeOf(doc, '关键结论如下', 0)
  const second = rangeOf(doc, '关键结论如下', 1)
  assert.notEqual(first.from, second.from)

  const anchorA = createAnchor(doc, first.from, first.to)
  const anchorB = createAnchor(doc, second.from, second.to)
  assert.deepEqual(resolveAnchor(doc, anchorA), { ...first, exact: true })
  assert.deepEqual(resolveAnchor(doc, anchorB), { ...second, exact: true })
})

test('a tie in context falls to the occurrence nearest the remembered block', () => {
  const doc = docOf('重复的句子', '隔着一段', '重复的句子')
  const second = rangeOf(doc, '重复的句子', 1)
  const anchor = createAnchor(doc, second.from, second.to)
  // Wipe the context so only the block index can decide.
  const blind = { ...anchor, prefix: '', suffix: '' }
  assert.deepEqual(resolveAnchor(doc, blind), { ...second, exact: true })
})

test('a selection whose paragraph was deleted does not resolve at all', () => {
  const { file, doc } = load('zh-proposal')
  const { from, to } = rangeOf(doc, '传统的所见即所得编辑器')
  const anchor = createAnchor(doc, from, to)
  const after = edited(file, (doc) => {
    // The chapter heading, the paragraph, and its 摘要 neighbour above it.
    doc.content.splice(blockIndexOf(doc, '传统的所见即所得编辑器') - 1, 2)
  })
  assert.equal(resolveAnchor(after, anchor), null)
})

test('an empty or version-2 anchor is refused instead of guessed', () => {
  const doc = docOf('一些文字')
  const { from, to } = rangeOf(doc, '一些文字')
  const anchor = createAnchor(doc, from, to)
  assert.equal(resolveAnchor(doc, { ...anchor, exact: '' }), null)
  assert.equal(resolveAnchor(doc, { ...anchor, version: 2 }), null)
})

// ---------------------------------------------------------------------------
// Shape of the anchor
// ---------------------------------------------------------------------------

test('the heading path names the chapter chain without numbers', () => {
  const doc = parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          { type: 'heading', attrs: { level: 1, id: 'a' }, content: [{ type: 'text', text: '研究内容' }] },
          { type: 'heading', attrs: { level: 2, id: 'b' }, content: [{ type: 'text', text: '数据集' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '选中的一句话在这里。' }] },
          { type: 'heading', attrs: { level: 2, id: 'c' }, content: [{ type: 'text', text: '方法' }] }
        ]
      }
    },
    []
  ).doc
  const { from, to } = rangeOf(doc, '选中的一句话')
  assert.deepEqual(createAnchor(doc, from, to).headingPath, ['研究内容', '数据集'])
})

test('the text before the first character has an empty prefix', () => {
  const doc = docOf('开头就是选区的句子')
  const { from, to } = rangeOf(doc, '开头')
  const anchor = createAnchor(doc, from, to)
  assert.equal(anchor.prefix, '')
  assert.equal(anchor.blockIndex, 0)
  assert.deepEqual(resolveAnchor(doc, anchor), { from, to, exact: true })
})

test('a formula-only selection still anchors', () => {
  const doc = parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '前文' }] },
          { type: 'math_display', attrs: { id: 'eq', latex: 'a^2+b^2' } },
          { type: 'paragraph', content: [{ type: 'text', text: '后文' }] }
        ]
      }
    },
    []
  ).doc
  let equation = 0
  doc.forEach((node, offset) => {
    if (node.type.name === 'math_display') equation = offset
  })
  const anchor = createAnchor(doc, equation, equation + 1)
  assert.equal(anchor.exact, ATOM)
  assert.deepEqual(resolveAnchor(doc, anchor), { from: equation, to: equation + 1, exact: true })
})

test('resolving a long document is fast enough to run on a click', async () => {
  const { doc } = load('long')
  const { from, to } = rangeOf(doc, '结构化文档模型的优势', 0)
  const anchor = createAnchor(doc, from, to)
  const { ms } = await minDuration(() => {
    for (let i = 0; i < 20; i += 1) assert.ok(resolveAnchor(doc, anchor))
  })
  assert.ok(ms < 500, `20 resolutions took ${ms.toFixed(1)} ms`)
})

test('the schema the debug helpers build is the real manuscript schema', () => {
  // Guards the helpers above: if `docOf` ever drifts to another schema these
  // tests would pass while proving nothing about the editor's document.
  const doc = docOf('x')
  assert.equal(doc.type, schema.nodes.doc)
})
