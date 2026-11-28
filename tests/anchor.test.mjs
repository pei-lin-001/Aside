import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONTEXT_CHARS,
  SELECTION_MAX,
  buildTextLocator,
  clampSelection,
  resolveAnchor
} from '../src/renderer/src/anchor.ts'

// The hash is opaque to this module: it compares, never computes.
const HASH = 'h1'

const build = (text, start, end, docHash = HASH) => buildTextLocator({ text, start, end, docHash })

/** The locator for the first occurrence of `passage`. */
function locate(text, passage, docHash = HASH) {
  const start = text.indexOf(passage)
  assert.notEqual(start, -1, `fixture is missing ${passage}`)
  return build(text, start, start + passage.length, docHash)
}

const state = (locator, text, hash) => resolveAnchor(locator, { text, hash })

test('偏移：UTF-16 码元，行号 1 开始', () => {
  const text = ['一、梯度下降', '', '沿着负梯度方向更新参数，学习率决定每一步走多远。'].join('\n')
  const locator = locate(text, '负梯度方向')
  assert.equal(locator.kind, 'text')
  assert.equal(locator.start, 10)
  assert.equal(locator.end, 15)
  assert.equal(locator.text, '负梯度方向')
  // <48 characters on each side, so the whole remainder is the context.
  assert.equal(locator.before, '一、梯度下降\n\n沿着')
  assert.equal(locator.after, '更新参数，学习率决定每一步走多远。')
  assert.equal(locator.lineStart, 3)
  assert.equal(locator.lineEnd, 3)
})

test('行号：跨行选区覆盖首尾两行；落在换行后面的一格仍算前一行', () => {
  const text = '一\n二\n三\n四'
  const crossing = build(text, 2, 5) // 二\n三
  assert.equal(crossing.text, '二\n三')
  assert.equal(crossing.lineStart, 2)
  assert.equal(crossing.lineEnd, 3)

  const through = build(text, 2, 4) // 二\n
  assert.equal(through.lineEnd, 2)

  const rest = build(text, 2, 7) // 二\n三\n四
  assert.equal(rest.lineEnd, 4)
})

test('前后文各最多 48 个字符', () => {
  const text = '甲'.repeat(100) + '目标' + '乙'.repeat(100)
  const locator = build(text, 100, 102)
  assert.equal(locator.before.length, CONTEXT_CHARS)
  assert.equal(locator.after.length, CONTEXT_CHARS)
  assert.equal(locator.before, '甲'.repeat(CONTEXT_CHARS))
  assert.equal(locator.after, '乙'.repeat(CONTEXT_CHARS))
})

test('超过 4000 字的选区只留前 4000，quote 与 locator.text 同源', () => {
  const text = '前'.repeat(10) + '目'.repeat(SELECTION_MAX + 500) + '尾'
  const start = 10
  const end = start + SELECTION_MAX + 500
  const locator = build(text, start, end)
  assert.equal(locator.text.length, SELECTION_MAX)
  // The range ends where the stored text ends, otherwise rule 3 could never
  // match the text it stored.
  assert.equal(locator.end, start + SELECTION_MAX)
  assert.equal(locator.text, clampSelection(text, start, end))
  assert.equal(locator.after, '目'.repeat(CONTEXT_CHARS))
  assert.equal(locator.lineEnd, 1)
  // Offsets outside the text are clamped, not trusted.
  assert.equal(clampSelection(text, -5, text.length + 100), text.slice(0, SELECTION_MAX))
})

test('空选区没有位置：退回问整篇', () => {
  assert.deepEqual(build('正文', 1, 1), { kind: 'whole' })
  assert.deepEqual(build('正文', 99, 120), { kind: 'whole' })
  assert.equal(clampSelection('正文', 1, 1), '')
})

test('未改动：hash 相同就是原偏移，不再看正文', () => {
  const text = '第一段。目标句。第三段。'
  const locator = locate(text, '目标句')
  assert.deepEqual(state(locator, text, locator.docHash), {
    state: 'exact',
    range: { start: 4, end: 7 }
  })
  // Rule 2 precedes the slice check: the hash is what the reader's text was.
  assert.deepEqual(state(locator, '完全不同的正文。', locator.docHash), {
    state: 'exact',
    range: { start: 4, end: 7 }
  })
})

test('改了别处：原偏移仍是原文就 exact', () => {
  const text = '第一段。目标句。第三段。'
  const locator = locate(text, '目标句')
  const result = state(locator, text + '\n追加的一段。', 'h2')
  assert.deepEqual(result, { state: 'exact', range: { start: 4, end: 7 } })
})

test('上方插入行：moved 到平移后的位置', () => {
  const text = '第一行\n第二行：目标在这里。\n第三行\n'
  const locator = locate(text, '目标在这里')
  const inserted = '新的一行\n再加一行\n'
  const later = inserted + text
  const result = state(locator, later, 'h2')
  assert.equal(result.state, 'moved')
  assert.deepEqual(result.range, {
    start: locator.start + inserted.length,
    end: locator.end + inserted.length
  })
  assert.equal(later.slice(result.range.start, result.range.end), '目标在这里')
})

test('同一句出现两次：before/after 排除离得更近的新插入', () => {
  const original = '甲。同一句。乙。\n' + '长'.repeat(60) + '\n甲。同一句。丙。'
  const locator = locate(original, '同一句。')
  // A new, nearer copy appears above; only the stored after-context rejects it.
  const edited = '新增一行。\n' + '甲。同一句。丁。\n' + original
  const result = state(locator, edited, 'h2')
  assert.equal(result.state, 'moved')
  assert.equal(result.range.start, 17)
  assert.equal(edited.slice(result.range.start, result.range.end), '同一句。')
})

test('上下文只差空白：仍是同一处', () => {
  const text = '甲：\n同一句。\n乙：\n同一句。'
  const first = text.indexOf('同一句。')
  const second = text.indexOf('同一句。', first + 1)
  const locator = build(text, second, second + 4)
  const edited = '前言。甲： 同一句。 乙： 同一句。 尾巴。'
  const result = state(locator, edited, 'h2')
  assert.equal(result.state, 'moved')
  assert.equal(result.range.start, edited.lastIndexOf('同一句。'))
})

test('上下文分不开：取离原 start 最近的一处，平局取靠前', () => {
  const locator = {
    kind: 'text',
    start: 0,
    end: 3,
    lineStart: 1,
    lineEnd: 1,
    text: '目标。',
    before: '',
    after: '',
    docHash: 'h1'
  }
  const text = '\n\n目标。\n\n目标。'
  // Occurrences at 2 and 7; the original start 0 is nearer the first.
  assert.deepEqual(state(locator, text, 'h2'), { state: 'moved', range: { start: 2, end: 5 } })

  // Original start 5 is three units from both occurrences: the earlier wins.
  const tied = '\n\n目标。\n\n\n目标。'
  assert.deepEqual(state({ ...locator, start: 5, end: 8 }, tied, 'h2'), {
    state: 'moved',
    range: { start: 2, end: 5 }
  })
})

test('周围被整段改写但原句还在：moved，几处时取最近', () => {
  const original = '开头。目标句。结尾。'
  const locator = locate(original, '目标句')
  // Nothing 48 characters either side survives, but the passage itself does.
  const edited = '开头换成了完全不同的说法，前后都被重写。目标句。这里也换成别的。'
  const result = state(locator, edited, 'h2')
  assert.equal(result.state, 'moved')
  assert.equal(result.range.start, edited.indexOf('目标句'))
  assert.equal(edited.slice(result.range.start, result.range.end), '目标句')

  // Two copies, every neighbourhood rewritten: fall back to all occurrences
  // and stay nearest to the old start instead of reporting lost.
  const bare = {
    kind: 'text',
    start: 18,
    end: 21,
    lineStart: 1,
    lineEnd: 1,
    text: '目标句',
    before: '甲。',
    after: '乙。',
    docHash: 'h1'
  }
  const rewritten = '\n'.repeat(10) + '目标句。中间。目标句。'
  assert.deepEqual(state(bare, rewritten, 'h2'), {
    state: 'moved',
    range: { start: 17, end: 20 }
  })
})

test('原文被删：lost，不抛', () => {
  const locator = locate('原文：目标句。', '目标句')
  let result
  assert.doesNotThrow(() => {
    result = state(locator, '完全换了一篇。', 'h2')
  })
  assert.deepEqual(result, { state: 'lost' })
  assert.equal('range' in result, false)
})

test('认不出的 kind 与坏 locator 一律 lost，不抛', () => {
  const doc = { text: '目标句', hash: 'h1' }
  const unusable = [
    null,
    undefined,
    {},
    { kind: 'page', page: 3 },
    { kind: 'text' },
    { kind: 'text', start: 0, end: 3, text: '目标句' }
  ]
  for (const locator of unusable) {
    assert.doesNotThrow(() => resolveAnchor(locator, doc))
    assert.deepEqual(resolveAnchor(locator, doc), { state: 'lost' })
  }
  // No doc at all is a lost position, not a crash.
  assert.deepEqual(resolveAnchor({ kind: 'whole' }, undefined), { state: 'exact' })
  assert.deepEqual(resolveAnchor(locate('正文', '正文'), undefined), { state: 'lost' })
})

test('问整篇：exact，没有 range', () => {
  const result = state({ kind: 'whole' }, '随便什么正文', 'h')
  assert.deepEqual(result, { state: 'exact' })
  assert.equal('range' in result, false)
})

test('CRLF：调用方先统一成 LF 再取偏移，按原串量的偏移对不上', () => {
  const crlf = '段一\r\n段二\r\n段三'
  const lf = crlf.replace(/\r\n/g, '\n')
  const locator = locate(lf, '段二\n段三')
  assert.equal(locator.start, 3)
  assert.equal(locator.end, 8)
  assert.equal(locator.lineStart, 2)
  assert.equal(locator.lineEnd, 3)
  assert.deepEqual(state(locator, lf, locator.docHash), {
    state: 'exact',
    range: { start: 3, end: 8 }
  })

  // Measured on the raw string: one `\r` larger, and the passage itself holds
  // `\r\n`, which no longer occurs once the caller normalises.
  const raw = locate(crlf, '段二\r\n段三')
  assert.equal(raw.start, locator.start + 1)
  assert.deepEqual(state(raw, lf, 'lf'), { state: 'lost' })
})

test('代理对：emoji 按两个 UTF-16 码元计，平移也按码元', () => {
  const text = 'a😀目标句b'
  const locator = locate(text, '目标句')
  assert.equal(locator.start, 3)
  assert.equal(locator.end, 6)
  assert.equal(locator.before, 'a😀')
  assert.equal(locator.after, 'b')

  const edited = '😀😀' + text
  const result = state(locator, edited, 'h2')
  assert.deepEqual(result, {
    state: 'moved',
    range: { start: locator.start + 4, end: locator.end + 4 }
  })
  assert.equal(edited.slice(result.range.start, result.range.end), '目标句')
})
