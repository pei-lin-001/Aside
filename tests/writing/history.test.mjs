import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import test from 'node:test'

import {
  listSnapshots,
  pruneSnapshots,
  readSnapshot,
  takeSnapshot
} from '../../src/main/writing/history/index.ts'
import { parseManuscript } from '../../src/shared/writing/schema/json.ts'

const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'aside-history-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

function docJson(texts) {
  return {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: texts.map((text) => ({
      type: 'paragraph',
      content: text ? [{ type: 'text', text }] : []
    }))
  }
}

function manuscript(texts) {
  return parseManuscript({ schemaVersion: 1, doc: docJson(texts) }, [])
}

/** A snapshot written directly, with a time that `now`-based tests can control. */
async function writeFake(draftDir, at, reason, text = '文本') {
  const id = `${at.toISOString().replace(/:/g, '-')}-${reason}`
  const payload = {
    version: 1,
    at: at.toISOString(),
    reason,
    manuscript: { schemaVersion: 1, doc: docJson([text]) },
    references: []
  }
  const dir = join(draftDir, '.history')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${id}.json.gz`), gzipSync(Buffer.from(JSON.stringify(payload))))
  return id
}

function ago(now, ms) {
  return new Date(now.getTime() - ms)
}

// ---------------------------------------------------------------------------
// Writing and reading
// ---------------------------------------------------------------------------

test('a snapshot round-trips the manuscript, references, reason and words', async (t) => {
  const dir = await workspace(t)
  const references = [{ id: 'li2020', type: 'article-journal', title: '面向长文档的增量排版方法' }]
  const source = manuscript(['第一段', '第二段'])

  const meta = await takeSnapshot(dir, { manuscript: source, references }, 'manual')
  assert.ok(meta)
  assert.equal(meta.reason, 'manual')
  assert.equal(meta.words, 6)
  assert.match(meta.id, /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-manual$/)
  assert.equal(meta.id, `${meta.at.replace(/:/g, '-')}-manual`)

  const file = join(dir, '.history', `${meta.id}.json.gz`)
  const payload = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'))
  assert.equal(payload.version, 1)
  assert.equal(payload.at, meta.at)
  assert.equal(payload.reason, 'manual')
  assert.equal(payload.manuscript.schemaVersion, 1)
  assert.deepEqual(payload.references, references)

  assert.deepEqual(await listSnapshots(dir), [meta])

  const read = await readSnapshot(dir, meta.id)
  assert.deepEqual(read.manuscript.doc.toJSON(), source.doc.toJSON())
  assert.deepEqual(read.references, references)
  assert.deepEqual(read.manuscript.references, references)
})

test('the same content is not written twice, even when reference keys are reordered', async (t) => {
  const dir = await workspace(t)
  const first = await takeSnapshot(
    dir,
    {
      manuscript: manuscript(['同一段']),
      references: [{ id: 'a', type: 'book', title: 'T' }]
    },
    'auto'
  )
  assert.ok(first)

  const same = await takeSnapshot(
    dir,
    {
      manuscript: manuscript(['同一段']),
      references: [{ title: 'T', type: 'book', id: 'a' }]
    },
    'manual'
  )
  assert.equal(same, null)
  assert.equal((await listSnapshots(dir)).length, 1)

  const changed = await takeSnapshot(dir, { manuscript: manuscript(['改过的段']), references: [] }, 'auto')
  assert.ok(changed)
  assert.equal((await listSnapshots(dir)).length, 2)
})

test('an absent history folder lists empty and prunes nothing', async (t) => {
  const dir = await workspace(t)
  assert.deepEqual(await listSnapshots(dir), [])
  assert.equal(await pruneSnapshots(dir), 0)
})

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

test('a path-like id is refused with a Chinese error; a missing one says so', async (t) => {
  const dir = await workspace(t)
  for (const id of ['', '.', '..', '../x', 'a/b', 'a\\b', '.hidden']) {
    await assert.rejects(readSnapshot(dir, id), /无效的快照编号/)
  }
  await assert.rejects(readSnapshot(dir, 'missing'), /快照不存在/)
})

test('corrupt snapshots are skipped by list and refused by read; a good one still lists', async (t) => {
  const dir = await workspace(t)
  const history = join(dir, '.history')
  await mkdir(history, { recursive: true })
  await writeFile(join(history, 'broken.json.gz'), 'not gzip at all')
  await writeFile(join(history, 'bad.json.gz'), gzipSync(Buffer.from('{"version":1')))
  await writeFile(join(history, 'foreign.json.gz'), gzipSync(Buffer.from(JSON.stringify({ hello: 'world' }))))

  const good = await writeFake(dir, new Date('2026-02-01T00:00:00Z'), 'manual', '好的快照')
  const older = await writeFake(dir, new Date('2026-01-01T00:00:00Z'), 'manual', '更早的快照')

  const list = await listSnapshots(dir)
  assert.deepEqual(list.map((item) => item.id), [good, older])
  await assert.rejects(readSnapshot(dir, 'broken'), /快照已损坏/)
  await assert.rejects(readSnapshot(dir, 'bad'), /快照已损坏/)
  await assert.rejects(readSnapshot(dir, 'foreign'), /快照已损坏/)
  assert.equal(await pruneSnapshots(dir), 0)
})

test('a snapshot whose document is not a valid manuscript is refused by read', async (t) => {
  const dir = await workspace(t)
  const history = join(dir, '.history')
  await mkdir(history, { recursive: true })
  const at = new Date('2026-03-01T00:00:00Z').toISOString()
  const id = `${at.replace(/:/g, '-')}-manual`
  await writeFile(
    join(history, `${id}.json.gz`),
    gzipSync(
      Buffer.from(
        JSON.stringify({
          version: 1,
          at,
          reason: 'manual',
          manuscript: { schemaVersion: 1, doc: { type: 'doc', content: [{ type: 'unknown' }] } },
          references: []
        })
      )
    )
  )
  await assert.rejects(readSnapshot(dir, id), /快照已损坏/)
})

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

test('prune keeps non-auto, recent autos, one per day and one per week', async (t) => {
  const dir = await workspace(t)
  const now = new Date('2026-11-30T12:00:00.000Z')
  const keep = [
    await writeFake(dir, ago(now, 1 * MINUTE), 'auto', '最近一'),
    await writeFake(dir, ago(now, 2 * 60 * MINUTE), 'auto', '最近二'),
    await writeFake(dir, new Date('2026-11-28T20:00:00Z'), 'auto', '当天最后'),
    await writeFake(dir, new Date('2026-10-21T12:00:00Z'), 'auto', '本周最后'),
    await writeFake(dir, new Date('2026-10-01T12:00:00Z'), 'auto', '上一周'),
    await writeFake(dir, new Date('2026-05-14T12:00:00Z'), 'manual', '手动'),
    await writeFake(dir, new Date('2026-05-14T13:00:00Z'), 'before-restore', '恢复前')
  ]
  const drop = [
    await writeFake(dir, new Date('2026-11-28T08:00:00Z'), 'auto', '当天更早一'),
    await writeFake(dir, new Date('2026-11-28T12:00:00Z'), 'auto', '当天更早二'),
    // Same ISO week as 2026-10-21 (Mon 19 Oct – Sun 25 Oct).
    await writeFake(dir, new Date('2026-10-20T12:00:00Z'), 'auto', '同周更早')
  ]

  assert.equal(await pruneSnapshots(dir, now), 3)
  const ids = new Set((await listSnapshots(dir)).map((item) => item.id))
  for (const id of keep) assert.ok(ids.has(id), `kept ${id}`)
  for (const id of drop) assert.equal(ids.has(id), false, `deleted ${id}`)
})

test('at most 200 auto snapshots survive; non-auto are not part of the cap', async (t) => {
  const dir = await workspace(t)
  const now = new Date('2026-11-30T12:00:00.000Z')
  const autos = []
  for (let i = 0; i < 210; i += 1) {
    autos.push(await writeFake(dir, ago(now, i * 1000), 'auto', `段落 ${i}`))
  }
  const manuals = []
  for (let i = 0; i < 3; i += 1) {
    manuals.push(await writeFake(dir, ago(now, (100 + i) * DAY), 'manual', `手册 ${i}`))
  }

  assert.equal(await pruneSnapshots(dir, now), 10)
  const ids = new Set((await listSnapshots(dir)).map((item) => item.id))
  assert.equal(ids.size, 203)
  assert.ok(ids.has(autos[0]))
  assert.ok(ids.has(autos[199]))
  assert.equal(ids.has(autos[200]), false)
  assert.equal(ids.has(autos[209]), false)
  for (const id of manuals) assert.ok(ids.has(id))
})

test('takeSnapshot runs prune after writing', async (t) => {
  const dir = await workspace(t)
  const now = new Date()
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 2, 8))
  const earlier = [
    await writeFake(dir, day, 'auto', '两天前早上'),
    await writeFake(dir, new Date(day.getTime() + 4 * 60 * MINUTE), 'auto', '两天前中午')
  ]
  const latest = await writeFake(dir, new Date(day.getTime() + 12 * 60 * MINUTE), 'auto', '两天前晚上')

  const meta = await takeSnapshot(dir, { manuscript: manuscript(['新内容']), references: [] }, 'manual')
  assert.ok(meta)

  const ids = new Set((await listSnapshots(dir)).map((item) => item.id))
  assert.ok(ids.has(meta.id))
  assert.ok(ids.has(latest))
  for (const id of earlier) assert.equal(ids.has(id), false)
  assert.equal(ids.size, 2)
})

// ---------------------------------------------------------------------------
// Concurrency and counting
// ---------------------------------------------------------------------------

test('two concurrent writes of the same content yield one complete snapshot', async (t) => {
  const dir = await workspace(t)
  const data = { manuscript: manuscript(['并发写入']), references: [] }
  const results = await Promise.all([
    takeSnapshot(dir, data, 'manual'),
    takeSnapshot(dir, data, 'manual')
  ])
  assert.equal(results.filter((item) => item !== null).length, 1)
  assert.equal(results.filter((item) => item === null).length, 1)

  const list = await listSnapshots(dir)
  assert.equal(list.length, 1)
  const read = await readSnapshot(dir, list[0].id)
  assert.deepEqual(read.manuscript.doc.toJSON(), data.manuscript.doc.toJSON())

  const names = await readdir(join(dir, '.history'))
  assert.deepEqual(names.filter((name) => name.endsWith('.tmp')), [])
  for (const name of names.filter((name) => name.endsWith('.json.gz'))) {
    JSON.parse(gunzipSync(await readFile(join(dir, '.history', name))).toString('utf8'))
  }
})

test('two concurrent writes of different content both survive and read back', async (t) => {
  const dir = await workspace(t)
  const results = await Promise.all([
    takeSnapshot(dir, { manuscript: manuscript(['第一版']), references: [] }, 'manual'),
    takeSnapshot(dir, { manuscript: manuscript(['第二版']), references: [] }, 'manual')
  ])
  assert.equal(results.filter((item) => item !== null).length, 2)
  assert.notEqual(results[0].id, results[1].id)

  const list = await listSnapshots(dir)
  assert.equal(list.length, 2)
  for (const meta of list) {
    const read = await readSnapshot(dir, meta.id)
    assert.equal(read.manuscript.doc.textContent, meta.id === results[0].id ? '第一版' : '第二版')
  }
})

test('words counts Chinese by character, Western text by word, full-width punctuation as a character (Word 字数)', async (t) => {
  const dir = await workspace(t)
  const chinese = await takeSnapshot(dir, { manuscript: manuscript(['你好世界']), references: [] }, 'manual')
  assert.equal(chinese.words, 4)

  const western = await takeSnapshot(
    dir,
    { manuscript: manuscript(['hello brave new world']), references: [] },
    'manual'
  )
  assert.equal(western.words, 4)

  const mixed = await takeSnapshot(
    dir,
    { manuscript: manuscript(['你好 world 2026，。']), references: [] },
    'manual'
  )
  // 你 好 world 2026 ， 。 — Word counts full-width punctuation as 中文字符.
  assert.equal(mixed.words, 6)
})

test('a word split by a mark is still one word', async (t) => {
  const dir = await workspace(t)
  const marked = parseManuscript(
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'hel' },
              { type: 'text', text: 'lo', marks: [{ type: 'strong' }] }
            ]
          }
        ]
      }
    },
    []
  )
  const meta = await takeSnapshot(dir, { manuscript: marked, references: [] }, 'manual')
  assert.equal(meta.words, 1)
})
