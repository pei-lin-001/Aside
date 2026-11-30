import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyMark,
  findMarks,
  markAt,
  markClass,
  openTag
} from '../src/renderer/src/noteMarks.ts'
import { noteHeading, notePreview } from '../src/shared/notes.ts'

const caret = (text, from, to = from) => ({ from: text.indexOf(from), to: 0 })
const range = (text, start, end) => ({ from: text.indexOf(start), to: text.indexOf(end) + end.length })

test('笔记标记：两种格式都是可移植的 HTML，颜色是名字不是值', () => {
  assert.equal(openTag('highlight', 'yellow'), '<mark data-c="yellow">')
  assert.equal(openTag('ink', 'red'), '<span data-c="red">')
  assert.equal(markClass('highlight', 'green'), 'cm-note-hl-green')
  assert.equal(markClass('ink', 'gray'), 'cm-note-fg-gray')

  const text = '前 <mark data-c="yellow">重点</mark> 后 <span data-c="red">提醒</span>'
  const marks = findMarks(text)
  assert.deepEqual(
    marks.map((mark) => [mark.kind, mark.color, text.slice(mark.from, mark.to)]),
    [
      ['highlight', 'yellow', '重点'],
      ['ink', 'red', '提醒']
    ]
  )
  assert.equal(text.slice(marks[0].open.from, marks[0].open.to), '<mark data-c="yellow">')
  assert.equal(text.slice(marks[0].close.from, marks[0].close.to), '</mark>')
})

test('笔记标记：==文字== 是黄色马克笔，代码里的 == 不是', () => {
  const text = '用 ==黄色== 标出来，代码 `a == b` 不算\n'
  const marks = findMarks(text, [{ from: text.indexOf('`'), to: text.indexOf('`', text.indexOf('`') + 1) + 1 }])
  assert.deepEqual(
    marks.map((mark) => [mark.short, mark.kind, mark.color, text.slice(mark.from, mark.to)]),
    [[true, 'highlight', 'yellow', '黄色']]
  )
  // A list row reads the words, not the tags around them.
  assert.equal(noteHeading({ title: '', text: '==重点== 和 <mark data-c="blue">蓝</mark>' }), '重点 和 蓝')
})

test('笔记标记：未知颜色和未闭合的标签不算标记', () => {
  const text = '<mark data-c="chartreuse">x</mark> <span data-c="red">开着 <mark data-c="yellow">黄</mark>'
  assert.deepEqual(
    findMarks(text).map((mark) => [mark.color, text.slice(mark.from, mark.to)]),
    [['yellow', '黄']]
  )
  // A plain mark with no data-c is not the reader's mark.
  assert.deepEqual(findMarks('<mark>旧文</mark>'), [])
})

test('笔记标记：选中文字加上马克笔，再按一次去掉', () => {
  const text = '一段要标的话\n'
  const applied = applyMark(text, { from: 2, to: 6 }, 'highlight', 'yellow')
  assert.equal(applied.text, '一段<mark data-c="yellow">要标的话</mark>\n')
  assert.equal(applied.text.slice(applied.from, applied.to), '要标的话')

  const lifted = applyMark(applied.text, { from: applied.from, to: applied.to }, 'highlight', 'yellow')
  assert.equal(lifted.text, text)
  assert.equal(lifted.text.slice(lifted.from, lifted.to), '要标的话')
})

test('笔记标记：选择与已有标记只重叠一部分时，整段换色而不是套两层', () => {
  const first = applyMark('甲乙丙丁', { from: 1, to: 3 }, 'highlight', 'yellow')
  assert.equal(first.text, '甲<mark data-c="yellow">乙丙</mark>丁')
  // The reader points at 乙 inside the existing mark: the mark takes the new
  // colour as a whole, because an inline tag cannot wrap half of itself.
  const recoloured = applyMark(first.text, { from: first.from, to: first.from + 1 }, 'highlight', 'blue')
  assert.equal(recoloured.text, '甲<mark data-c="blue">乙丙</mark>丁')
  assert.equal((recoloured.text.match(/<mark/g) ?? []).length, 1)
})

test('笔记标记：换颜色只换标签，里面的字不动', () => {
  const first = applyMark('甲乙丙', { from: 1, to: 2 }, 'ink', 'red')
  assert.equal(first.text, '甲<span data-c="red">乙</span>丙')
  const again = applyMark(first.text, { from: first.from, to: first.to }, 'ink', 'blue')
  assert.equal(again.text, '甲<span data-c="blue">乙</span>丙')
  assert.equal(again.text.slice(again.from, again.to), '乙')

  // A highlighter and an ink are different marks: one replaces the other.
  const ink = applyMark(first.text, { from: first.from, to: first.to }, 'highlight', 'pink')
  assert.equal(ink.text, '甲<mark data-c="pink">乙</mark>丙')
})

test('笔记标记：跨段落的选择按段包，空行不被包进去', () => {
  const text = '第一段\n\n第二段\n'
  const applied = applyMark(text, { from: 0, to: text.length - 1 }, 'highlight', 'green')
  assert.equal(
    applied.text,
    '<mark data-c="green">第一段</mark>\n\n<mark data-c="green">第二段</mark>\n'
  )
  // Re-applying the same colour over the whole thing lifts both.
  const lifted = applyMark(applied.text, { from: 0, to: applied.text.length - 1 }, 'highlight', 'green')
  assert.equal(lifted.text, text)
})

test('笔记标记：行尾的空格留在标签外面，文字不移位', () => {
  const applied = applyMark('  首行  \n', { from: 0, to: 6 }, 'highlight', 'blue')
  assert.equal(applied.text, '  <mark data-c="blue">首行</mark>  \n')
})

test('笔记标记：光标下的颜色，供格式浮层显示按下态', () => {
  const text = '甲<mark data-c="pink">乙丙</mark>丁'
  const inside = { from: text.indexOf('乙'), to: text.indexOf('乙') }
  assert.deepEqual(markAt(text, inside), {
    from: inside.from,
    to: inside.from + 2,
    kind: 'highlight',
    color: 'pink',
    short: false,
    open: { from: text.indexOf('<mark'), to: text.indexOf('>') + 1 },
    close: { from: text.indexOf('</mark>'), to: text.indexOf('</mark>') + 7 }
  })
  assert.equal(markAt(text, { from: 0, to: 0 }), null)
})

test('笔记标记：嵌套的正确配对，外层颜色不被内层改掉', () => {
  const text = '<mark data-c="blue">外<span data-c="red">红</span>外</mark>'
  const marks = findMarks(text)
  assert.deepEqual(
    marks.map((mark) => [mark.color, text.slice(mark.from, mark.to)]),
    [
      ['blue', '外<span data-c="red">红</span>外'],
      ['red', '红']
    ]
  )
})
