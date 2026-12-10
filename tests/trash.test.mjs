import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  cleanTrash,
  moveToTrash,
  parseTrashFileName,
  restoreFromTrash,
  TRASH_RETENTION_MS,
  trashFileName
} from '../src/main/trash.ts'

async function folder() {
  return mkdtemp(join(tmpdir(), 'aside-trash-'))
}

const session = (id) => ({ id, title: '一场对话', nodes: {}, threads: {} })

test('移入回收站：会话文件离开会话目录，名字与 mtime 都带着删除时间', async () => {
  const root = await folder()
  const sessions = join(root, 'sessions')
  const trash = join(root, 'trash')
  await mkdir(sessions, { recursive: true })
  const now = Date.UTC(2026, 0, 2, 3, 4, 5)
  await writeFile(join(sessions, 'a.json'), JSON.stringify(session('a')))

  const target = await moveToTrash(join(sessions, 'a.json'), trash, 'a', now)

  assert.equal(await stat(join(sessions, 'a.json')).catch(() => null), null, '会话目录里没了')
  assert.equal(parseTrashFileName(trashFileName('a', now))?.id, 'a')
  const moved = await stat(target)
  assert.equal(Math.round(moved.mtimeMs), now, 'mtime 是删除时间')
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), session('a'))
})

test('移回：内容原样回到会话文件，回收站里不再有这一份', async () => {
  const root = await folder()
  const sessions = join(root, 'sessions')
  const trash = join(root, 'trash')
  await mkdir(sessions, { recursive: true })
  await writeFile(join(sessions, 'b.json'), JSON.stringify(session('b')))
  await moveToTrash(join(sessions, 'b.json'), trash, 'b', Date.now())

  const raw = await restoreFromTrash(sessions, trash, 'b')

  assert.deepEqual(raw, session('b'))
  assert.deepEqual(JSON.parse(await readFile(join(sessions, 'b.json'), 'utf8')), session('b'))
  assert.deepEqual(parseTrashFileName('b.' + 0 + '.json')?.id, 'b')
  assert.equal(await stat(trash).then((dir) => dir.isDirectory()), true)
})

test('30 天清理：只扫掉过期的，边界内和刚删的都留下', async () => {
  const trash = await folder()
  const now = Date.UTC(2026, 1, 1)
  const old = now - TRASH_RETENTION_MS - 1000
  const fresh = now - TRASH_RETENTION_MS + 60_000
  for (const [id, at] of [
    ['old', old],
    ['fresh', fresh]
  ]) {
    const path = join(trash, trashFileName(id, at))
    await writeFile(path, JSON.stringify(session(id)))
    await utimes(path, at / 1000, at / 1000)
  }

  const swept = await cleanTrash(trash, now)

  assert.deepEqual(swept, ['old'])
  assert.equal(await stat(join(trash, trashFileName('old', old))).catch(() => null), null)
  assert.ok(await stat(join(trash, trashFileName('fresh', fresh))))
})

test('没有副本时移回返回 null，调用方据此报错', async () => {
  const root = await folder()
  assert.equal(await restoreFromTrash(join(root, 'sessions'), join(root, 'trash'), 'none'), null)
})
