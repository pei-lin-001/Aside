import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  INDEX_FILE,
  INDEX_VERSION,
  SessionIndexer,
  entryUsage,
  indexEntry,
  readIndexFile,
  sessionMeta
} from '../src/main/sessionIndex.ts'
import { collectUsageRecords } from '../src/shared/usageRecords.ts'
import { referencedAttachmentIds } from '../src/shared/attachments.ts'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'study-chat-index-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const attachment = (char) => ({
  id: char.repeat(64),
  kind: 'text',
  name: `${char}.md`,
  mime: 'text/plain',
  size: 10,
  tokens: 3
})

/**
 * A session shaped like the real one: user/assistant turns, usage on answers,
 * the fields the rail and the usage page read, attachments on a node.
 */
function session(id, options = {}) {
  const {
    title = `会话 ${id}`,
    updatedAt = 1_700_000_000_000,
    projectId,
    usage,
    usageNode,
    nodes,
    attachments = []
  } = options
  const builtNodes = nodes ?? {
    u1: { id: 'u1', role: 'user', content: '问题', createdAt: 1, ...(attachments.length ? { attachments } : {}) },
    a1: {
      id: 'a1',
      role: 'assistant',
      content: '回答',
      createdAt: 2,
      model: 'gpt-5',
      providerId: 'openai',
      presetId: 'main',
      ...(usageNode === undefined ? { usage: { input: 10, output: 4, cached: 6 } } : { usage: usageNode })
    }
  }
  return {
    id,
    title,
    createdAt: 1_600_000_000_000,
    updatedAt,
    nodes: builtNodes,
    threads: { t: { id: 't', parentThreadId: null, presetId: 'main', nodeIds: Object.keys(builtNodes), createdAt: 1 } },
    mainThreadId: 't',
    ...(projectId ? { projectId } : {}),
    ...(usage ? { usage } : {})
  }
}

async function put(dir, value, name = `${value.id}.json`) {
  await writeFile(join(dir, name), JSON.stringify(value, null, 2))
}

const files = async (dir) =>
  (await readdir(dir)).filter((name) => name.endsWith('.json') && name !== INDEX_FILE).sort()

/** The pre-index list: parse every file and keep the meta. */
async function legacyList(dir) {
  const metas = []
  for (const name of await files(dir)) {
    const stored = JSON.parse(await readFile(join(dir, name), 'utf8'))
    if (!stored || stored.id !== name.slice(0, -5)) continue
    metas.push({
      id: stored.id,
      title: stored.title,
      updatedAt: stored.updatedAt,
      ...(stored.projectId ? { projectId: stored.projectId } : {}),
      ...(stored.usage ? { usage: stored.usage } : {})
    })
  }
  return metas.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** The pre-index usage history: every file parsed, records flattened and sorted. */
async function legacyUsage(dir) {
  const out = []
  for (const name of await files(dir)) {
    const stored = JSON.parse(await readFile(join(dir, name), 'utf8'))
    if (!stored || stored.id !== name.slice(0, -5)) continue
    out.push(...collectUsageRecords(stored))
  }
  return out.sort(
    (a, b) => a.at - b.at || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0)
  )
}

const history = (indexer) => indexer.load().then(({ entries }) => [...entries.values()].map(entryUsage).flat())
const order = (records) =>
  [...records].sort(
    (a, b) => a.at - b.at || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0)
  )

test('第一次启动没有索引：从会话文件建一遍，写出的索引第二次直接可用', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1', { updatedAt: 3 }))
  await put(dir, session('s2', { updatedAt: 2, projectId: 'p1' }))
  await put(dir, session('s3', { updatedAt: 1, usage: { input: 10, output: 4 } }))

  const first = new SessionIndexer(dir)
  const { entries, complete } = await first.load()
  assert.equal(complete, true)
  assert.equal(entries.size, 3)
  assert.equal(first.parses, 3)
  assert.ok(first.writeCount >= 1)
  assert.deepEqual(
    [...entries.values()].map(sessionMeta).sort((a, b) => b.updatedAt - a.updatedAt),
    await legacyList(dir)
  )

  const stored = JSON.parse(await readFile(join(dir, INDEX_FILE), 'utf8'))
  assert.equal(stored.version, INDEX_VERSION)
  assert.deepEqual(Object.keys(stored.sessions).sort(), ['s1', 's2', 's3'])
  // Compact, not pretty: this is machine-read derived data.
  assert.equal((await readFile(join(dir, INDEX_FILE), 'utf8')).includes('\n'), false)

  // A relaunch reads the index and stats the files; nothing is parsed again.
  const second = new SessionIndexer(dir)
  const again = await second.load()
  assert.equal(again.entries.size, 3)
  assert.equal(second.parses, 0)
  // Nothing drifted, so the read does not rewrite the index either.
  assert.equal(second.writeCount, 0)
  assert.deepEqual(
    [...again.entries.values()].map(sessionMeta).sort((a, b) => b.updatedAt - a.updatedAt),
    await legacyList(dir)
  )
})

test('索引损坏、版本不对或只写了一半：重建并从文件恢复，不会报错', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1'))
  await put(dir, session('s2'))

  for (const broken of ['{"version":1,"sessions":{', 'null', '{"version":0,"sessions":{}}']) {
    await writeFile(join(dir, INDEX_FILE), broken)
    const indexer = new SessionIndexer(dir)
    const { entries } = await indexer.load()
    assert.equal(entries.size, 2, broken)
    assert.equal(indexer.parses, 2, broken)
    // The broken file was replaced by a valid one.
    const stored = JSON.parse(await readFile(join(dir, INDEX_FILE), 'utf8'))
    assert.equal(stored.version, INDEX_VERSION)
    assert.deepEqual(Object.keys(stored.sessions).sort(), ['s1', 's2'])
  }
})

test('会话文件在索引背后被改动：只重读变过的那一个', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1', { title: '旧标题' }))
  await put(dir, session('s2', { title: '不动' }))
  const first = new SessionIndexer(dir)
  await first.load()
  assert.equal(first.parses, 2)

  // Simulates a crash between the session write and the index write, or a file
  // restored from a backup: same id, new bytes.
  await put(dir, session('s1', { title: '新标题', updatedAt: 1_800_000_000_000 }))

  const second = new SessionIndexer(dir)
  const { entries } = await second.load()
  assert.equal(second.parses, 1)
  assert.equal(entries.get('s1').title, '新标题')

  const third = new SessionIndexer(dir)
  await third.load()
  assert.equal(third.parses, 0)
})

test('备份文件的 mtime 更旧也会被认出来：mtime 或 size 变了就重读', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1', { title: '现在' }))
  const first = new SessionIndexer(dir)
  await first.load()

  // Same byte count, different words, and an mtime older than the index entry.
  const path = join(dir, 's1.json')
  const before = JSON.parse(await readFile(path, 'utf8'))
  before.title = '备份'
  await put(dir, before)
  const old = new Date('2020-01-01T00:00:00Z')
  await utimes(path, old, old)

  const second = new SessionIndexer(dir)
  const { entries } = await second.load()
  assert.equal(second.parses, 1)
  assert.equal(entries.get('s1').title, '备份')
  assert.equal(entries.get('s1').mtimeMs, (await stat(path)).mtimeMs)
})

test('手工加进来或删掉的会话：下一次读取就出现在列表里或消失', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1'))
  const indexer = new SessionIndexer(dir)
  await indexer.load()

  const before = indexer.parses
  await put(dir, session('s2'))
  const added = await indexer.load()
  assert.equal(added.entries.size, 2)
  // Only the new file was parsed; the one already indexed was just stat'ed.
  assert.equal(indexer.parses - before, 1)

  await rm(join(dir, 's1.json'))
  const removed = await indexer.load()
  assert.deepEqual([...removed.entries.keys()], ['s2'])
  const stored = JSON.parse(await readFile(join(dir, INDEX_FILE), 'utf8'))
  assert.deepEqual(Object.keys(stored.sessions), ['s2'])
})

test('改名的副本不是会话：跳过且不反复解析，文件变了再看一次', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1'))
  await put(dir, session('other'), 'copy.json')

  const first = new SessionIndexer(dir)
  const { entries } = await first.load()
  assert.deepEqual([...entries.keys()], ['s1'])
  assert.equal(first.parses, 2)

  // The copy is unchanged: no parse the second time.
  await first.load()
  assert.equal(first.parses, 2)

  // A changed copy is worth another look (its id still does not match).
  const copy = join(dir, 'copy.json')
  const changed = JSON.parse(await readFile(copy, 'utf8'))
  changed.title = '换了内容'
  await put(dir, changed, 'copy.json')
  await first.load()
  assert.equal(first.parses, 3)
  assert.deepEqual([...(await first.load()).entries.keys()], ['s1'])
})

test('读不了的文件：列表保留其余会话，GC 得到 null，不清空附件', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1'))
  await put(dir, session('s2'))

  // A file that was never readable and has no entry yet.
  await writeFile(join(dir, 's3.json'), '{"id":"s3",')
  const first = new SessionIndexer(dir)
  const read = await first.load()
  assert.equal(read.entries.size, 2)
  assert.equal(read.complete, false)

  // An entry that already existed keeps its facts when the file goes bad.
  const second = new SessionIndexer(dir)
  await second.load()
  await writeFile(join(dir, 's2.json'), '{"id":"s2",')
  const damaged = await second.load()
  assert.equal(damaged.complete, false)
  assert.equal(damaged.entries.get('s2').title, '会话 s2')
  assert.equal(damaged.entries.size, 2)
})

test('usage 与旧路径同值：节点级记录、重试只替换自己的节点', async (t) => {
  const dir = await workspace(t)
  await put(
    dir,
    session('s1', {
      nodes: {
        u1: { id: 'u1', role: 'user', content: '问', createdAt: 1, usage: { input: 999 } },
        a1: { id: 'a1', role: 'assistant', content: '答', createdAt: 2, usage: { input: 10, output: 4, cached: 6 } },
        a2: { id: 'a2', role: 'assistant', content: '答', createdAt: 3, usage: { input: 5, cacheWrite: 2 } },
        a3: { id: 'a3', role: 'assistant', content: '无用量', createdAt: 4 }
      }
    })
  )
  await put(dir, session('s2', { nodes: { a1: { id: 'a1', role: 'assistant', content: '旧文件', createdAt: 9, usage: { input: 1 } } } }))
  // An answer that was retried: the same node, the new attempt's usage.
  await put(dir, session('s3', { nodes: { a1: { id: 'a1', role: 'assistant', content: '重试后', createdAt: 7, usage: { input: 42, output: 7 } } } }))

  const indexer = new SessionIndexer(dir)
  await indexer.load()
  const fromIndex = order(await history(indexer))
  const fromFiles = order(await legacyUsage(dir))
  assert.deepEqual(fromIndex, fromFiles)
  // The user message's usage is not an answer.
  assert.equal(fromIndex.filter((record) => record.sessionId === 's1').length, 2)

  // A retry saves the same session again: one record for that node, not two.
  const retried = session('s3', {
    nodes: { a1: { id: 'a1', role: 'assistant', content: '第二次重试', createdAt: 8, usage: { input: 100, output: 10 } } }
  })
  await put(dir, retried)
  await indexer.saved(retried)
  const after = order(await history(indexer))
  assert.deepEqual(after, order(await legacyUsage(dir)))
  const s3 = after.filter((record) => record.sessionId === 's3')
  assert.equal(s3.length, 1)
  assert.equal(s3[0].input, 100)
})

test('旧文件没有 usage 总量或缺字段：记录照收，列表照常', async (t) => {
  const dir = await workspace(t)
  await put(
    dir,
    session('s1', {
      usage: undefined,
      nodes: {
        a1: { id: 'a1', role: 'assistant', content: '只有输入', createdAt: 5, usage: { input: 5 } },
        a2: { id: 'a2', role: 'assistant', content: '空用量', createdAt: 6, usage: {} }
      }
    })
  )
  const indexer = new SessionIndexer(dir)
  const { entries } = await indexer.load()
  const meta = sessionMeta(entries.get('s1'))
  assert.equal('usage' in meta, false)
  const records = order(await history(indexer))
  assert.deepEqual(records, order(await legacyUsage(dir)))
  assert.deepEqual(records, [{ at: 5, sessionId: 's1', input: 5 }])
})

test('附件 id 从索引取，与逐文件收集的结果一致', async (t) => {
  const dir = await workspace(t)
  const one = session('s1', { attachments: [attachment('a'), attachment('b')] })
  const two = session('s2', { attachments: [attachment('b'), attachment('c')] })
  await put(dir, one)
  await put(dir, two)

  const indexer = new SessionIndexer(dir)
  const { entries } = await indexer.load()
  const fromIndex = new Set()
  for (const entry of entries.values()) for (const id of entry.attachmentIds) fromIndex.add(id)
  const fromFiles = new Set()
  for (const value of [one, two]) for (const id of referencedAttachmentIds(value)) fromFiles.add(id)
  assert.deepEqual([...fromIndex].sort(), [...fromFiles].sort())
  assert.equal(fromIndex.size, 3)
})

test('连续两次保存同一会话：索引跟着最后一次', async (t) => {
  const dir = await workspace(t)
  const first = session('s1', { title: '第一次', updatedAt: 10 })
  await put(dir, first)
  const indexer = new SessionIndexer(dir)
  await indexer.load()
  await indexer.saved(first)

  const second = session('s1', { title: '第二次', updatedAt: 20 })
  await put(dir, second)
  await indexer.saved(second)

  const { entries } = await indexer.load()
  assert.equal(entries.size, 1)
  assert.equal(entries.get('s1').title, '第二次')
  assert.equal(entries.get('s1').updatedAt, 20)
  assert.equal(indexer.parses, 1)
})

test('删除和排队的保存：文件在谁手里，索引就跟谁', async (t) => {
  const dir = await workspace(t)
  const value = session('s1')
  await put(dir, value)
  const indexer = new SessionIndexer(dir)
  await indexer.load()

  // A save that was written first, then the delete: gone.
  await indexer.saved(value)
  await rm(join(dir, 's1.json'))
  await indexer.deleted('s1')
  assert.equal((await indexer.load()).entries.size, 0)

  // A delete whose file write had not landed yet, then the save: it exists.
  await indexer.deleted('s1') // no file, nothing to remove
  await put(dir, value)
  await indexer.saved(value)
  assert.deepEqual([...(await indexer.load()).entries.keys()], ['s1'])
})

test('不同会话同时保存都进索引，批量删除只写一次索引', async (t) => {
  const dir = await workspace(t)
  const a = session('sa')
  const b = session('sb')
  await put(dir, a)
  await put(dir, b)
  const indexer = new SessionIndexer(dir)
  await indexer.load()

  await Promise.all([indexer.saved(a), indexer.saved(b)])
  assert.deepEqual([...(await indexer.load()).entries.keys()].sort(), ['sa', 'sb'])

  await rm(join(dir, 'sa.json'))
  await rm(join(dir, 'sb.json'))
  const before = indexer.writeCount
  await indexer.deletedMany(['sa', 'sb'])
  // One index write for both files, not one per session.
  assert.equal(indexer.writeCount - before, 1)
  assert.equal((await indexer.load()).entries.size, 0)

  // A save whose file is already gone does not resurrect the entry.
  await indexer.saved(session('sc'))
  assert.equal((await indexer.load()).entries.size, 0)
})

test('索引里的坏条目被丢掉并重读文件，其余条目不用重读', async (t) => {
  const dir = await workspace(t)
  await put(dir, session('s1'))
  await put(dir, session('s2'))
  const first = new SessionIndexer(dir)
  const { entries } = await first.load()

  const stored = JSON.parse(await readFile(join(dir, INDEX_FILE), 'utf8'))
  stored.sessions.s2.usageRecords = 'junk'
  await writeFile(join(dir, INDEX_FILE), JSON.stringify(stored))
  // s2 is no longer valid, so it must be parsed again; s1 stays.
  const second = new SessionIndexer(dir)
  const read = await second.load()
  assert.equal(second.parses, 1)
  assert.deepEqual([...read.entries.keys()].sort(), ['s1', 's2'])
  assert.equal(read.entries.get('s2').title, entries.get('s2').title)
})

test('indexEntry 只读会话对象一次，不读文件', () => {
  const value = session('s1', { updatedAt: 42 })
  const entry = indexEntry(value, { mtimeMs: 1, size: 2 })
  assert.equal(entry.id, 's1')
  assert.equal(entry.updatedAt, 42)
  assert.equal(entry.mtimeMs, 1)
  assert.equal(entry.size, 2)
  assert.deepEqual(Object.keys(entry.usageRecords), ['a1'])
  assert.equal(entry.usageRecords.a1.sessionId, undefined)
  // The stored record carries no session id; reading puts the entry's back.
  assert.deepEqual(entryUsage(entry), [
    { at: 2, sessionId: 's1', model: 'gpt-5', providerId: 'openai', presetId: 'main', input: 10, output: 4, cached: 6 }
  ])
  assert.equal(readIndexFile({ version: INDEX_VERSION, sessions: { s1: entry } }).size, 1)
  assert.equal(readIndexFile({ version: INDEX_VERSION + 1, sessions: {} }), null)
})

test('文件正文会话：doc 进索引和列表，projectId 由正文派生', async (t) => {
  const dir = await workspace(t)
  const doc = { kind: 'file', projectId: 'p7', path: './notes//a.md' }
  await put(dir, { ...session('s1'), doc })
  await put(dir, session('s2', { projectId: 'p2' }))

  const indexer = new SessionIndexer(dir)
  const { entries } = await indexer.load()
  const entry = entries.get('s1')
  // The ref is carried as the reader wrote it; only the key folds the path.
  assert.deepEqual(entry.doc, doc)
  const meta = sessionMeta(entry)
  assert.deepEqual(meta.doc, doc)
  assert.equal(meta.projectId, 'p7')
  assert.equal(entries.get('s2').projectId, 'p2')

  // `indexEntry()` works from the object in hand, so a save carries both.
  const fromObject = indexEntry({ ...session('s3'), doc }, { mtimeMs: 1, size: 2 })
  assert.deepEqual(fromObject.doc, doc)
  assert.equal(fromObject.projectId, 'p7')

  // A paper has no project of its own.
  const stored = indexEntry({ ...session('s4'), doc: { kind: 'paper', paperId: 'w1' } }, {
    mtimeMs: 1,
    size: 2
  })
  assert.deepEqual(sessionMeta(stored).doc, { kind: 'paper', paperId: 'w1' })
  assert.equal(stored.projectId, undefined)
})

test('索引里的坏 doc 单独丢掉：其余字段还在，文件不重读', async (t) => {
  const dir = await workspace(t)
  await put(dir, { ...session('s1'), doc: { kind: 'file', projectId: 'p1', path: 'a.md' } })
  await put(dir, session('s2'))
  const first = new SessionIndexer(dir)
  await first.load()

  const stored = JSON.parse(await readFile(join(dir, INDEX_FILE), 'utf8'))
  stored.sessions.s1.doc = { kind: 'file', projectId: 'p1' } // no path
  stored.sessions.s2.doc = { kind: 'page', page: 3 } // a kind this build cannot read
  await writeFile(join(dir, INDEX_FILE), JSON.stringify(stored))

  const second = new SessionIndexer(dir)
  const { entries } = await second.load()
  // The rows themselves are still valid, so nothing is parsed again.
  assert.equal(second.parses, 0)
  assert.equal(entries.get('s1').doc, undefined)
  assert.equal('doc' in sessionMeta(entries.get('s1')), false)
  // The rest of the row is untouched.
  assert.equal(entries.get('s1').title, '会话 s1')
  assert.equal(entries.get('s1').projectId, 'p1')
  assert.deepEqual(Object.keys(entries.get('s1').usageRecords), ['a1'])
  assert.equal('doc' in sessionMeta(entries.get('s2')), false)
})

test('旧版本索引整份丢弃：重建后 doc 从会话文件里回来', async (t) => {
  const dir = await workspace(t)
  const doc = { kind: 'file', projectId: 'p1', path: 'notes/a.md' }
  await put(dir, { ...session('s1'), doc })
  const info = await stat(join(dir, 's1.json'))
  // A row as version 1 wrote it: every fact but the doc, and its mtime and
  // size match the file exactly — the shape that would never be parsed again.
  const old = indexEntry({ ...session('s1'), doc }, { mtimeMs: info.mtimeMs, size: info.size })
  delete old.doc
  delete old.projectId
  await writeFile(
    join(dir, INDEX_FILE),
    JSON.stringify({ version: INDEX_VERSION, sessions: { s1: old } })
  )

  const same = new SessionIndexer(dir)
  const kept = await same.load()
  assert.equal(same.parses, 0)
  assert.equal(kept.entries.get('s1').doc, undefined)

  // The same row under the old version number: the whole file is rebuilt.
  await writeFile(join(dir, INDEX_FILE), JSON.stringify({ version: 1, sessions: { s1: old } }))
  const rebuilt = new SessionIndexer(dir)
  const { entries } = await rebuilt.load()
  assert.equal(rebuilt.parses, 1)
  assert.deepEqual(entries.get('s1').doc, doc)
  assert.equal(sessionMeta(entries.get('s1')).projectId, 'p1')
  const stored = JSON.parse(await readFile(join(dir, INDEX_FILE), 'utf8'))
  assert.equal(stored.version, INDEX_VERSION)
  assert.deepEqual(stored.sessions.s1.doc, doc)
})

test('删掉项目时：文件正文会话按正文所在的项目被选中', async (t) => {
  const dir = await workspace(t)
  // What `project:remove` sees: listSessions() is the index mapped through
  // sessionMeta(), then filtered by `meta.projectId === id`.
  await put(dir, { ...session('plain'), projectId: 'p1' })
  await put(dir, { ...session('doc'), doc: { kind: 'file', projectId: 'p1', path: 'a.md' } })
  await put(dir, { ...session('elsewhere'), doc: { kind: 'file', projectId: 'p2', path: 'b.md' } })
  await put(dir, { ...session('paper'), doc: { kind: 'paper', paperId: 'w1' } })

  const indexer = new SessionIndexer(dir)
  const { entries } = await indexer.load()
  const doomed = [...entries.values()]
    .map(sessionMeta)
    .filter((meta) => meta.projectId === 'p1')
    .map((meta) => meta.id)
    .sort()
  assert.deepEqual(doomed, ['doc', 'plain'])
})
