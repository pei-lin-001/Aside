/**
 * 查找替换与字数: the two halves that are pure.
 *
 * The search is asked what it found on a real manuscript schema — a query that
 * spans a mark, a query that differs in case, a query that only exists inside a
 * formula's LaTeX — and the word count is asked what the page says for a mixed
 * Chinese/English paragraph, a number, an empty page and a figure.
 *
 * Replace-all is checked through the history plugin: the point of "one step" is
 * what ⌘Z does, so the test applies the edit and then the undo command and reads
 * the document back. The keys, the scroll and the bar itself are covered by
 * `e2e/writing-text.e2e.mjs`.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { history, undo } from 'prosemirror-history'
import { EditorState } from 'prosemirror-state'

import { manuscriptSchema as schema } from '../src/shared/writing/schema/schema.ts'
import {
  countLabel,
  countRange,
  countText,
  countWords
} from '../src/renderer/src/writing/editor/text/count.ts'
import {
  findMatches,
  indexAtOrAfter,
  replaceMatches,
  stepIndex
} from '../src/renderer/src/writing/editor/text/find.ts'

const text = (value) => schema.text(value)
const node = (type, attrs = null, content = undefined) => schema.nodes[type].create(attrs, content)
const para = (...children) => node('paragraph', null, children)
const docOf = (children) => node('doc', { lang: 'zh', headingNumbering: true }, children)

/** A paragraph with a mark in the middle and a formula after it. */
function mixedDoc() {
  return docOf([
    para(
      text('这是一段用于查找的句子，中间有加粗的'),
      schema.text('关键词', [schema.marks.strong.create()]),
      text('，还有公式 '),
      node('math_inline', { latex: 'E=mc^2' }),
      text(' 和英文 Find Me 以及数字 2024。')
    ),
    para(text('第二段里也有一个关键词，用来测试下一个。'))
  ])
}

const stateOf = (doc, plugins = []) => EditorState.create({ doc, plugins })

/** What the document says at each range, for asserting the mapping, not the count. */
const wordsAt = (doc, matches) => matches.map((match) => doc.textBetween(match.from, match.to))

test('查找：跨标记命中，位置映射回文档', () => {
  const doc = mixedDoc()
  const across = findMatches(doc, '加粗的关键词')
  assert.equal(across.length, 1, 'a query split by a mark was not found')
  assert.deepEqual(wordsAt(doc, across), ['加粗的关键词'], 'the range does not cover the words')

  const two = findMatches(doc, '关键词')
  assert.equal(two.length, 2, 'the same word in two paragraphs')
  assert.deepEqual(wordsAt(doc, two), ['关键词', '关键词'])
  assert.ok(two[0].from < two[1].from, 'matches are not in document order')
})

test('查找：不区分大小写；不进入公式内部，也不跨段', () => {
  const doc = mixedDoc()
  assert.deepEqual(wordsAt(doc, findMatches(doc, 'find me')), ['Find Me'])
  assert.deepEqual(wordsAt(doc, findMatches(doc, 'FIND ME')), ['Find Me'])

  assert.equal(findMatches(doc, 'E=mc^2').length, 0, 'the formula’s LaTeX was searched as text')
  assert.equal(findMatches(doc, '关键词第二段').length, 0, 'a match ran across two paragraphs')
  assert.equal(findMatches(doc, '').length, 0, 'an empty query found something')
  assert.equal(findMatches(doc, '.').length, 0, 'a literal dot was treated as a pattern')
})

test('查找：跳过图片，图题和脚注的正文照样找得到', () => {
  const doc = docOf([
    node('figure', { id: 'f1' }, [
      node('image', { src: 'assets/a.png', alt: '一张图', width: 10, height: 10 }),
      node('figure_caption', null, [text('图 1　示意')])
    ]),
    para(
      text('正文里提到'),
      node('footnote', { id: 'n1' }, [para(text('脚注的内容'))]),
      text('一句。')
    )
  ])
  assert.equal(findMatches(doc, '一张图').length, 0, 'the picture’s alt text was searched')
  assert.deepEqual(wordsAt(doc, findMatches(doc, '示意')), ['示意'], 'the caption is text and has to be found')
  assert.deepEqual(wordsAt(doc, findMatches(doc, '脚注的内容')), ['脚注的内容'])
})

test('全部替换：一个事务，一次 ⌘Z 全部还原', () => {
  const doc = mixedDoc()
  const state = stateOf(doc, [history()])
  const matches = findMatches(doc, '关键词')
  const transaction = replaceMatches(state, matches, '术语', null)
  assert.ok(transaction, 'nothing was replaced')
  const replaced = state.apply(transaction)
  assert.equal(findMatches(replaced.doc, '关键词').length, 0)
  assert.equal(findMatches(replaced.doc, '术语').length, 2)

  let undone = null
  undo(replaced, (step) => (undone = step))
  assert.ok(undone, 'undo did nothing')
  assert.deepEqual(replaced.apply(undone).doc.toJSON(), doc.toJSON(), '⌘Z did not restore the page')
})

test('全部替换：替换词保留被替换处的标记', () => {
  const doc = docOf([
    para(text('前面 '), schema.text('关键词', [schema.marks.strong.create()]), text(' 后面'))
  ])
  const state = stateOf(doc)
  const transaction = replaceMatches(state, findMatches(doc, '关键词'), '术语', null)
  const next = state.apply(transaction)
  let marks = null
  next.doc.descendants((current) => {
    if (current.isText && current.text === '术语') marks = current.marks.map((mark) => mark.type.name)
    return true
  })
  assert.deepEqual(marks, ['strong'], 'the replacement lost its bold')
})

test('建议模式下替换写建议标记，旧句子留着', () => {
  const doc = mixedDoc()
  const state = stateOf(doc)
  const transaction = replaceMatches(state, [findMatches(doc, '关键词')[0]], '术语', {
    author: '模型',
    time: '2026-12-04T00:00:00.000Z'
  })
  const next = state.apply(transaction)
  let inserted = null
  let deleted = null
  next.doc.descendants((current) => {
    if (!current.isText) return true
    if (current.marks.some((mark) => mark.type.name === 'suggestion_insert')) inserted = current.text
    if (current.marks.some((mark) => mark.type.name === 'suggestion_delete')) deleted = current.text
    return true
  })
  assert.equal(inserted, '术语', 'the new words are not an insertion mark')
  assert.equal(deleted, '关键词', 'the old words were removed instead of struck')
  assert.equal(
    findMatches(next.doc, '关键词').length,
    2,
    'the struck words and the other paragraph both still read 关键词'
  )
})

test('下一个 / 上一个：从锚点开始，走到两端回绕', () => {
  const doc = mixedDoc()
  const matches = findMatches(doc, '关键词')
  assert.equal(indexAtOrAfter(matches, 0), 0)
  assert.equal(indexAtOrAfter(matches, matches[0].to), 1)
  assert.equal(indexAtOrAfter(matches, 10 ** 6), 0, 'past the last hit does not wrap')
  assert.equal(stepIndex(1, 1, 2), 0)
  assert.equal(stepIndex(0, -1, 2), 1)
  assert.equal(stepIndex(-1, 1, 2), 0)
  assert.equal(stepIndex(-1, -1, 2), 1)
  assert.equal(stepIndex(0, 1, 0), -1)
})

test('字数：中英混排、数字串、标点', () => {
  assert.equal(countText('中文 english 123'), 2 + 1 + 1)
  assert.equal(countText('GPT-4 与 mc2'), 2 + 1)
  assert.equal(countText('3,402'), 1, 'a thousands-separated number is one word')
  assert.equal(countText('3.14'), 1)
  assert.equal(countText('，。！？ '), 4, 'full-width punctuation is one word each, as in Word')
  assert.equal(countText(',.?! '), 0, 'half-width punctuation is not a word')
  assert.equal(countText(''), 0)
})

test('字数：空文档、图片不计、图题照算、公式算一词', () => {
  const empty = docOf([para()])
  assert.equal(countWords(empty), 0)

  const withFigure = docOf([
    node('figure', { id: 'f1' }, [
      node('image', { src: 'assets/a.png', alt: '一张图', width: 10, height: 10 }),
      node('figure_caption', null, [text('图 1　示意')])
    ])
  ])
  assert.equal(countWords(withFigure), 4, 'the picture itself was counted, or its caption was not')

  const withMath = docOf([para(text('质能方程'), node('math_inline', { latex: 'E=mc^2' }), text('很重要'))])
  assert.equal(countWords(withMath), 4 + 1 + 3)
})

test('字数：选区只数被选中的部分', () => {
  const doc = docOf([para(text('中文english123'))])
  const start = 1
  assert.equal(countRange(doc, start, start + 2), 2, 'two 汉字')
  assert.equal(countRange(doc, start, start + 8), 2 + 1, 'two 汉字 and one Latin word')
  assert.equal(countRange(doc, start + 2, start + 9), 1)
  assert.equal(countRange(doc, start, start), 0)
})

test('字数：状态条的文字——没有可数选区的读总数', () => {
  assert.equal(countLabel(3402), '3,402 字', 'a caret lost the total')
  assert.equal(countLabel(3402, null), '3,402 字')
  assert.equal(countLabel(3402, 128), '128 / 3,402 字')
  // A picture is selected: nothing countable inside, so no fraction to read.
  assert.equal(countLabel(3402, 0), '3,402 字', 'a selection of an image still read 0 / 3,402')
})

test('字数：全篇与纯函数一致（标题、正文、脚注一起数）', () => {
  const doc = docOf([
    node('title', null, [text('文稿标题')]),
    para(text('正文一句话，含 english 和 2024。')),
    para(node('footnote', { id: 'n1' }, [para(text('脚注'))]))
  ])
  const jsonText = '文稿标题正文一句话，含 english 和 2024。脚注'
  assert.equal(countWords(doc), countText(jsonText))
  assert.equal(
    countWords(doc),
    countRange(doc, 0, doc.content.size),
    'total and range disagree'
  )
})
