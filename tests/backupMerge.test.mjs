import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BACKUP_VERSION,
  mergeById,
  parseBackup
} from '../src/shared/backupMerge.ts'

const node = (id, role, content) => ({ id, role, content, createdAt: 1 })

const session = (id, patch = {}) => ({
  id,
  title: `对话 ${id}`,
  createdAt: 10,
  updatedAt: 20,
  nodes: {
    a: node('a', 'user', '问'),
    b: node('b', 'assistant', '答')
  },
  threads: { t: { id: 't', parentThreadId: null, nodeIds: ['a', 'b'], createdAt: 10 } },
  mainThreadId: 't',
  ...patch
})

const backup = (patch = {}) => ({
  app: '旁问',
  version: BACKUP_VERSION,
  exportedAt: '2026-01-01T00:00:00.000Z',
  sessions: [session('s1')],
  notes: [{ id: 'n1', title: '', text: '正文', createdAt: 1, updatedAt: 2 }],
  projects: [{ id: 'p1', name: '项目', root: '/tmp/项目', createdAt: 3 }],
  ...patch
})

test('备份：接受导出自己写的形状', () => {
  const read = parseBackup(backup())
  assert.equal(read.ok, true)
  assert.equal(read.backup.sessions.length, 1)
  assert.equal(read.backup.sessions[0].id, 's1')
  assert.equal(read.backup.notes[0].id, 'n1')
  assert.equal(read.backup.projects[0].root, '/tmp/项目')
})

test('备份：旧导出没有版本号按 1 读，没有笔记和项目按空读', () => {
  const raw = backup()
  delete raw.version
  delete raw.notes
  delete raw.projects
  const read = parseBackup(raw)
  assert.equal(read.ok, true)
  assert.equal(read.backup.version, 1)
  assert.deepEqual(read.backup.notes, [])
  assert.deepEqual(read.backup.projects, [])
})

test('备份：更新版本的备份拒绝', () => {
  const read = parseBackup(backup({ version: BACKUP_VERSION + 1 }))
  assert.equal(read.ok, false)
  assert.match(read.error, /更新版本/)
})

test('备份：不是 JSON 对象、没有应用标记、会话坏了都拒绝', () => {
  assert.equal(parseBackup(null).ok, false)
  assert.equal(parseBackup([]).ok, false)
  assert.equal(parseBackup({ sessions: [] }).ok, false)
  assert.equal(parseBackup(backup({ app: '别的' })).ok, false)
  assert.equal(parseBackup(backup({ sessions: [] })).ok, true)
  assert.equal(parseBackup(backup({ sessions: [{ id: 's1' }] })).ok, false)
  assert.equal(parseBackup(backup({ sessions: [session('bad/id')] })).ok, false)
  assert.equal(
    parseBackup(backup({ sessions: [{ ...session('s1'), nodes: { a: { id: 'x' } } }] })).ok,
    false
  )
})

test('备份：笔记或项目坏条目拒绝整份文件', () => {
  assert.equal(parseBackup(backup({ notes: [{ id: 'n1' }] })).ok, false)
  assert.equal(parseBackup(backup({ notes: 'nope' })).ok, false)
  assert.equal(parseBackup(backup({ projects: [{ id: 'p1', name: 'x' }] })).ok, false)
  assert.equal(
    parseBackup(backup({ projects: [{ id: 'p1', name: 'x', root: 'relative', createdAt: 1 }] }))
      .ok,
    false
  )
})

test('合并：空库全加', () => {
  const plan = mergeById([{ id: 'a' }, { id: 'b' }], [])
  assert.deepEqual(plan.add.map((item) => item.id), ['a', 'b'])
  assert.equal(plan.skipped, 0)
})

test('合并：全部重复时一个不加、全部跳过', () => {
  const plan = mergeById([{ id: 'a' }, { id: 'b' }], ['b', 'a'])
  assert.deepEqual(plan.add, [])
  assert.equal(plan.skipped, 2)
})

test('合并：混合时只加新的，文件内部的重复也只留第一份', () => {
  const plan = mergeById(
    [{ id: 'a' }, { id: 'b' }, { id: 'b' }, { id: 'c' }],
    ['b']
  )
  assert.deepEqual(plan.add.map((item) => item.id), ['a', 'c'])
  // One duplicate against the library, one inside the file.
  assert.equal(plan.skipped, 2)
})
