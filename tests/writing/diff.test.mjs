import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { diffManuscripts, diffText } from '../../src/shared/writing/diff/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'writing')

function para(text) {
  return { type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }
}

function docOf(...texts) {
  return parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: texts.map((text) => para(text))
      }
    },
    []
  )
}

function apply(ops, side) {
  return ops
    .filter((op) => op.op === 'eq' || op.op === side)
    .map((op) => op.text)
    .join('')
}

// ---------------------------------------------------------------------------
// Top-level blocks
// ---------------------------------------------------------------------------

test('identical manuscripts are all same, with both indices', () => {
  const a = docOf('第一段', '第二段')
  assert.deepEqual(diffManuscripts(a, docOf('第一段', '第二段')), [
    { kind: 'same', before: 0, after: 0 },
    { kind: 'same', before: 1, after: 1 }
  ])
})

test('an inserted paragraph is one added block at its index', () => {
  const changes = diffManuscripts(docOf('甲', '乙'), docOf('甲', '乙', '丙'))
  assert.deepEqual(changes, [
    { kind: 'same', before: 0, after: 0 },
    { kind: 'same', before: 1, after: 1 },
    { kind: 'added', after: 2 }
  ])
})

test('a deleted paragraph is one removed block; later indices shift', () => {
  const changes = diffManuscripts(docOf('甲', '乙', '丙'), docOf('甲', '丙'))
  assert.deepEqual(changes, [
    { kind: 'same', before: 0, after: 0 },
    { kind: 'removed', before: 1 },
    { kind: 'same', before: 2, after: 1 }
  ])
})

test('a paragraph with a rewritten sentence is changed, with both texts', () => {
  const before = '本课题的研究背景与意义如下：第一，文档结构必须与外观分离；第二，导出必须可重复。'
  const after = '本课题的研究背景与意义如下：第一，文档结构必须与外观分离；第二，导出必须可验证。'
  const changes = diffManuscripts(docOf(before), docOf(after))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'changed')
  assert.equal(changes[0].before, 0)
  assert.equal(changes[0].after, 0)
  assert.deepEqual(changes[0].text, { before, after })
})

test('an unrelated paragraph is removed + added, not changed', () => {
  const changes = diffManuscripts(docOf('甲甲甲甲甲甲'), docOf('乙乙乙乙乙乙'))
  assert.equal(changes.some((change) => change.kind === 'changed'), false)
  assert.deepEqual(
    changes.map((change) => [change.kind, change.before, change.after]),
    [
      ['removed', 0, undefined],
      ['added', undefined, 0]
    ]
  )
})

test('a moved paragraph is one removal and one addition, not a change', () => {
  const changes = diffManuscripts(docOf('甲段', '乙段', '丙段'), docOf('丙段', '甲段', '乙段'))
  assert.equal(changes.filter((change) => change.kind === 'same').length, 2)
  assert.equal(changes.filter((change) => change.kind === 'removed').length, 1)
  assert.equal(changes.filter((change) => change.kind === 'added').length, 1)
  assert.equal(changes.some((change) => change.kind === 'changed'), false)
})

test('Chinese and Western text in one block diff as one block', () => {
  const before = '本系统基于 ProseMirror 构建，编辑器内核稳定。'
  const after = '本系统基于 ProseMirror 构建，编辑器内核可靠。'
  const changes = diffManuscripts(docOf(before), docOf(after))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'changed')
  assert.deepEqual(changes[0].text, { before, after })
})

test('a heading changing to a different sentence is a block change too', () => {
  const doc = (title) =>
    parseManuscript(
      {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'heading', attrs: { level: 1, id: 'h' }, content: [{ type: 'text', text: title }] }
          ]
        }
      },
      []
    )
  const changes = diffManuscripts(doc('第一章 研究背景与意义'), doc('第一章 研究背景、意义与目标'))
  assert.equal(changes.length, 1)
  assert.equal(changes[0].kind, 'changed')
})

test('the 46 000-character fixture with 20 edits diffs in under 200 ms', () => {
  const file = JSON.parse(readFileSync(join(FIXTURES, 'long.json'), 'utf8'))
  const before = parseManuscript(file, [])
  const edited = structuredClone(file)
  let touched = 0
  for (const block of edited.doc.content) {
    if (touched >= 20) break
    if (block.type !== 'paragraph') continue
    const text = block.content?.find((node) => node.type === 'text')
    if (!text) continue
    text.text = `${text.text}（修订）`
    touched += 1
  }
  assert.equal(touched, 20)
  const after = parseManuscript(edited, [])

  const start = performance.now()
  const changes = diffManuscripts(before, after)
  const elapsed = performance.now() - start

  assert.equal(changes.filter((change) => change.kind === 'changed').length, 20)
  assert.ok(elapsed < 200, `diffManuscripts took ${elapsed.toFixed(1)} ms`)
})

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

test('Western text diffs by word, not by letter', () => {
  assert.deepEqual(diffText('the quick brown fox', 'the slow brown fox'), [
    { op: 'eq', text: 'the ' },
    { op: 'del', text: 'quick' },
    { op: 'ins', text: 'slow' },
    { op: 'eq', text: ' brown fox' }
  ])
  assert.deepEqual(diffText('hello world', 'hello brave new world'), [
    { op: 'eq', text: 'hello ' },
    { op: 'ins', text: 'brave new ' },
    { op: 'eq', text: 'world' }
  ])
})

test('Chinese diffs by character and punctuation is its own segment', () => {
  assert.deepEqual(diffText('你好，世界', '你好。世界'), [
    { op: 'eq', text: '你好' },
    { op: 'del', text: '，' },
    { op: 'ins', text: '。' },
    { op: 'eq', text: '世界' }
  ])
  assert.deepEqual(diffText('甲乙', '甲丙'), [
    { op: 'eq', text: '甲' },
    { op: 'del', text: '乙' },
    { op: 'ins', text: '丙' }
  ])
})

test('mixed Chinese and Western text keeps the word boundary', () => {
  assert.deepEqual(diffText('ProseMirror 文档', 'ProseMirror 文稿'), [
    { op: 'eq', text: 'ProseMirror 文' },
    { op: 'del', text: '档' },
    { op: 'ins', text: '稿' }
  ])
})

test('identical text is one eq segment; empty text has no segments', () => {
  assert.deepEqual(diffText('完全一样的一段', '完全一样的一段'), [{ op: 'eq', text: '完全一样的一段' }])
  assert.deepEqual(diffText('', ''), [])
  assert.deepEqual(diffText('', '新'), [{ op: 'ins', text: '新' }])
  assert.deepEqual(diffText('旧', ''), [{ op: 'del', text: '旧' }])
})

test('every text diff rebuilds both sides exactly, including marks-free mixed prose', () => {
  const cases = [
    ['第一段 hello world', '第一段 hello brave world'],
    ['引号「甲」和括号（乙）', '引号「甲」与括号（丙）'],
    ['0123456789', '0123456799'],
    ['a b  c\nd', 'a b c\nd\n'],
    ['汉字English混排', '汉字English 混排'],
    ['', '只有新文本'],
    ['只有旧文本', '']
  ]
  for (const [before, after] of cases) {
    const ops = diffText(before, after)
    assert.equal(apply(ops, 'del'), before, `before: ${before}`)
    assert.equal(apply(ops, 'ins'), after, `after: ${after}`)
    for (const op of ops) assert.ok(op.text.length > 0, 'a segment is never empty')
  }
})

test('a completely rewritten long text still rebuilds both sides through the fallback path', () => {
  const before = '甲'.repeat(1200)
  const after = '乙'.repeat(1200)
  const ops = diffText(before, after)
  assert.equal(apply(ops, 'del'), before)
  assert.equal(apply(ops, 'ins'), after)
})

test('the text diff of a long paragraph with one edit stays fast and exact', () => {
  const before = '中文句子反复出现，用于测试性能。'.repeat(1000)
  const after = before.replace('反复', '不断')
  const start = performance.now()
  const ops = diffText(before, after)
  const elapsed = performance.now() - start
  assert.equal(apply(ops, 'del'), before)
  assert.equal(apply(ops, 'ins'), after)
  assert.ok(elapsed < 200, `diffText took ${elapsed.toFixed(1)} ms`)
})
