import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SESSION_TITLE_MAX,
  modelTitle,
  orderSessionRows,
  pinSession,
  readerRename,
  readerTitle
} from '../src/shared/sessionRows.ts'
import { normalizeSession, storedSession } from '../src/shared/sessionSchema.ts'
import { indexEntry, sessionMeta } from '../src/main/sessionIndex.ts'
import { createSession } from '../src/renderer/src/session.ts'

const row = (id, updatedAt, pinnedAt) => ({
  id,
  updatedAt,
  ...(pinnedAt === undefined ? {} : { pinnedAt })
})

test('置顶行排在前面，两段都按 updatedAt 从新到旧', () => {
  const rows = [
    row('loose-new', 50),
    row('pinned-old', 10, 1),
    row('loose-mid', 30),
    row('pinned-new', 40, 2),
    row('loose-tie-a', 20),
    row('loose-tie-b', 20)
  ]
  assert.deepEqual(
    orderSessionRows(rows).map((item) => item.id),
    ['pinned-new', 'pinned-old', 'loose-new', 'loose-mid', 'loose-tie-a', 'loose-tie-b']
  )
  // Pure: the caller's array keeps its order.
  assert.equal(rows[0].id, 'loose-new')
})

test('标题去掉首尾空白；空标题不改；超过 100 字截断', () => {
  assert.equal(readerTitle('  关于梯度下降  '), '关于梯度下降')
  assert.equal(readerTitle(''), null)
  assert.equal(readerTitle('   \n\t  '), null)
  assert.equal(readerTitle(42), null)

  const long = '字'.repeat(SESSION_TITLE_MAX + 20)
  const capped = readerTitle(long)
  assert.equal(Array.from(capped).length, SESSION_TITLE_MAX)
  assert.equal(capped, '字'.repeat(SESSION_TITLE_MAX))

  // The cap counts characters, so one emoji is not cut into two halves.
  const emoji = readerTitle('😀'.repeat(SESSION_TITLE_MAX + 5))
  assert.equal(Array.from(emoji).length, SESSION_TITLE_MAX)
  assert.equal(emoji, '😀'.repeat(SESSION_TITLE_MAX))
})

test('读者改名后的模型标题被丢弃，标记随文件往返', () => {
  const before = createSession()
  const renamed = readerRename(before, '  我自己的标题  ')
  assert.equal(renamed.title, '我自己的标题')
  assert.equal(renamed.named, true)
  assert.equal(renamed.renamed, true)

  // A reply that was already in flight lands after the rename: it is dropped.
  assert.equal(modelTitle(renamed, '模型起的标题'), null)

  // The rule is on disk too, not just in this object.
  const reloaded = normalizeSession(storedSession(renamed))
  assert.equal(reloaded.renamed, true)
  assert.equal(modelTitle(reloaded, '模型起的标题'), null)

  // An untouched conversation still accepts its one model title.
  const named = modelTitle(before, '  模型起的标题  ')
  assert.equal(named.title, '模型起的标题')
  assert.equal(named.renamed, undefined)
})

test('改名和置顶都不动 updatedAt，置顶随文件往返', () => {
  const session = { ...createSession(), title: '旧标题', updatedAt: 1234 }
  const renamed = readerRename(session, '新标题')
  assert.equal(renamed.updatedAt, 1234)
  assert.equal(renamed.title, '新标题')

  const pinned = pinSession(renamed, true, 99)
  assert.equal(pinned.updatedAt, 1234)
  assert.equal(pinned.pinnedAt, 99)
  // Pinning twice keeps the first stamp; unpinning clears the field.
  assert.equal(pinSession(pinned, true, 500).pinnedAt, 99)
  const unpinned = pinSession(pinned, false, 500)
  assert.equal(unpinned.pinnedAt, undefined)
  assert.equal(unpinned.updatedAt, 1234)

  const reloaded = normalizeSession(storedSession(pinned))
  assert.equal(reloaded.pinnedAt, 99)
  assert.equal(reloaded.updatedAt, 1234)
  assert.equal(reloaded.title, '新标题')
})

test('没有新字段的旧文件照常读，索引字段随文件带出', () => {
  const old = {
    id: 'old',
    title: '旧会话',
    createdAt: 1,
    updatedAt: 2,
    schema: 1,
    nodes: {},
    threads: {}
  }
  const session = normalizeSession(old)
  assert.equal(session.title, '旧会话')
  assert.equal(session.pinnedAt, undefined)
  assert.equal(session.renamed, undefined)

  const meta = sessionMeta(indexEntry(session, { mtimeMs: 1, size: 2 }))
  assert.deepEqual(meta, { id: 'old', title: '旧会话', updatedAt: 2 })

  // A pinned file carries the stamp through the index into the rail's row.
  const pinnedMeta = sessionMeta(
    indexEntry({ ...session, pinnedAt: 7 }, { mtimeMs: 1, size: 2 })
  )
  assert.equal(pinnedMeta.pinnedAt, 7)

  // A damaged stamp or marker is dropped, not carried into memory.
  const damaged = normalizeSession({ ...old, pinnedAt: 'yesterday', renamed: 'yes' })
  assert.equal(damaged.pinnedAt, undefined)
  assert.equal(damaged.renamed, undefined)
})
