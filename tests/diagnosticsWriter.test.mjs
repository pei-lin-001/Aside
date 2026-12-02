import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { DIAG_THRESHOLDS } from '../src/shared/debug.ts'
import { createDiagWriter, dayFile, planRotation } from '../src/main/diagnostics/writer.ts'

/**
 * The file side of the diagnostics log: one file a day, the folder kept under
 * the cap by deleting its oldest days, and a write path that never throws.
 *
 * Rotation is decided by pure arithmetic so it can be checked without writing
 * megabytes; the cap the app actually runs with is `DIAG_THRESHOLDS.maxTotalMb`
 * and the disk test below runs at a small cap of its own, which is the same
 * code path with fewer bytes.
 */

const DAY = 24 * 60 * 60 * 1000
/** 2026-12-02 12:00 local, a fixed point so a file name is a fact. */
const START = new Date(2026, 11, 2, 12, 0, 0).getTime()

function at(days) {
  return START + days * DAY
}

test('一天一个文件，按本地日期', () => {
  assert.equal(dayFile(START), '2026-12-02.jsonl')
  assert.equal(dayFile(at(1)), '2026-12-03.jsonl')
  // A rollover at midnight is the next day, not one file every 24 hours.
  assert.equal(dayFile(new Date(2026, 11, 3, 0, 0, 1).getTime()), '2026-12-03.jsonl')
})

test('超了上限就删最旧的一天，今天的永远不删', () => {
  const files = [
    { name: '2026-12-01.jsonl', size: 8 },
    { name: '2026-12-02.jsonl', size: 8 },
    { name: '2026-12-03.jsonl', size: 8 },
    { name: 'not-ours.txt', size: 1_000_000 }
  ]
  assert.deepEqual(planRotation(files, 24, '2026-12-03.jsonl'), [])
  assert.deepEqual(planRotation(files, 16, '2026-12-03.jsonl'), ['2026-12-01.jsonl'])
  assert.deepEqual(planRotation(files, 8, '2026-12-03.jsonl'), [
    '2026-12-01.jsonl',
    '2026-12-02.jsonl'
  ])
  // The file being written is never the one deleted, even when it alone is over.
  assert.deepEqual(planRotation(files, 1, '2026-12-03.jsonl'), [
    '2026-12-01.jsonl',
    '2026-12-02.jsonl'
  ])
  // Files this writer does not own are not touched, however big they are.
  assert.equal(
    planRotation(files, 24, '2026-12-03.jsonl').includes('not-ours.txt'),
    false
  )
})

test('20MB 上限：一整个目录的 1MB 天文件，删到上限以内', () => {
  const cap = DIAG_THRESHOLDS.maxTotalMb
  assert.equal(cap, 20)
  const files = []
  for (let day = 0; day < 25; day += 1)
    files.push({ name: `2026-11-${String(day + 1).padStart(2, '0')}.jsonl`, size: 1024 * 1024 })
  const doomed = planRotation(files, cap * 1024 * 1024, files.at(-1).name)
  assert.equal(doomed.length, 5, `删了 ${doomed.length} 个`)
  // Oldest first, so what remains is the most recent history.
  assert.deepEqual(doomed, files.slice(0, 5).map((file) => file.name))
  const kept = files.filter((file) => !doomed.includes(file.name))
  assert.ok(kept.length === 20)
})

test('写盘：缓冲、按天分文件，flush 之后每一行都是 JSON', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diag-write-'))
  try {
    let clock = at(0)
    const writer = createDiagWriter({ dir, flushDelayMs: 0, rotateEveryMs: 0, now: () => clock })
    writer.append({ t: clock, v: 1, kind: 'startup', ms: 812 })
    writer.append({ t: clock, v: 1, kind: 'startup', ms: 813 })
    clock = at(1)
    writer.append({ t: clock, v: 1, kind: 'startup', ms: 814 })
    await writer.flush()

    const names = (await readdir(dir)).sort()
    assert.deepEqual(names, ['2026-12-02.jsonl', '2026-12-03.jsonl'])
    // Yesterday's two entries stayed in yesterday's file.
    const first = (await readFile(join(dir, names[0]), 'utf8')).trim().split('\n')
    assert.equal(first.length, 2)
    assert.deepEqual(first.map((line) => JSON.parse(line).ms), [812, 813])
    const second = (await readFile(join(dir, names[1]), 'utf8')).trim().split('\n')
    assert.equal(second.length, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('文件夹超过上限时真的删文件，留下的总量在线上限以内', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diag-rotate-'))
  try {
    let clock = at(0)
    // A 50 KB cap and 1 KB entries: the mechanism is the app's, only smaller.
    const writer = createDiagWriter({
      dir,
      maxTotalMb: 0.05,
      flushDelayMs: 0,
      rotateEveryMs: 0,
      now: () => clock
    })
    const padded = 'x'.repeat(1024)
    for (let day = 0; day < 6; day += 1) {
      clock = at(day)
      for (let i = 0; i < 20; i += 1) writer.append({ t: clock, v: 1, kind: 'startup', ms: i, pad: padded })
      await writer.flush()
    }
    const names = (await readdir(dir)).filter((name) => name.endsWith('.jsonl')).sort()
    let total = 0
    for (const name of names) total += (await stat(join(dir, name))).size
    assert.ok(
      total <= 0.05 * 1024 * 1024 + 1024,
      `${names.length} 个文件，共 ${Math.round(total / 1024)} KB`
    )
    // The newest day is still there, and the oldest days are gone.
    assert.ok(names.includes('2026-12-07.jsonl'), names.join('、'))
    assert.equal(names.includes('2026-12-02.jsonl'), false, names.join('、'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('文件夹里别的东西不会被删', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diag-foreign-'))
  try {
    await writeFile(join(dir, 'notes.txt'), 'x'.repeat(4096))
    const writer = createDiagWriter({ dir, maxTotalMb: 0.001, flushDelayMs: 0, rotateEveryMs: 0, now: () => at(0) })
    writer.append({ t: at(0), v: 1, kind: 'startup', ms: 1, pad: 'x'.repeat(4096) })
    await writer.flush()
    assert.deepEqual((await readdir(dir)).sort(), ['2026-12-02.jsonl', 'notes.txt'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('退出前的 flushSync 把缓冲区写下去', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diag-sync-'))
  try {
    // A long delay: nothing reaches the disk unless the quit path writes it.
    const writer = createDiagWriter({ dir, flushDelayMs: 10_000, now: () => at(0) })
    writer.append({ t: at(0), v: 1, kind: 'startup', ms: 5 })
    writer.flushSync()
    const text = await readFile(join(dir, '2026-12-02.jsonl'), 'utf8')
    assert.equal(JSON.parse(text.trim()).ms, 5)
    await writer.flush()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('写不进去也不抛：目录被占成一个文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diag-broken-'))
  try {
    // The log's own folder cannot be created: the app must not notice.
    const blocked = join(dir, 'diagnostics')
    await writeFile(blocked, 'not a folder')
    const writer = createDiagWriter({ dir: join(blocked, 'inner'), flushDelayMs: 0 })
    writer.append({ t: Date.now(), v: 1, kind: 'startup', ms: 5 })
    await writer.flush()
    writer.flushSync()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
