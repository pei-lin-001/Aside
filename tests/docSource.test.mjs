// Where a rendered document's pieces sit in the file: line offsets for the code
// view, merged aside ranges for the marks, the resolution of every aside
// against the text as it is now, and a selection's two ends as offsets. Pure
// functions, no DOM.

import assert from 'node:assert/strict'
import test from 'node:test'

import { buildTextLocator } from '../src/renderer/src/anchor.ts'
import {
  asideIds,
  docMarkers,
  linesOf,
  mergeRanges,
  resolveSelection,
  sourceLines,
  splitByRanges
} from '../src/renderer/src/docSource.ts'
import { appendNode, createSession, forkDocThread, forkThread } from '../src/renderer/src/session.ts'

/** A mark as `docMarkers` hands one over. */
const mark = (id, createdAt, start, end) => ({
  thread: { id, parentThreadId: 'main', nodeIds: [], createdAt },
  state: 'exact',
  range: { start, end }
})

const noRange = (id, createdAt) => ({
  thread: { id, parentThreadId: 'main', nodeIds: [], createdAt },
  state: 'lost'
})

test('sourceLines 给出每行的文本与偏移，空文件没有行', () => {
  assert.deepEqual(sourceLines(''), [])
  assert.deepEqual(sourceLines('a'), [{ text: 'a', start: 0, end: 1 }])
  assert.deepEqual(sourceLines('a\nbc\n'), [
    { text: 'a', start: 0, end: 1 },
    { text: 'bc', start: 2, end: 4 },
    // The newline after the last line is the empty line an editor shows.
    { text: '', start: 5, end: 5 }
  ])
  // Every line's slice is the line, and lines tile the text.
  const text = '第一行\n\n  const b = 2\n'
  for (const line of sourceLines(text)) assert.equal(text.slice(line.start, line.end), line.text)
  assert.equal(sourceLines(text).map((line) => line.text).join('\n'), text)
})

test('mergeRanges 合并重叠、最新的旁问胜出，整篇不进区间', () => {
  const merged = mergeRanges([
    mark('t2', 20, 14, 21),
    mark('t1', 10, 6, 18),
    noRange('t3', 30)
  ])
  assert.deepEqual(merged, [{ start: 6, end: 21, threadIds: ['t1', 't2'], newest: 't2' }])
})

test('mergeRanges 不合并只相接的两段，每段仍指向自己的旁问', () => {
  const merged = mergeRanges([mark('t1', 1, 0, 5), mark('t2', 2, 5, 9)])
  assert.deepEqual(merged, [
    { start: 0, end: 5, threadIds: ['t1'], newest: 't1' },
    { start: 5, end: 9, threadIds: ['t2'], newest: 't2' }
  ])
})

test('mergeRanges 含在另一段里时取并集，最新一条仍是 createdAt 最大的', () => {
  const merged = mergeRanges([mark('t2', 5, 2, 4), mark('t1', 1, 0, 10), mark('t3', 9, 3, 6)])
  assert.deepEqual(merged, [{ start: 0, end: 10, threadIds: ['t1', 't2', 't3'], newest: 't3' }])
  assert.deepEqual(mergeRanges([]), [])
})

test('splitByRanges 在区间起止处切开，跨多个区间也按阅读顺序', () => {
  const ranges = mergeRanges([mark('t1', 1, 12, 14), mark('t2', 2, 15, 17)])
  assert.deepEqual(splitByRanges('abcdefgh', 10, ranges), [
    { text: 'ab', start: 10, end: 12 },
    { text: 'cd', start: 12, end: 14, range: ranges[0] },
    { text: 'e', start: 14, end: 15 },
    { text: 'fg', start: 15, end: 17, range: ranges[1] },
    { text: 'h', start: 17, end: 18 }
  ])
  // A range that starts before the node or ends after it is clipped to it.
  assert.deepEqual(splitByRanges('xyz', 10, ranges), [
    { text: 'xy', start: 10, end: 12 },
    { text: 'z', start: 12, end: 13, range: ranges[0] }
  ])
  assert.deepEqual(splitByRanges('abc', 100, ranges), [{ text: 'abc', start: 100, end: 103 }])
  assert.deepEqual(splitByRanges('', 5, ranges), [])
})

// A rendered paragraph: two text runs that map one-to-one, then a construct
// whose range spans syntax the reader never sees (`x = 1` inside `$…$`).
const SPANS = [
  { value: '第一段', start: 6, end: 9 },
  { value: ' 和', start: 9, end: 11 },
  { value: 'x = 1', start: 12, end: 19 }
]

test('resolveSelection：精确 span 里的偏移直接相加', () => {
  assert.deepEqual(
    resolveSelection(SPANS, { index: 0, offset: 1 }, { index: 1, offset: 1 }),
    { start: 7, end: 10 }
  )
  // The span's own bounds: start of the first, end of the second.
  assert.deepEqual(
    resolveSelection(SPANS, { index: 0, offset: 0 }, { index: 0, offset: 3 }),
    { start: 6, end: 9 }
  )
})

test('resolveSelection：快照 span 的起点取整段起点，终点取整段终点', () => {
  assert.deepEqual(
    resolveSelection(SPANS, { index: 2, offset: 2 }, { index: 2, offset: 4 }),
    // 12..19 is `$x = 1$` in the file: the quote keeps the syntax that finds it.
    { start: 12, end: 19 }
  )
  // Two ends inside one snapshot still quote the whole construct.
  assert.deepEqual(
    resolveSelection(SPANS, { index: 2, offset: 0 }, { index: 2, offset: 5 }),
    { start: 12, end: 19 }
  )
})

test('resolveSelection：两端各在一个精确 span 与一个快照 span', () => {
  assert.deepEqual(
    resolveSelection(SPANS, { index: 0, offset: 2 }, { index: 2, offset: 1 }),
    { start: 8, end: 19 }
  )
  // Two ends in the wrong order still resolve to one ordered range; the DOM
  // range itself is always ordered, this only keeps the resolver honest.
  assert.deepEqual(
    resolveSelection(SPANS, { index: 1, offset: 1 }, { index: 0, offset: 1 }),
    { start: 7, end: 10 }
  )
})

test('resolveSelection：空选区、无效的端点返回 null', () => {
  assert.equal(resolveSelection(SPANS, { index: 1, offset: 1 }, { index: 1, offset: 1 }), null)
  assert.equal(resolveSelection(SPANS, { index: 9, offset: 0 }, { index: 9, offset: 2 }), null)
  assert.equal(resolveSelection([], { index: 0, offset: 0 }, { index: 0, offset: 1 }), null)
  // Out-of-range offsets clamp to the span instead of running into the next one.
  assert.deepEqual(
    resolveSelection(SPANS, { index: 0, offset: -4 }, { index: 0, offset: 99 }),
    { start: 6, end: 9 }
  )
})

test('linesOf：区间覆盖的行号，最后一个单元决定末行', () => {
  const text = 'a\nbc\ndef\nghi'
  assert.deepEqual(linesOf(text, { start: 0, end: 1 }), { start: 1, end: 1 })
  assert.deepEqual(linesOf(text, { start: 2, end: 7 }), { start: 2, end: 3 })
  // A selection ending just past a newline covers no character of that line.
  assert.deepEqual(linesOf(text, { start: 2, end: 5 }), { start: 2, end: 2 })
  assert.deepEqual(linesOf(text, { start: 9, end: 12 }), { start: 4, end: 4 })
  // Clamped to the text it is given; an empty text is still line 1.
  assert.deepEqual(linesOf(text, { start: 40, end: 99 }), { start: 4, end: 4 })
  assert.deepEqual(linesOf('', { start: 0, end: 1 }), { start: 1, end: 1 })
})

const TEXT = '# 标题\n\n第一段文字\n\n第二段文字\n'
const DOC = { text: TEXT, hash: 'hash-1' }
const DOC_REF = { kind: 'file', projectId: 'p1', path: 'a.md' }
const OTHER_REF = { kind: 'file', projectId: 'p1', path: 'b.md' }

/** A file aside on one passage of `doc`; the parent had no messages yet. */
function asideAt(session, start, end, docHash = DOC.hash, doc = DOC_REF) {
  const locator = buildTextLocator({ text: TEXT, start, end, docHash })
  return forkDocThread(
    session,
    session.mainThreadId,
    { doc, locator, after: null },
    undefined
  )
}

test('docMarkers 解出每条旁问的位置与状态，同一份正文不重算', () => {
  let session = createSession()
  const first = asideAt(session, 6, 11)
  session = first.session
  const second = asideAt(session, 14, 19)
  session = second.session

  const marks = docMarkers(session, DOC_REF, DOC)
  assert.deepEqual(
    marks.map((entry) => ({ id: entry.thread.id, state: entry.state, range: entry.range })),
    [
      { id: first.threadId, state: 'exact', range: { start: 6, end: 11 } },
      { id: second.threadId, state: 'exact', range: { start: 14, end: 19 } }
    ]
  )
  assert.equal(docMarkers(session, DOC_REF, DOC), marks)

  // A re-read of the same session against different text resolves again, and the
  // passage is found where it moved to rather than where it used to be.
  const shifted = { text: '前言\n\n' + TEXT, hash: 'hash-2' }
  const moved = docMarkers(session, DOC_REF, shifted)
  assert.notEqual(moved, marks)
  assert.equal(moved[0].state, 'moved')
  assert.deepEqual(moved[0].range, { start: 10, end: 15 })
})

test('docMarkers 不画整篇旁问，也不画已经找不到的段落', () => {
  let session = createSession()
  const whole = forkDocThread(
    session,
    session.mainThreadId,
    { doc: DOC_REF, locator: { kind: 'whole' }, after: null },
    undefined
  )
  session = whole.session
  const aside = asideAt(session, 6, 11)
  session = aside.session

  const marks = docMarkers(session, DOC_REF, DOC)
  const wholeMark = marks.find((entry) => entry.thread.id === whole.threadId)
  assert.equal(wholeMark.state, 'exact')
  assert.equal(wholeMark.range, undefined)
  assert.deepEqual(mergeRanges(marks).map((range) => range.threadIds), [[aside.threadId]])

  const gone = docMarkers(session, DOC_REF, { text: '完全换掉的一段文字', hash: 'hash-3' })
  const lost = gone.find((entry) => entry.thread.id === aside.threadId)
  assert.equal(lost.state, 'lost')
  assert.equal(lost.range, undefined)
})

test('旁问里的分支共用同一条正文位置', () => {
  let session = createSession()
  const aside = asideAt(session, 6, 11)
  session = aside.session
  const node = { id: 'u1', role: 'user', content: '追问', createdAt: Date.now() }
  session = appendNode(session, aside.threadId, node)
  const branch = forkThread(session, aside.threadId, node.id, undefined)
  session = branch.session

  const marks = docMarkers(session, DOC_REF, DOC)
  assert.deepEqual(
    marks.map((entry) => entry.range),
    [
      { start: 6, end: 11 },
      { start: 6, end: 11 }
    ]
  )
  // One passage, one mark; both asides ride on it.
  const [range] = mergeRanges(marks)
  assert.deepEqual(range.threadIds.slice().sort(), [aside.threadId, branch.threadId].sort())
})

test('docMarkers 只解那份文件的旁问，换文件重新算缓存', () => {
  let session = createSession()
  const mine = asideAt(session, 6, 11)
  session = mine.session
  const elsewhere = asideAt(session, 14, 19, DOC.hash, OTHER_REF)
  session = elsewhere.session

  // Two files in one conversation: each draws only its own asides.
  assert.deepEqual(
    docMarkers(session, DOC_REF, DOC).map((entry) => entry.thread.id),
    [mine.threadId]
  )
  assert.deepEqual(
    docMarkers(session, OTHER_REF, DOC).map((entry) => entry.thread.id),
    [elsewhere.threadId]
  )
  // The cache is keyed by file as well as hash: the same text resolved for the
  // other file is another answer, not this one.
  assert.notEqual(docMarkers(session, DOC_REF, DOC), docMarkers(session, OTHER_REF, DOC))
})

// A whole file is drawn one line per span; the same splitting marks a run in
// the middle of a line, and the line's own offsets are what it starts from.
test('splitByRanges 在整文件代码的一行里切出要标记的一段', () => {
  const text = 'const a = 1\nconst bb = 22\n'
  const start = text.indexOf('bb')
  const ranges = mergeRanges([mark('t1', 1, start, start + 4)])
  // The second line starts after the first newline; only the marked run is
  // covered, and the line's own bounds clip everything else.
  const line = sourceLines(text)[1]
  assert.deepEqual(splitByRanges(line.text, line.start, ranges), [
    { text: 'const ', start: 12, end: 18 },
    { text: 'bb =', start: 18, end: 22, range: ranges[0] },
    { text: ' 22', start: 22, end: 25 }
  ])
  // A mark carried by the piece is the same `data-aside` list the markdown pass
  // writes, so one click handler opens a mark in either renderer.
  assert.equal(asideIds([ranges[0]]), 't1')
})
