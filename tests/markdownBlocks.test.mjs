import assert from 'node:assert/strict'
import test from 'node:test'

import { advanceSplit, emptySplit, splitAnswer } from '../src/renderer/src/markdownBlocks.ts'

/** Every block the call completes, then the tail. */
const split = (source, from = 0) => splitAnswer(source, from)

/** Feed growing prefixes through the same `from` contract the component uses. */
function incremental(source, cuts) {
  let blocks = []
  let tailAt = 0
  let tail = ''
  for (const cut of cuts) {
    const part = splitAnswer(source.slice(0, cut), tailAt)
    blocks = [...blocks, ...part.blocks]
    tailAt = part.tailAt
    tail = source.slice(0, cut).slice(tailAt)
  }
  return { blocks, tail }
}

test('两个段落之间只有空行时才切块', () => {
  // The last block waits in the tail until the stream reaches the next one.
  assert.deepEqual(split('a\n\nb\n\n'), { blocks: ['a\n'], tail: '\nb\n\n', tailAt: 2 })
  assert.deepEqual(split('a\n\nb\n\nc'), { blocks: ['a\n', 'b\n'], tail: '\nc', tailAt: 5 })
  assert.deepEqual(split('a\nb\n\nc'), { blocks: ['a\nb\n'], tail: '\nc', tailAt: 4 })
})

test('空答案与没有空行的长段落都留在尾部', () => {
  assert.deepEqual(split(''), { blocks: [], tail: '', tailAt: 0 })
  const paragraph = '很长的一段没有空行。'.repeat(40)
  assert.deepEqual(split(paragraph), { blocks: [], tail: paragraph, tailAt: 0 })
})

test('没有闭合的 ``` 围栏吞掉后面的空行', () => {
  const src = '说明\n\n```ts\nconst a = 1\n\nconst b = 2\n'
  assert.deepEqual(split(src), { blocks: ['说明\n'], tail: '\n```ts\nconst a = 1\n\nconst b = 2\n', tailAt: 3 })
  assert.deepEqual(split(src + '```\n\n之后'), {
    blocks: ['说明\n', '```ts\nconst a = 1\n\nconst b = 2\n```\n'],
    tail: '\n之后',
    tailAt: src.length + 4
  })
})

test('~~~ 围栏与更短的收尾行', () => {
  const src = 'a\n\n~~~python\nx = 1\n\n~~~~\n\nb'
  const out = split(src)
  assert.deepEqual(out.blocks, ['a\n', '~~~python\nx = 1\n\n~~~~\n'])
  assert.equal(out.tail, '\nb')
  // A shorter closing run does not close a longer fence.
  const open = 'a\n\n````\nx\n```\n\ny'
  assert.deepEqual(split(open).blocks, ['a\n'])
})

test('图围栏与 widget 围栏都按普通围栏处理', () => {
  const figure = 'a\n\n```html\n<svg viewBox="0 0 10 10">\n\n</svg>\n```\n\nb'
  assert.deepEqual(split(figure).blocks, ['a\n', '```html\n<svg viewBox="0 0 10 10">\n\n</svg>\n```\n'])
  const widget = 'a\n\n```widget\n<div>x</div>\n\n<div>y</div>\n```\n\nb'
  assert.deepEqual(split(widget).blocks, ['a\n', '```widget\n<div>x</div>\n\n<div>y</div>\n```\n'])
})

test('$$ 公式跨空行仍在同一块里，收尾必须是独占一行的 $$', () => {
  const src = 'a\n\n$$\nx\n\ny\n$$\n\nb'
  assert.deepEqual(split(src), { blocks: ['a\n', '$$\nx\n\ny\n$$\n'], tail: '\nb', tailAt: 14 })
  // `$$x$$` on one line is inline math, not a fence.
  assert.deepEqual(split('a\n\n$$x$$ 后面还有字\n\nb').blocks, ['a\n', '$$x$$ 后面还有字\n'])
  // A content line ending in $$ does not close the fence.
  const unclosed = 'a\n\n$$\nx\nb$$\n\nc'
  assert.deepEqual(split(unclosed).blocks, ['a\n'])
  // A longer fence needs a longer close.
  assert.deepEqual(split('a\n\n$$$$\nx\n$$\n\ny').blocks, ['a\n'])
})

test('\\[ \\] 公式跨空行不切', () => {
  const src = 'a\n\n\\[\nx\n\ny\n\\]\n\nb'
  assert.deepEqual(split(src).blocks, ['a\n', '\\[\nx\n\ny\n\\]\n'])
  assert.equal(split(src).tail, '\nb')
})

test('松散列表、嵌套列表与续段都跟着列表走', () => {
  const loose = 'a\n\n- one\n\n- two\n\nb'
  assert.deepEqual(split(loose).blocks, ['a\n', '- one\n\n- two\n'])
  const nested = '- a\n  - b\n\n  - c\n\n- d\n\ne'
  assert.deepEqual(split(nested), { blocks: ['- a\n  - b\n\n  - c\n\n- d\n'], tail: '\ne', tailAt: 22 })
  const paragraph = '- a\n\n  more\n\n- b\n\nc'
  assert.deepEqual(split(paragraph).blocks, ['- a\n\n  more\n\n- b\n'])
  // A list that ends is a block; the paragraph after it is not.
  assert.deepEqual(split('- a\n- b\n\nc').blocks, ['- a\n- b\n'])
})

test('引用块、表格与主题分隔线在空行处收尾', () => {
  assert.deepEqual(split('a\n\n> q\n\nb').blocks, ['a\n', '> q\n'])
  assert.deepEqual(split('> a\n>\n> b\n\nc').blocks, ['> a\n>\n> b\n'])
  assert.deepEqual(split('| x | y |\n| - | - |\n| 1 | 2 |\n\nb').blocks, [
    '| x | y |\n| - | - |\n| 1 | 2 |\n'
  ])
  assert.deepEqual(split('a\n\n---\n\nb').blocks, ['a\n', '---\n'])
})

test('HTML 块在标签闭合前不切，跨空行也一样', () => {
  const src = 'a\n\n<div>\n\n</div>\n\nb'
  assert.deepEqual(split(src).blocks, ['a\n', '<div>\n\n</div>\n'])
  const comment = 'a\n\n<!--\n\n-->\n\nb'
  assert.deepEqual(split(comment).blocks, ['a\n', '<!--\n\n-->\n'])
  const closed = 'a\n\n<div>x</div>\n\nb'
  assert.deepEqual(split(closed).blocks, ['a\n', '<div>x</div>\n'])
  // An unclosed block keeps everything after it in the tail.
  assert.deepEqual(split('a\n\n<div>\n\nb').blocks, ['a\n'])
})

test('setext 标题：=== 还没到时那一行不能提前切走', () => {
  // The blank line before `===` never arrives: text and heading are one block.
  assert.deepEqual(split('Title\n').blocks, [])
  assert.deepEqual(split('Title\n\n').blocks, [])
  assert.deepEqual(split('Title\n===\n\nbody').blocks, ['Title\n===\n'])
  // Once `===` has not followed its text (a blank line instead), the block is safe.
  assert.deepEqual(split('Title\n\n=== x\n\nbody').blocks, ['Title\n', '=== x\n'])
})

test('引用式链接定义会在之后到达：已切走的块先显示原文，settle 时修正', () => {
  const src = '[a]\n\n[a]: /x'
  const out = split(src)
  // The first block is committed before the definition exists. That is accepted:
  // the message's settle render parses the whole answer once and fixes it.
  assert.deepEqual(out.blocks, ['[a]\n'])
  assert.equal(out.tail, '\n[a]: /x')
})

test('缩进代码块：空行后面还有缩进就还没完', () => {
  assert.deepEqual(split('    one\n\n    two\n\nx').blocks, ['    one\n\n    two\n'])
  assert.deepEqual(split('    one\n\nx').blocks, ['    one\n'])
})

test('缩进不足 4 空格、带空格的引用都是普通块', () => {
  assert.deepEqual(split('   text\n\n   more\n\nx').blocks, ['   text\n', '   more\n'])
  assert.deepEqual(split('a\n\n\tcode\n\nx').blocks, ['a\n', '\tcode\n'])
})

test('增量切块与一次切块结果一致', () => {
  const src = [
    '第一段，写到这里。',
    '',
    '```ts',
    'const a = 1',
    '',
    'const b = 2',
    '```',
    '',
    '$$\nx\n\ny\n$$',
    '',
    '- 一',
    '',
    '- 二',
    '',
    '最后一段。'
  ].join('\n')
  const cuts = []
  for (let cut = 0; cut <= src.length; cut += 1) if (src[cut - 1] === '\n') cuts.push(cut)
  cuts.push(src.length)
  const step = incremental(src, cuts)
  const once = split(src)
  assert.deepEqual(step.blocks, once.blocks)
  assert.equal(step.tail, once.tail)
})

test('增量切块在每一帧都不重复、不遗漏', () => {
  const src = 'a\n\nb\n\nc\n'
  const first = split(src.slice(0, 2))
  assert.deepEqual(first, { blocks: [], tail: 'a\n', tailAt: 0 })
  // "a\n\nb": the blank line has a next block, so "a" is complete.
  const second = split(src.slice(0, 4), first.tailAt)
  assert.deepEqual(second, { blocks: ['a\n'], tail: '\nb', tailAt: 2 })
  // "a\n\nb\n\n": the next line has not arrived, so "b" stays in the tail.
  const third = split(src.slice(0, 6), second.tailAt)
  assert.deepEqual(third, { blocks: [], tail: '\nb\n\n', tailAt: 2 })
  const fourth = split(src.slice(0, 7), third.tailAt)
  assert.deepEqual(fourth.blocks, ['b\n'])
  assert.equal(fourth.tailAt, 5)
})

test('逐帧推进：只追加时保留已切的块，同内容返回同一对象', () => {
  let state = emptySplit()
  state = advanceSplit(state, 'a\n\nb\n\nc')
  assert.deepEqual(state.blocks, ['a\n', 'b\n'])
  assert.equal(state.tail, '\nc')
  const same = advanceSplit(state, state.source)
  assert.equal(same, state)
  state = advanceSplit(state, 'a\n\nb\n\nc\n\nd')
  assert.deepEqual(state.blocks, ['a\n', 'b\n', 'c\n'])
  assert.equal(state.tail, '\nd')
})

test('重试或内容被替换时从头再切', () => {
  let state = advanceSplit(emptySplit(), 'a\n\nb\n\nc')
  state = advanceSplit(state, '完全不同的答案')
  assert.deepEqual(state.blocks, [])
  assert.equal(state.tail, '完全不同的答案')
  state = advanceSplit(state, '另一个')
  assert.deepEqual(state.blocks, [])
  assert.equal(state.tail, '另一个')
})
