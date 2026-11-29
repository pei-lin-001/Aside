import assert from 'node:assert/strict'
import test from 'node:test'

import {
  insertQuote,
  isEmptyNote,
  noteFromDraft,
  noteHeading,
  noteMatches,
  notePreview,
  noteSummary,
  normalizeNote,
  normalizeNotes,
  parseDraftKey,
  quoteSelection,
  relativeStamp,
  sessionNotes,
  sortNotes,
  sortSummaries,
  UNTITLED,
  visibleNoteRows,
  visibleNotes
} from '../src/shared/notes.ts'
import { appendNode, contextMessages, createSession } from '../src/renderer/src/session.ts'

const note = (patch) => ({
  id: 'n1',
  title: '',
  text: '正文',
  createdAt: 1,
  updatedAt: 2,
  ...patch
})

test('笔记：一条笔记读成已知形状，坏条目丢掉', () => {
  const full = note({ title: '标题', sessionId: 's1', createdAt: 3, updatedAt: 9 })
  assert.deepEqual(normalizeNote(full), full)

  // Missing fields get the empty form; a new note may have no words yet.
  assert.deepEqual(normalizeNote({ id: '  n2  ' }), {
    id: 'n2',
    title: '',
    text: '',
    createdAt: 0,
    updatedAt: 0
  })
  // A missing updatedAt follows createdAt; a broken session id is no source.
  const fallback = normalizeNote({
    id: 'n3',
    text: 'x',
    createdAt: 4,
    updatedAt: 'later',
    sessionId: '  '
  })
  assert.equal(fallback.updatedAt, 4)
  assert.equal('sessionId' in fallback, false)

  // A finite number no Date can hold is junk too: formatting it would throw.
  const outOfRange = normalizeNote({
    id: 'n4',
    text: 'x',
    createdAt: 1e20,
    updatedAt: 1e20
  })
  assert.equal(outOfRange.createdAt, 0)
  assert.equal(outOfRange.updatedAt, 0)
  const halfBad = normalizeNote({ id: 'n5', text: 'x', createdAt: 5, updatedAt: 1e20 })
  assert.equal(halfBad.updatedAt, 5)

  assert.equal(normalizeNote(null), null)
  assert.equal(normalizeNote('x'), null)
  assert.equal(normalizeNote({ id: '   ' }), null)
})

test('笔记：一页笔记按写入时间从新到旧，重复的 id 只留第一次', () => {
  const notes = normalizeNotes([
    { id: 'a', text: '旧', createdAt: 1, updatedAt: 10 },
    { id: 'b', text: '新', createdAt: 2, updatedAt: 30 },
    { id: 'a', text: '重复', createdAt: 3, updatedAt: 99 },
    { id: '', text: '没有 id' },
    'x',
    null
  ])
  assert.deepEqual(
    notes.map((item) => item.id),
    ['b', 'a']
  )
  assert.equal(notes[1].text, '旧')
  assert.deepEqual(normalizeNotes(undefined), [])

  // Sorting does not rewrite the list it was handed.
  const list = [note({ id: 'x', updatedAt: 1 }), note({ id: 'y', updatedAt: 2 })]
  assert.deepEqual(
    sortNotes(list).map((item) => item.id),
    ['y', 'x']
  )
  assert.deepEqual(
    list.map((item) => item.id),
    ['x', 'y']
  )
})

test('笔记：旧版会话里的笔记搬过来，保留 id 与时间，来源就是这场对话', () => {
  const legacy = sessionNotes(
    [
      { id: 'a', text: '第一', createdAt: 1, updatedAt: 2 },
      { id: 'b', text: '   ', createdAt: 3, updatedAt: 4 },
      { id: 'c', title: '旧标题', text: '第三', createdAt: 4, updatedAt: 5 },
      { id: 'a', text: '重复', createdAt: 6, updatedAt: 7 }
    ],
    's1'
  )
  assert.deepEqual(
    legacy.map((item) => item.id),
    ['c', 'a']
  )
  assert.equal(legacy[0].title, '')
  assert.equal(legacy[0].sessionId, 's1')
  assert.equal(legacy[0].createdAt, 4)
  assert.equal(legacy[0].updatedAt, 5)
  assert.deepEqual(sessionNotes('nope', 's1'), [])
})

test('笔记：本对话只列这一场，全部按时间排，搜索只看笔记自己的字', () => {
  const a = note({ id: 'a', title: '梯度', text: '步长', sessionId: 's1', updatedAt: 10 })
  const b = note({ id: 'b', title: '', text: '线性代数', sessionId: 's2', updatedAt: 20 })
  const c = note({ id: 'c', title: '', text: '没有来源', updatedAt: 5 })
  const all = [a, b, c]

  assert.deepEqual(
    visibleNotes(all, 'session', 's1').map((item) => item.id),
    ['a']
  )
  assert.deepEqual(
    visibleNotes(all, 'session', undefined).map((item) => item.id),
    []
  )
  assert.deepEqual(
    visibleNotes(all, 'all', 's1').map((item) => item.id),
    ['b', 'a', 'c']
  )
  assert.deepEqual(
    visibleNotes(all, 'all', 's1', '代数').map((item) => item.id),
    ['b']
  )
  assert.deepEqual(
    visibleNotes(all, 'all', 's1', '  GRAD  ').map((item) => item.id),
    []
  )
  // The source conversation is not part of the note's own words.
  assert.deepEqual(
    visibleNotes(all, 'all', 's1', 's2').map((item) => item.id),
    []
  )
})

test('笔记：标题取标题或第一行，预览接着往下一行读', () => {
  const untitled = note({ text: '\n## 第一步\n接着写\n再一行' })
  assert.equal(noteHeading(untitled), '第一步')
  assert.equal(notePreview(untitled), '接着写 再一行')

  const titled = note({ title: '  我的  笔记  ', text: '第一行\n\n第二行' })
  assert.equal(noteHeading(titled), '我的 笔记')
  assert.equal(notePreview(titled), '第一行 第二行')

  // A list marker, a quote mark and a fence are marks, not words.
  assert.equal(noteHeading(note({ text: '- 第一点\n- 第二点' })), '第一点')
  assert.equal(notePreview(note({ text: '- 第一点\n- 第二点' })), '第二点')
  assert.equal(noteHeading(note({ text: '> 引用\n>> 再引' })), '引用')
  assert.equal(noteHeading(note({ text: '```js\nconst a = 1\n```\n说明' })), 'const a = 1')

  assert.equal(noteHeading(note({ text: ' \n ' })), UNTITLED)
  assert.equal(notePreview(note({ text: ' \n ' })), '')
  // One line with no title is a title, not a preview of itself.
  assert.equal(notePreview(note({ text: '只有一行' })), '')

  // A long first line is clipped, not wrapped.
  const long = noteHeading(note({ text: '字'.repeat(200) }))
  assert.equal(long.length, 80)
  assert.ok(long.endsWith('…'))
  const preview = notePreview(note({ title: 't', text: '字'.repeat(300) }))
  assert.equal(preview.length, 120)
  assert.ok(preview.endsWith('…'))
})

test('笔记：时间说人话——刚刚、分钟、小时、昨天、几天前、日期', () => {
  const now = new Date(2024, 2, 8, 14, 32).getTime()
  const at = (month, day, hour, minute) => new Date(2024, month, day, hour, minute).getTime()

  assert.equal(relativeStamp(now - 20_000, now), '刚刚')
  assert.equal(relativeStamp(now + 60_000, now), '刚刚')
  assert.equal(relativeStamp(now - 5 * 60_000, now), '5 分钟前')
  assert.equal(relativeStamp(now - 3 * 3_600_000, now), '3 小时前')
  // More than a day back: the calendar answers, not the clock.
  assert.equal(relativeStamp(now - 26 * 3_600_000, now), '昨天')
  assert.equal(relativeStamp(at(2, 5, 10, 0), now), '3 天前')
  assert.equal(relativeStamp(at(0, 2, 9, 5), now), '1月2日')
  assert.equal(relativeStamp(new Date(2023, 11, 31, 8, 0).getTime(), now), '2023年12月31日')
  assert.equal(relativeStamp(Number.NaN, now), '')
})

test('笔记：相对时间在分钟、小时、天的边界上换说法', () => {
  const now = new Date(2024, 2, 8, 14, 32).getTime()

  // The first whole minute changes the words; a second less is still 刚刚.
  assert.equal(relativeStamp(now - 59_999, now), '刚刚')
  assert.equal(relativeStamp(now - 60_000, now), '1 分钟前')
  assert.equal(relativeStamp(now - 3_599_999, now), '59 分钟前')
  assert.equal(relativeStamp(now - 3_600_000, now), '1 小时前')
  // A millisecond short of a day still counts hours; a full day is 昨天.
  assert.equal(relativeStamp(now - 24 * 3_600_000 + 1, now), '23 小时前')
  assert.equal(relativeStamp(now - 24 * 3_600_000, now), '昨天')

  // From a day back the calendar answers; the seventh day is a date again.
  assert.equal(relativeStamp(new Date(2024, 2, 6, 10, 0).getTime(), now), '2 天前')
  assert.equal(relativeStamp(new Date(2024, 2, 1, 10, 0).getTime(), now), '3月1日')
})

test('笔记：选中的文字变成引用，插在光标处，光标留在引用后', () => {
  assert.equal(quoteSelection('第一行\n第二行'), '> 第一行\n> 第二行')
  assert.equal(quoteSelection('  前后空白  '), '> 前后空白')
  assert.equal(quoteSelection('a\n\nb'), '> a\n>\n> b')
  assert.equal(quoteSelection(' \n '), '')

  assert.deepEqual(insertQuote('', '一句', 0), { text: '> 一句\n\n', caret: 6 })
  // At the end of the note, after the last line.
  assert.deepEqual(insertQuote('已有', '一句', 2), { text: '已有\n\n> 一句\n\n', caret: 10 })
  assert.deepEqual(insertQuote('已有\n', '一句', 3), { text: '已有\n\n> 一句\n\n', caret: 10 })
  // In the middle, the quote takes a paragraph of its own and the caret waits
  // on the blank line that follows it.
  const middle = insertQuote('abc\ndef', '引', 4)
  assert.equal(middle.text, 'abc\n\n> 引\n\ndef')
  assert.equal(middle.caret, 10)
  assert.equal(middle.text.slice(0, middle.caret), 'abc\n\n> 引\n\n')

  assert.deepEqual(insertQuote('abc', '', 99), { text: 'abc', caret: 3 })
  assert.deepEqual(insertQuote('abc', '引', -5), { text: '> 引\n\nabc', caret: 5 })
})

test('笔记：空白笔记不留行；草稿与草稿键各有去处', () => {
  assert.equal(isEmptyNote(note({ text: '  ', title: ' ' })), true)
  assert.equal(isEmptyNote(note({ text: '字' })), false)
  assert.equal(isEmptyNote(note({ text: '', title: '题' })), false)

  assert.deepEqual(noteFromDraft('草稿', 's1', 5, 'n1'), {
    id: 'n1',
    title: '',
    text: '草稿',
    sessionId: 's1',
    createdAt: 5,
    updatedAt: 5
  })
  assert.equal(noteFromDraft('   ', 's1', 5, 'n1'), null)
  assert.equal('sessionId' in noteFromDraft('x', '', 5, 'n1'), false)

  assert.equal(parseDraftKey('study-note-draft:s1'), 's1')
  assert.equal(parseDraftKey('study-note-draft:'), null)
  assert.equal(parseDraftKey('study-note-draft:  '), null)
  assert.equal(parseDraftKey('study-rail'), null)
})

test('笔记：不进入模型上下文，会话里也不再留笔记字段', () => {
  let session = createSession()
  session = appendNode(session, session.mainThreadId, {
    id: 'u1',
    role: 'user',
    content: '问题',
    createdAt: 1
  })
  // A file left by the first version may still carry the field; nothing reads it.
  session = {
    ...session,
    notes: [{ id: 'n1', title: '', text: '自己的念头', createdAt: 2, updatedAt: 2 }]
  }
  assert.deepEqual(contextMessages(session, session.mainThreadId), [
    { role: 'user', content: '问题' }
  ])
  assert.equal('notes' in createSession(), false)
})

test('笔记列表行只带标题行、预览和时间，不带正文', () => {
  const full = note({ title: '标题', text: '正文第一段\n正文第二段' })
  const row = noteSummary(full)
  assert.deepEqual(row, {
    id: 'n1',
    heading: '标题',
    preview: '正文第一段 正文第二段',
    createdAt: 1,
    updatedAt: 2
  })
  assert.equal('text' in row, false)
  assert.equal('title' in row, false)
  // The row's two lines are the ones the old list computed from the body.
  assert.equal(row.heading, noteHeading(full))
  assert.equal(row.preview, notePreview(full))
  // A note without a title shows its first line, and the preview moves on.
  const untitled = note({ title: '', text: '第一行\n第二行' })
  assert.equal(noteSummary(untitled).heading, '第一行')
  assert.equal(noteSummary(untitled).preview, '第二行')
})

test('列表行的排序、范围和搜索与整篇笔记的规则一致', () => {
  const notes = [
    note({ id: 'a', title: '甲', text: '苹果', createdAt: 1, updatedAt: 30 }),
    note({ id: 'b', title: '', text: '香蕉 与 苹果', createdAt: 2, updatedAt: 20, sessionId: 's1' }),
    note({ id: 'c', title: '丙', text: '橘子', createdAt: 3, updatedAt: 10, sessionId: 's1' })
  ]
  const rows = notes.map(noteSummary)
  assert.deepEqual(sortSummaries(rows).map((row) => row.id), sortNotes(notes).map((item) => item.id))
  assert.deepEqual(
    visibleNoteRows(rows, 'session', 's1').map((row) => row.id),
    visibleNotes(notes, 'session', 's1').map((item) => item.id)
  )
  assert.deepEqual(
    visibleNoteRows(rows, 'all', undefined).map((row) => row.id),
    visibleNotes(notes, 'all', undefined).map((item) => item.id)
  )
  // The old in-memory search and the main-process one share one rule.
  assert.equal(noteMatches(notes[1], '苹果'), true)
  assert.equal(noteMatches(notes[1], 'APPLE'), false)
  assert.equal(noteMatches(notes[1], '  苹果 '), true)
  assert.equal(noteMatches(notes[0], ''), true)
  assert.equal(noteMatches(note({ title: 'Mixed Case' }), 'mixed'), true)
})
