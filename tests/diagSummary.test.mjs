import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { BUDGET_MS } from '../src/shared/debug.ts'
import {
  createSummary,
  diagDirFor,
  formatSummary,
  parseSince,
  percentile,
  summarizeDir,
  userDataDirFor
} from '../src/main/diagnostics/summary.ts'

/**
 * The summary `pnpm diag` prints (docs/plan/debug-harness.md §D, S6).
 *
 * Two things are checked and they are different kinds of thing:
 *
 * - the numbers, against a log written by hand where every count and every
 *   percentile can be worked out on paper — a summary that is off by a group is
 *   worse than no summary, because the reader trusts it;
 * - the time, over the log's own size cap: 20 MB in `BUDGET_MS.diagSummary`
 *   (3 s), because a check that is too slow gets skipped, and a skipped check is
 *   no check. The 20 MB file is generated in `os.tmpdir()`, never read from the
 *   reader's folder.
 */

const DAY = (t) => {
  const at = new Date(t)
  const pad = (value) => String(value).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}.jsonl`
}

const T0 = Date.UTC(2026, 11, 2, 9, 0, 0)
const line = (t, entry) => `${JSON.stringify({ t, v: 1, ...entry })}\n`

/**
 * One handcrafted day. Every number the summary reports is decided here:
 * 20 IPC calls on one channel (p50 and p90 of 20 values), 6 long tasks over two
 * places, 5 stream attempts of which 1 fails, 3 saves of which 1 fails.
 */
const HANDMADE = [
  line(T0, { kind: 'startup', ms: 2000 }),
  line(T0 + 1, { kind: 'startup', ms: 2400 }),
  // Three errors, two of them the same pair (name + message).
  line(T0 + 10, {
    kind: 'error',
    process: 'renderer',
    name: 'TypeError',
    message: "Cannot read properties of undefined (reading 'x')",
    place: 'manuscript'
  }),
  line(T0 + 20, {
    kind: 'error',
    process: 'renderer',
    name: 'TypeError',
    message: "Cannot read properties of undefined (reading 'x')",
    place: 'manuscript'
  }),
  line(T0 + 30, { kind: 'error', process: 'main', name: 'Error', message: 'ENOENT', place: 'library' }),
  // 20 saves: 300, 320, … 680 ms; the 7th, 14th and 20th failed.
  ...Array.from({ length: 20 }, (_, index) =>
    line(T0 + 100 + index, {
      kind: 'ipc',
      channel: 'writing:save',
      ms: 300 + index * 20,
      ok: index !== 6 && index !== 13 && index !== 19
    })
  ),
  line(T0 + 200, { kind: 'ipc', channel: 'doc:read', ms: 210, ok: true }),
  line(T0 + 201, { kind: 'ipc', channel: 'doc:read', ms: 250, ok: true }),
  // 6 long tasks: 60 and 80 (bucket 1), 120 and 180 (bucket 2), 300 and 400 (3).
  ...[60, 80, 120, 180, 300, 400].map((ms, index) =>
    line(T0 + 300 + index, { kind: 'longtask', ms, place: index < 4 ? 'conversation' : 'manuscript' })
  ),
  // 4 streams that end, 1 that fails: 20% failure.
  ...[0, 1, 2, 3].flatMap((index) => [
    line(T0 + 400 + index * 10, { kind: 'stream', model: 'm-1', phase: 'start' }),
    line(T0 + 400 + index * 10 + 1, { kind: 'stream', model: 'm-1', phase: 'first', ms: 400 + index * 100 }),
    line(T0 + 400 + index * 10 + 2, { kind: 'stream', model: 'm-1', phase: 'end', ms: 1000 + index * 200 })
  ]),
  line(T0 + 500, { kind: 'stream', model: 'm-1', phase: 'start' }),
  line(T0 + 501, { kind: 'stream', model: 'm-1', phase: 'error', ms: 900, error: 'HTTP 500' }),
  // Saves and exports: 3 saves (100/200/300, the last failed), 1 export.
  line(T0 + 600, { kind: 'save', ms: 100, ok: true }),
  line(T0 + 601, { kind: 'save', ms: 200, ok: true }),
  line(T0 + 602, { kind: 'save', ms: 300, ok: false }),
  line(T0 + 603, { kind: 'export', ms: 900, ok: true, format: 'docx' }),
  line(T0 + 700, { kind: 'memory', process: 'main', rssMb: 200, heapMb: 80 }),
  line(T0 + 701, { kind: 'memory', process: 'main', rssMb: 240, heapMb: 60 }),
  line(T0 + 702, { kind: 'memory', process: 'renderer', rssMb: 400, heapMb: 150 })
].join('')

const summaryOf = (text, options) => {
  const summary = createSummary(options)
  for (const one of text.split('\n')) summary.addLine(one)
  return summary.finish([{ name: DAY(T0), bytes: text.length }])
}

test('汇总：错误按 名字+消息 分组，首次/末次时间与所在地点', () => {
  const data = summaryOf(HANDMADE)
  assert.equal(data.entries, 54)
  assert.equal(data.skipped, 0)
  assert.deepEqual(data.span, { from: T0, to: T0 + 702 })
  // Two groups, the repeated one first.
  assert.equal(data.errors.length, 2)
  const [repeated, once] = data.errors
  assert.equal(repeated.name, 'TypeError')
  assert.equal(repeated.count, 2)
  assert.equal(repeated.first, T0 + 10)
  assert.equal(repeated.last, T0 + 20)
  assert.deepEqual(repeated.places, ['manuscript'])
  assert.equal(once.name, 'Error')
  assert.equal(once.message, 'ENOENT')
  assert.equal(once.count, 1)
  assert.deepEqual(once.processes, ['main'])
  assert.deepEqual(once.places, ['library'])
})

test('汇总：IPC 最慢的通道，次数、p50、p90、最大', () => {
  const data = summaryOf(HANDMADE)
  assert.equal(data.ipc.calls, 22)
  assert.equal(data.ipc.failed, 3)
  // Sorted by p90: writing:save (680) first, doc:read (250) after it.
  const [save, read] = data.ipc.channels
  assert.equal(save.channel, 'writing:save')
  assert.equal(save.n, 20)
  assert.equal(save.failed, 3)
  // 300…680 step 20: the 10th is 480, the 18th is 640.
  assert.equal(save.p50, 480)
  assert.equal(save.p90, 640)
  assert.equal(save.max, 680)
  assert.equal(read.channel, 'doc:read')
  assert.equal(read.p50, 210)
  assert.equal(read.max, 250)
})

test('汇总：长任务按 50–100 / 100–250 / 250+ 分档，并按地方分组', () => {
  const data = summaryOf(HANDMADE)
  assert.equal(data.longTasks.total, 6)
  assert.deepEqual(data.longTasks.buckets, [2, 2, 2])
  assert.deepEqual(
    data.longTasks.places.map((place) => [place.place, place.counts, place.total]),
    [
      ['conversation', [2, 2, 0], 4],
      ['manuscript', [0, 0, 2], 2]
    ]
  )
})

test('汇总：每个模型的次数、失败率、首字与总时长分位', () => {
  const data = summaryOf(HANDMADE)
  assert.equal(data.streams.length, 1)
  const model = data.streams[0]
  assert.equal(model.model, 'm-1')
  assert.equal(model.attempts, 5)
  assert.equal(model.failures, 1)
  // First tokens 400/500/600/700: p50 is the 2nd, p90 the 4th.
  assert.deepEqual(model.firstToken, { n: 4, p50: 500, p90: 700, max: 700 })
  // Totals 1000/1200/1400/1600 plus the failed 900.
  assert.deepEqual(model.total, { n: 5, p50: 1200, p90: 1600, max: 1600 })
})

test('汇总：保存与导出、内存峰值、启动分位', () => {
  const data = summaryOf(HANDMADE)
  assert.deepEqual(data.writes.save, { count: 3, failed: 1, p90: 300, max: 300 })
  assert.deepEqual(data.writes.export, { count: 1, failed: 0, p90: 900, max: 900 })
  // The peak per process, not the last sample: a reader's question is "how big
  // did it get".
  assert.deepEqual(data.memory, [
    { process: 'main', samples: 2, rssMaxMb: 240, heapMaxMb: 80, rssLastMb: 240 },
    { process: 'renderer', samples: 1, rssMaxMb: 400, heapMaxMb: 150, rssLastMb: 400 }
  ])
  assert.deepEqual(data.startup, { n: 2, p50: 2000, p90: 2400, max: 2400 })
})

test('汇总：--since 只留之后的记录，坏行只计数不中断', () => {
  const data = summaryOf(HANDMADE, { since: T0 + 600 })
  assert.ok(data.entries < 10, `留下的记录：${data.entries}`)
  assert.equal(data.span.from, T0 + 600)
  assert.equal(data.counts.startup, 0)
  assert.equal(data.counts.save, 3)
  assert.equal(data.writes.save.count, 3)

  const broken = summaryOf(
    `${line(T0, { kind: 'startup', ms: 1000 })}{"t": 1, "v": 1, "kind": "error"}\nnot json\n\n{"t": 2}`
  )
  // Two lines are not JSON at all, and one object names no kind: counted as
  // skipped, and never folded into a count. A line with a kind this log has but
  // no fields is still that line — `validate.ts` never writes one, and dropping
  // it would make the total disagree with what the file holds.
  assert.equal(broken.entries, 2)
  assert.equal(broken.skipped, 2)
  assert.equal(broken.startup.n, 1)
  assert.equal(broken.counts.error, 1)
  assert.equal(broken.errors[0].message, '')
})

test('汇总：分位取实际发生的值（最近秩），空集不报 0 分位为真数据', () => {
  assert.equal(percentile([], 50), 0)
  assert.equal(percentile([10], 90), 10)
  assert.equal(percentile([10, 20], 50), 10)
  // 10 values: p90 is the 9th, never an interpolation of the last two.
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9)
  const empty = summaryOf('')
  assert.equal(empty.entries, 0)
  assert.equal(empty.startup.n, 0)
  assert.deepEqual(empty.span, { from: null, to: null })
})

test('--since 读时间：2h / 1d / 90m / ISO，读不懂的返回 undefined', () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0)
  assert.equal(parseSince(undefined, now), null)
  assert.equal(parseSince('2h', now), now - 7_200_000)
  assert.equal(parseSince('1d', now), now - 86_400_000)
  assert.equal(parseSince('90m', now), now - 5_400_000)
  assert.equal(parseSince('30s', now), now - 30_000)
  assert.equal(parseSince('2026-12-02T10:00:00Z', now), Date.UTC(2026, 11, 2, 10, 0, 0))
  assert.equal(parseSince('昨天', now), undefined)
  assert.equal(parseSince('', now), undefined)
})

test('日志目录按 Electron 的 userData 规则解析（三个平台）', () => {
  assert.equal(
    userDataDirFor({ platform: 'darwin', env: {}, home: '/home/reader' }),
    join('/home/reader', 'Library', 'Application Support', 'study-chat')
  )
  assert.equal(
    userDataDirFor({ platform: 'linux', env: { XDG_CONFIG_HOME: '/home/reader/.config' }, home: '/home/reader' }),
    '/home/reader/.config/study-chat'
  )
  assert.equal(
    userDataDirFor({ platform: 'linux', env: {}, home: '/home/reader' }),
    '/home/reader/.config/study-chat'
  )
  assert.equal(
    userDataDirFor({ platform: 'win32', env: { APPDATA: 'C:\\Users\\reader\\AppData\\Roaming' }, home: 'C:\\Users\\reader' }),
    join('C:\\Users\\reader\\AppData\\Roaming', 'study-chat')
  )
  assert.equal(
    diagDirFor('darwin', {}).endsWith(join('study-chat', 'diagnostics')),
    true
  )
})

test('文本输出：分节齐全，空的地方写「无」而不是消失', () => {
  const text = formatSummary(summaryOf(HANDMADE), { overBudgetMs: 20 })
  const headings = ['目录', '文件', '时间', '分布', '错误', 'IPC', '长任务', '流式', '保存', '导出', '内存', '启动', '用时']
  const rows = text.split('\n')
  for (const heading of headings) {
    assert.ok(
      rows.some((row) => row.startsWith(heading)),
      `${heading} 一节没有出现：\n${text}`
    )
  }
  assert.match(text, /20 次 · 失败 3 · p50 480ms · p90 640ms/)
  assert.match(text, /5 次 · 失败 1（20%）/)
  assert.match(text, /用时  20ms/)

  const empty = formatSummary(summaryOf(''), { overBudgetMs: 20 })
  assert.match(empty, /（无）/)
  assert.match(empty, /启动  0 次/)
})

/** A log that is the size the app caps its folder at, whatever the entry mix. */
async function writeBigLog(dir, targetBytes) {
  const days = 4
  const perDay = Math.ceil(targetBytes / days)
  const templates = [
    (t) => line(t, { kind: 'ipc', channel: 'chat:send', ms: 210 + (t % 90), ok: true }),
    (t) => line(t, { kind: 'longtask', ms: 55 + (t % 300), place: 'conversation' }),
    (t) => line(t, { kind: 'error', process: 'renderer', name: 'TypeError', message: `boom ${t % 7}`, place: 'paper' }),
    (t) => line(t, { kind: 'stream', model: `model-${t % 3}`, phase: 'first', ms: 400 + (t % 500) }),
    (t) => line(t, { kind: 'memory', process: 'renderer', rssMb: 300 + (t % 200), heapMb: 120 })
  ]
  const names = []
  for (let day = 0; day < days; day++) {
    const at = T0 + day * 86_400_000
    const name = DAY(at)
    names.push(name)
    const stream = createWriteStream(join(dir, name))
    let written = 0
    let index = 0
    // Batched: the file is the point, not the syscalls that made it.
    let chunk = ''
    while (written < perDay) {
      const t = at + index
      const text = templates[index % templates.length](t)
      chunk += text
      written += Buffer.byteLength(text)
      index += 1
      if (chunk.length > 64 * 1024) {
        stream.write(chunk)
        chunk = ''
      }
    }
    if (chunk) stream.write(chunk)
    await new Promise((resolve, reject) => {
      stream.end((error) => (error ? reject(error) : resolve()))
    })
  }
  return names
}

test(`汇总 20MB 日志在 ${BUDGET_MS.diagSummary}ms 预算内`, { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aside-diag-20mb-'))
  try {
    const names = await writeBigLog(dir, 20 * 1024 * 1024)
    // The file that is measured is the file the budget is about.
    const { stat } = await import('node:fs/promises')
    let bytes = 0
    for (const name of names) bytes += (await stat(join(dir, name))).size
    assert.ok(bytes >= 20 * 1024 * 1024, `生成的日志只有 ${bytes} 字节`)

    // Once cold, once warm: the budget is about a reader running one command,
    // and the first read is the one that pays for the file cache.
    let best = Infinity
    let data
    for (let run = 0; run < 2; run++) {
      data = await summarizeDir(dir)
      best = Math.min(best, data.ms)
    }
    assert.ok(data.entries > 100_000, `读到的记录太少：${data.entries}`)
    assert.equal(data.ipc.calls + data.longTasks.total + data.counts.error + data.counts.stream + data.counts.memory, data.entries)
    console.log(
      `[diag] 20MB：${(bytes / 1024 / 1024).toFixed(1)}MB，${data.entries} 条，${data.ms}ms（预算 ${BUDGET_MS.diagSummary}ms，两次取 ${best}ms）`
    )
    assert.ok(
      data.ms <= BUDGET_MS.diagSummary,
      `汇总 20MB 用了 ${data.ms}ms，超过预算 ${BUDGET_MS.diagSummary}ms`
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('汇总一个真实形状的目录：只读它自己的日文件，其余文件忽略', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aside-diag-dir-'))
  try {
    await writeFile(join(dir, DAY(T0)), HANDMADE)
    await writeFile(join(dir, 'notes.txt'), 'not a log')
    await writeFile(join(dir, '2026-12-03.jsonl.tmp'), line(T0, { kind: 'startup', ms: 1 }))
    const data = await summarizeDir(dir)
    assert.deepEqual(
      data.files.map((file) => file.name),
      [DAY(T0)]
    )
    assert.equal(data.entries, 54)
    assert.equal(data.startup.n, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('导出诊断：日文件打成 zip，文件名带日期，空文件夹没有可导出的东西', async () => {
  const { dayFiles, exportName, writeDiagZip } = await import('../src/main/diagnostics/export.ts')
  const dir = await mkdtemp(join(tmpdir(), 'aside-diag-export-'))
  try {
    const target = join(dir, 'out.zip')
    await assert.rejects(
      () => writeDiagZip(join(dir, 'missing'), target),
      /没有诊断日志/
    )
    await writeFile(join(dir, DAY(T0)), HANDMADE)
    await writeFile(join(dir, 'notes.txt'), 'not a log')
    assert.deepEqual(await dayFiles(dir), [DAY(T0)])
    assert.equal(await writeDiagZip(dir, target), 1)
    const { unzipSync } = await import('fflate')
    const inside = unzipSync(new Uint8Array(await readFile(target)))
    assert.deepEqual(Object.keys(inside), [DAY(T0)])
    assert.equal(Buffer.from(inside[DAY(T0)]).toString('utf8'), HANDMADE)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  // The name the save dialog offers: dated, ASCII, and the same name day after day.
  assert.equal(exportName(new Date(2026, 11, 2)), 'aside-diagnostics-2026-12-02.zip')
})

test('诊断日志的天数与总字节：只数日文件，空文件夹是 0 天', async () => {
  const { diagStats } = await import('../src/main/diagnostics/export.ts')
  const dir = await mkdtemp(join(tmpdir(), 'aside-diag-stats-'))
  try {
    assert.deepEqual(await diagStats(dir), { days: 0, bytes: 0 })
    assert.deepEqual(await diagStats(join(dir, 'missing')), { days: 0, bytes: 0 })
    await writeFile(join(dir, DAY(T0)), HANDMADE)
    await writeFile(join(dir, 'notes.txt'), 'not a log')
    const stats = await diagStats(dir)
    assert.equal(stats.days, 1)
    assert.equal(stats.bytes, Buffer.byteLength(HANDMADE))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
