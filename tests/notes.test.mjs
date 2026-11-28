import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addNote,
  editNote,
  normalizeNotes,
  normalizeSessionNotes,
  noteStamp,
  quoteInto,
  quoteSelection,
  removeNote
} from '../src/shared/notes.ts'
import { noteLayout } from '../src/renderer/src/notePlacement.ts'
import { appendNode, contextMessages, createSession } from '../src/renderer/src/session.ts'

test('笔记：没有 notes 字段的旧会话读成空列表', () => {
  const legacy = {
    id: 's1',
    title: '旧对话',
    createdAt: 1,
    updatedAt: 2,
    nodes: {},
    threads: {},
    mainThreadId: 't1'
  }
  const normalized = normalizeSessionNotes(legacy)
  assert.deepEqual(normalized.notes, [])
  // Everything the old file had is still there.
  assert.equal(normalized.title, '旧对话')
  assert.equal(normalized.mainThreadId, 't1')
  assert.deepEqual(normalizeNotes(undefined), [])
  assert.deepEqual(normalizeNotes('nope'), [])
})

test('笔记：坏条目被丢掉，好条目按时间从旧到新', () => {
  const notes = normalizeNotes([
    { id: 'b', text: '后来', createdAt: 20, updatedAt: 25 },
    { id: 'a', text: '先写', createdAt: 10 },
    { id: 'a', text: '重复', createdAt: 30 },
    { id: '', text: '没有 id', createdAt: 5 },
    { id: 'c', text: '   ', createdAt: 6 },
    null,
    'x',
    { id: 'd', text: '时间坏了', createdAt: 'x' }
  ])
  assert.deepEqual(
    notes.map((note) => note.id),
    ['d', 'a', 'b']
  )
  // Missing updatedAt follows createdAt; a missing time lands at 0.
  assert.equal(notes[1].updatedAt, 10)
  assert.equal(notes[0].createdAt, 0)
  assert.equal(notes[2].text, '后来')
})

test('笔记：新增、修改、删除，顺序与时间戳跟着走', () => {
  const first = { id: '1', text: '一', createdAt: 1, updatedAt: 1 }
  const second = { id: '2', text: '二', createdAt: 2, updatedAt: 2 }
  let notes = addNote(undefined, second)
  // An older note is inserted before the one already there.
  notes = addNote(notes, first)
  assert.deepEqual(
    notes.map((note) => note.id),
    ['1', '2']
  )

  const edited = editNote(notes, '2', '二改', 9)
  assert.equal(edited.find((note) => note.id === '2').text, '二改')
  assert.equal(edited.find((note) => note.id === '2').updatedAt, 9)
  assert.equal(edited.find((note) => note.id === '1').updatedAt, 1)

  // Nothing changed, so the store must be able to skip its save.
  assert.equal(editNote(notes, 'missing', 'x', 9), notes)
  assert.equal(removeNote(notes, 'missing'), notes)
  assert.deepEqual(
    removeNote(notes, '1').map((note) => note.id),
    ['2']
  )
})

test('笔记：选中的文字转成引用，草稿尾部留一行空行', () => {
  assert.equal(quoteSelection('第一行\n第二行'), '> 第一行\n> 第二行')
  assert.equal(quoteSelection('  前后空白  '), '> 前后空白')
  assert.equal(quoteSelection('a\n\nb'), '> a\n>\n> b')
  assert.equal(quoteSelection(' \n '), '')

  assert.equal(quoteInto('', '一句'), '> 一句\n\n')
  assert.equal(quoteInto('已有', '一句'), '已有\n\n> 一句\n\n')
  assert.equal(quoteInto('已有\n', '一句'), '已有\n\n> 一句\n\n')
  assert.equal(quoteInto('已有\n\n', '一句'), '已有\n\n> 一句\n\n')
  assert.equal(quoteInto('已有', ''), '已有')
})

test('笔记：时间戳今天只写时刻，今年写月日，更早写年月日', () => {
  const now = new Date(2024, 2, 8, 14, 32).getTime()
  assert.equal(noteStamp(new Date(2024, 2, 8, 9, 5).getTime(), now), '09:05')
  assert.equal(noteStamp(new Date(2024, 0, 2, 9, 5).getTime(), now), '1月2日')
  assert.equal(noteStamp(new Date(2023, 11, 31).getTime(), now), '2023年12月31日')
  assert.equal(noteStamp(Number.NaN, now), '')
})

test('笔记：永远不进入模型上下文', () => {
  let session = createSession()
  session = appendNode(session, session.mainThreadId, {
    id: 'u1',
    role: 'user',
    content: '问题',
    createdAt: 1
  })
  session = {
    ...session,
    notes: [{ id: 'n1', text: '自己的念头', createdAt: 2, updatedAt: 2 }]
  }
  assert.deepEqual(contextMessages(session, session.mainThreadId), [
    { role: 'user', content: '问题' }
  ])
})

test('笔记卡片：栏边够 352px 才停靠，否则悬浮在正文上', () => {
  const base = { paneWidth: 1200, frameHeight: 600 }
  assert.equal(noteLayout({ ...base, gutter: 351 }).mode, 'float')

  const docked = noteLayout({ ...base, gutter: 352 })
  assert.equal(docked.mode, 'dock')
  assert.equal(docked.inset, 42)
  assert.equal(docked.width, 300)

  // A wider gutter grows the card only to its own limit.
  assert.equal(noteLayout({ ...base, gutter: 380 }).width, 328)
  assert.equal(noteLayout({ ...base, gutter: 500 }).width, 340)

  const floating = noteLayout({ paneWidth: 680, gutter: 45, frameHeight: 600 })
  assert.equal(floating.mode, 'float')
  assert.equal(floating.width, 280)
  assert.equal(floating.inset, 42)

  // A pane narrower than the card caps it rather than letting it overflow.
  assert.equal(noteLayout({ paneWidth: 100, gutter: 45, frameHeight: 600 }).width, 16)
})

test('笔记卡片：最多占阅读区六成，并给按钮留出位置', () => {
  const base = { paneWidth: 1200, gutter: 500 }
  assert.equal(noteLayout({ ...base, frameHeight: 600 }).maxHeight, 360)
  assert.equal(noteLayout({ ...base, frameHeight: 80 }).maxHeight, 28)
  // Before the pane has been measured there is no height to give.
  assert.equal(noteLayout({ ...base, frameHeight: 0 }).maxHeight, 0)
})
