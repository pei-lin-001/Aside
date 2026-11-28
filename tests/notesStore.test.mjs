import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  deleteNote,
  getNote,
  listNoteSummaries,
  listNotes,
  notePath,
  saveNote,
  searchNotes
} from '../src/main/notesStore.ts'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'study-chat-notes-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

let clock = 1_700_000_000_000
const note = (patch = {}) => {
  clock += 1000
  return {
    id: `n${clock}`,
    title: '',
    text: '',
    createdAt: clock,
    updatedAt: clock,
    ...patch
  }
}

test('列表行没有正文，正文按 id 单独取；读不到就是 null', async (t) => {
  const dir = await workspace(t)
  // Long enough that the row's 120-character preview cannot reach the marker
  // at the end: the list payload carries the row, never the body.
  const one = note({ title: '甲', text: `${'第一段'.repeat(100)}\n\n深处的标记词` })
  const two = note({ text: '第二篇的正文，标题取第一行' })
  await saveNote(dir, one)
  await saveNote(dir, two)

  const rows = await listNoteSummaries(dir)
  assert.equal(rows.length, 2)
  for (const row of rows) {
    assert.equal('text' in row, false)
    assert.equal('title' in row, false)
    assert.equal(typeof row.heading, 'string')
    assert.equal(typeof row.preview, 'string')
  }
  assert.equal(rows[0].id, two.id) // newest first
  assert.equal(rows[0].heading, '第二篇的正文，标题取第一行')

  assert.deepEqual(await getNote(dir, one.id), one)
  assert.equal(await getNote(dir, 'missing'), null)
  // The body never reaches the list payload.
  const payload = JSON.stringify(rows)
  assert.equal(payload.includes('深处的标记词'), false)
  assert.equal(payload.includes('第二篇的正文，标题取第一行'), true) // heading only
})

test('搜索整篇正文，大小写不敏感；空查询就是列表', async (t) => {
  const dir = await workspace(t)
  const deep = note({ title: '读书', text: `${'第一段'.repeat(100)}\n\n这里藏着 Zebra 这个词` })
  const other = note({ title: '别的', text: '橘子' })
  await saveNote(dir, deep)
  await saveNote(dir, other)

  const found = await searchNotes(dir, 'zebra')
  assert.deepEqual(found.map((row) => row.id), [deep.id])
  // A title match works the same way.
  assert.deepEqual((await searchNotes(dir, '读书')).map((row) => row.id), [deep.id])
  assert.deepEqual(await searchNotes(dir, '没有的词'), [])
  assert.deepEqual(
    (await searchNotes(dir, '   ')).map((row) => row.id),
    (await listNoteSummaries(dir)).map((row) => row.id)
  )
  // The stored row carries the heading for the list, not the matching line.
  assert.equal(found[0].heading, '读书')
})

test('保存、删除与损坏的文件：跳过坏文件，读单篇时把错误报出来', async (t) => {
  const dir = await workspace(t)
  const one = note({ title: '好', text: '可以读' })
  await saveNote(dir, one)
  await writeFile(join(dir, 'broken.json'), '{"id":"broken",')

  const rows = await listNoteSummaries(dir)
  assert.deepEqual(rows.map((row) => row.id), [one.id])

  await assert.rejects(getNote(dir, 'broken'), /JSON 格式损坏/)
  await deleteNote(dir, one.id)
  assert.deepEqual(await listNotes(dir), [])
})

test('文件名和 id 对不上、id 非法：都不是这个 ID 的笔记', async (t) => {
  const dir = await workspace(t)
  await writeFile(
    join(dir, 'copy.json'),
    JSON.stringify({ id: 'elsewhere', title: '', text: '副本', createdAt: 1, updatedAt: 1 })
  )
  assert.deepEqual(await listNotes(dir), [])
  assert.throws(() => notePath(dir, '../escape'), /笔记 id 格式无效/)
  await assert.rejects(getNote(dir, '../escape'), /笔记 id 格式无效/)
})

test('保存后文件里是规范化的一整篇；坏 id 拒绝保存', async (t) => {
  const dir = await workspace(t)
  const saved = note({ title: '甲', text: '正文' })
  await saveNote(dir, saved)
  const stored = JSON.parse(await readFile(join(dir, `${saved.id}.json`), 'utf8'))
  assert.deepEqual(stored, saved)
  assert.equal((await readdir(dir)).length, 1)
  await assert.rejects(saveNote(dir, { id: '', title: '', text: '', createdAt: 0, updatedAt: 0 }), /笔记格式无效/)
})
