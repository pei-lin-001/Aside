/**
 * `pnpm test:stats` on a synthetic `runs.jsonl`
 * (docs/plan/debug-harness.md §C, S7: 「哪些测试最慢、最不稳」).
 *
 * The file is built by hand rather than by running e2e, for the reason a
 * summary needs a test at all: the interesting states — a test that is slow, a
 * test that fails one run in three, a file over its median budget, a full run
 * over the whole-suite budget — take twenty minutes to produce for real and are
 * then whatever the machine did that day. Here they are exact numbers, so the
 * assertions can be exact too: 3.4s mean, 50% failure rate, the bundle of the
 * last failure, red where it must be red.
 *
 * Both ends are checked: the pure functions in `scripts/debug/stats.mjs`, and
 * the command itself through `--dir` + `--json`, because a number the module
 * computes and the CLI forgets to print is not a number anybody reads.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BUDGET_MS } from '../src/shared/debug.ts'
import { parseRecords, readRecords } from '../scripts/debug/records.mjs'
import { fileVerdicts, brokenFileRecord } from '../scripts/debug/reporter.mjs'
import { fileRuns, formatReport, mainSignal, motionCounts, runsOf, settleAttribution, summarize } from '../scripts/debug/stats.mjs'
import { makeRecord } from '../scripts/debug/records.mjs'

const ROOT = new URL('..', import.meta.url).pathname

/** One run of one file, as `pnpm e2e` would write it. */
function record({ file, test, ms, ok = true, at, error, bundle, build = 'out-aaaa1111', run, suite, motion, settleMs, settleCalls, settleBy, settleTop }) {
  return {
    t: at,
    file,
    test,
    ms,
    ok,
    ...(error ? { error } : {}),
    ...(bundle ? { bundle } : {}),
    build,
    run,
    ...(motion ? { motion } : {}),
    ...(settleMs === undefined ? {} : { settleMs }),
    ...(settleBy ? { settleBy } : {}),
    ...(settleCalls ? { settleCalls } : {}),
    ...(settleTop ? { settleTop } : {}),
    ...(suite ? { suite } : {})
  }
}

/**
 * Three full runs, so per-test means and medians have more than one sample:
 *
 * - `writing-io.e2e.mjs` holds two tests (34 s and 2 s), so one run of it takes
 *   36 s — over the file-median budget;
 * - `rail.e2e.mjs` holds a test that fails in runs 2 and 3 (66%), with a bundle
 *   on the last failure;
 * - run 3 also takes 10 minutes of wall time, over the whole-suite budget, so
 *   both verdicts have to be red.
 *
 * Times are end times, as the harness writes them: the run's own length is
 * derived from `t - ms`, and getting that backwards would make every number
 * here quietly wrong.
 */
function fixture() {
  const base = 1_700_000_000_000
  const records = []
  for (let run = 1; run <= 3; run++) {
    const start = base + (run - 1) * 60_000
    const build = run === 3 ? 'out-bbbb2222' : 'out-aaaa1111'
    const at = start + 34_000
    records.push(
      record({ file: 'e2e/writing-io.e2e.mjs', test: '导出四种格式', ms: 34_000, at, build, run: `p${run}@${start}`, suite: `suite-${run}` }),
      record({ file: 'e2e/writing-io.e2e.mjs', test: '读回导出的 docx', ms: 2_000, at: start + 36_000, build, run: `p${run}@${start}`, suite: `suite-${run}` }),
      record({
        file: 'e2e/rail.e2e.mjs',
        test: '左栏入口',
        ms: 3_000,
        at: start + 39_000,
        ok: run === 1,
        error: run === 1 ? undefined : 'Expected values to be strictly equal:\n\n2 !== 1',
        bundle: run === 3 ? '.test-runs/fail/20261202-1-左栏入口' : undefined,
        build,
        run: `p${run}@${start}`,
        suite: `suite-${run}`
      })
    )
  }
  // The last run stalled for ten minutes after its final test: the whole-suite
  // budget is about the run, not about the sum of the tests.
  records[8].t += 600_000
  return records
}

test('记录了最慢的测试，按平均值排', () => {
  const summary = summarize(fixture())
  const slowest = summary.tests[0]
  assert.equal(slowest.test, '导出四种格式')
  assert.equal(slowest.runs, 3)
  assert.equal(slowest.mean, 34_000, '三个样本都是 34s，平均就是 34s')
  assert.equal(slowest.p90, 34_000)
  const second = summary.tests[1]
  assert.equal(second.test, '左栏入口')
  assert.ok(second.mean < slowest.mean)
})

test('失败过的测试：失败率、最后一次的错误行、现场路径', () => {
  const summary = summarize(fixture())
  assert.equal(summary.flaky.length, 1, '只有左栏入口失败过')
  const flaky = summary.flaky[0]
  assert.equal(flaky.test, '左栏入口')
  assert.equal(flaky.failures, 2)
  assert.equal(flaky.runs, 3)
  assert.equal(flaky.rate, 2 / 3)
  assert.equal(flaky.lastFailure.error, 'Expected values to be strictly equal:\n\n2 !== 1')
  assert.equal(flaky.bundle, '.test-runs/fail/20261202-1-左栏入口', '取最后一次失败的现场')

  const text = formatReport(summary)
  assert.match(text, /66\.7%/)
  assert.match(text, /Expected values to be strictly equal/)
  assert.match(text, /现场：\.test-runs\/fail\/20261202-1-左栏入口/)
})

test('文件比中位预算慢、整轮比整轮预算慢时，判定失败并标红', () => {
  const summary = summarize(fixture())
  assert.deepEqual(summary.budget.overFileBudget, ['e2e/writing-io.e2e.mjs'])
  assert.equal(summary.budget.lastRunOver, true)
  assert.equal(summary.budget.ok, false)

  // 34s + 2s of tests 的写作文件，一次运行 36s，超过 30s 的文件预算。
  const file = summary.files.find((row) => row.file === 'e2e/writing-io.e2e.mjs')
  assert.equal(file.runs, 3)
  assert.equal(file.median, 36_000)
  assert.ok(file.median > BUDGET_MS.e2eFileMedian)

  const colored = formatReport(summary, { color: true })
  assert.match(colored, /\u001b\[31m/, '超预算的格子是红的')
  assert.doesNotMatch(formatReport(summary, { color: false }), /\u001b\[/)

  // 没有超预算时不能标红：一个永远红的报告等于没有报告。
  const green = summarize(fixture().filter((entry) => entry.test !== '导出四种格式'))
  assert.equal(green.budget.overFileBudget.length, 0)
})

test('一轮 = 一个 suite；没有 suite 时按文件进程分组，且不按整轮预算判', () => {
  const summary = summarize(fixture())
  assert.equal(summary.runs.length, 3, '三次 pnpm e2e')
  assert.equal(summary.lastRun.suite, true)
  assert.equal(summary.lastRun.files.length, 2)
  assert.ok(summary.lastRun.ms > BUDGET_MS.e2eAll, `最后运行 ${summary.lastRun.ms}ms`)

  const solo = fixture().map(({ suite, ...rest }) => rest)
  const byFile = runsOf(solo)
  assert.equal(byFile.filter((run) => run.suite).length, 0)
  const soloSummary = summarize(solo)
  assert.equal(soloSummary.budget.lastRunOver, false, '单文件运行不和 8 分钟的整轮预算比')
  assert.match(formatReport(soloSummary), /单文件运行/)

  // A suite id on a run that only touched one file is still not 「一轮 pnpm
  // e2e」: the label would make its wall time read as the whole suite's.
  const oneFile = fixture().filter((entry) => entry.file === 'e2e/rail.e2e.mjs')
  const report = formatReport(summarize(oneFile))
  assert.match(report, /单文件运行/)
  assert.doesNotMatch(report, /一轮 pnpm e2e/)
})

test('文件的中位用时取它每一次运行，而不是把记录平均一遍', () => {
  const runs = fileRuns([
    record({ file: 'a.mjs', test: 'x', ms: 1_000, at: 1_000, run: 'r1' }),
    record({ file: 'a.mjs', test: 'y', ms: 1_000, at: 2_000, run: 'r1' }),
    record({ file: 'a.mjs', test: 'x', ms: 1_000, at: 60_000, run: 'r2' }),
    record({ file: 'a.mjs', test: 'y', ms: 1_000, at: 62_000, run: 'r2' })
  ])
  assert.deepEqual(
    runs.map((run) => run.ms),
    [2_000, 3_000],
    '一次运行从第一条开始到最后一条结束'
  )
})

test('坏行跳过，剩下的照读', () => {
  const text = [
    JSON.stringify(record({ file: 'a.mjs', test: 'x', ms: 10, at: 1, run: 'r1' })),
    '{"t":1700000000,"file":"a.mjs","test":"半行',
    '',
    JSON.stringify(record({ file: 'a.mjs', test: 'y', ms: 20, at: 2, run: 'r1' }))
  ].join('\n')
  assert.equal(parseRecords(text).length, 2, '半行不是记录')
})

/** A synthetic `.test-runs` on disk, for the command itself. */
function withRunsFile(records, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'aside-test-stats-'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'runs.jsonl'), `${records.map((entry) => JSON.stringify(entry)).join('\n')}\n`)
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('CLI：--json 给机器，--since 过滤，超预算时退出码是 1', () => {
  const records = fixture()
  withRunsFile(records, (dir) => {
    const cli = join(ROOT, 'scripts', 'test-stats.mjs')
    const json = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', cli, '--dir', dir, '--json'], {
      encoding: 'utf8',
      timeout: 60_000
    })
    assert.equal(json.status, 1, `超预算时退出码是 1：${json.stderr}`)
    const summary = JSON.parse(json.stdout)
    assert.equal(summary.tests[0].test, '导出四种格式')
    assert.equal(summary.flaky[0].test, '左栏入口')
    assert.equal(summary.budget.ok, false)
    assert.equal(readRecords(join(dir, 'runs.jsonl')).length, records.length)

    // `--since` keeps only the last run: one sample per test, no failure left
    // in the window except the one that happened in it.
    const since = new Date(records[6].t - records[6].ms - 1).toISOString()
    const window = spawnSync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', cli, '--dir', dir, '--json', '--since', since],
      { encoding: 'utf8', timeout: 60_000 }
    )
    const fresh = JSON.parse(window.stdout)
    assert.equal(fresh.tests.length, 3, '窗口里只剩第三次运行的三条记录')
    assert.equal(fresh.tests.find((row) => row.test === '左栏入口').runs, 1)

    // The human form still names the slowest test and the budget it broke.
    const text = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', cli, '--dir', dir], {
      encoding: 'utf8',
      timeout: 60_000
    })
    assert.match(text.stdout, /最慢的测试/)
    assert.match(text.stdout, /导出四种格式/)
    assert.match(text.stdout, /超预算的文件/)
  })
})

test('CLI：没有记录时说清楚，不是报错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aside-test-stats-empty-'))
  try {
    const result = spawnSync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', join(ROOT, 'scripts', 'test-stats.mjs'), '--dir', dir],
      { encoding: 'utf8', timeout: 60_000 }
    )
    assert.equal(result.status, 0)
    assert.match(result.stdout, /没有测试记录/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 文件级的失败：没有测试可以归咎的那一种
// ---------------------------------------------------------------------------

const event = (type, name, file, extra = {}) => ({
  type,
  data: { name, file, nesting: 0, ...extra }
})

test('文件级的失败才记「文件」这一条：语法错误、进程被杀，而正常结束的失败测试不记', () => {
  // A file whose test failed: node completes the file, because the test is what
  // failed and the hook already recorded it. A second record would count the
  // failure twice in the failure rate.
  const testFailed = [
    event('test:enqueue', '/repo/e2e/a.e2e.mjs', '/repo/e2e/a.e2e.mjs'),
    event('test:complete', '/repo/e2e/a.e2e.mjs', '/repo/e2e/a.e2e.mjs', { details: { duration_ms: 900, type: 'test' } })
  ]
  assert.deepEqual(fileVerdicts(testFailed), [], '正常结束的文件不需要补记录')

  // A syntax error: node fails the file's own entry with its placeholder
  // message, and the reason is on the file's stderr.
  const broken = [
    event('test:enqueue', '/repo/e2e/b.e2e.mjs', '/repo/e2e/b.e2e.mjs'),
    { type: 'test:stderr', data: { file: '/repo/e2e/b.e2e.mjs', message: "SyntaxError: Unexpected token '('\n    at x.mjs:1" } },
    event('test:fail', '/repo/e2e/b.e2e.mjs', '/repo/e2e/b.e2e.mjs', {
      details: { duration_ms: 40, type: 'test', error: new Error('test failed') }
    })
  ]
  const [verdict] = fileVerdicts(broken).filter((row) => row.file.includes('b.e2e.mjs'))
  assert.ok(verdict, '坏文件要被报出来')
  assert.match(String(verdict.error), /Unexpected token/, '占位消息换成文件自己说的那句')
  const record = brokenFileRecord(verdict, { build: 'out-1', run: 'reporter@1' })
  assert.equal(record.ok, false)
  assert.equal(record.test, '', '文件的记录没有测试名')
  assert.equal(record.ms, 40, '文件自己的用时取自它结束时的 duration_ms')

  // A process that died mid-test: enqueued, never completed, no message of its
  // own. This is the one that would otherwise vanish from the history.
  const killed = [event('test:enqueue', '/repo/e2e/c.e2e.mjs', '/repo/e2e/c.e2e.mjs')]
  const [dead] = fileVerdicts(killed).filter((row) => row.file.includes('c.e2e.mjs'))
  assert.ok(dead, '没有跑完的文件要被报出来')
  assert.match(String(brokenFileRecord(dead, { build: 'out-1', run: 'r' }).error), /进程中途退出/)
})

// ---------------------------------------------------------------------------
// settle 花在哪：归因、汇总、旧记录
// ---------------------------------------------------------------------------

/** Records written by the new hook: a settle total, its calls, and the signals. */
function attributed() {
  const base = 1_700_100_000_000
  return [
    // Three calls in one run: 700ms on a timer, 60ms on an animation, 40ms with
    // no signal at all (the page was already still). The timer case is the one
    // the task named: a debounce the ring sees as a pending timeout.
    record({
      file: 'e2e/writing.e2e.mjs',
      test: '几何',
      ms: 4_700,
      at: base + 4_700,
      run: 'r1',
      suite: 's1',
      settleMs: 800,
      settleCalls: 3,
      settleBy: { timers: 700, animations: 60 },
      settleTop: [
        { ms: 700, signal: 'timers', pending: [] },
        { ms: 60, signal: 'animations', pending: [] },
        { ms: 40, signal: null, pending: [] }
      ]
    }),
    record({
      file: 'e2e/writing.e2e.mjs',
      test: '自动保存',
      ms: 2_200,
      at: base + 7_000,
      run: 'r1',
      suite: 's1',
      settleMs: 450,
      settleCalls: 2,
      settleBy: { timers: 300, fonts: 150 },
      settleTop: [{ ms: 300, signal: 'timers', pending: [] }]
    }),
    // A record from before the attribution existed: it has a `settleMs` and
    // nothing else. It must be counted as unattributed, not as 「等了 0」.
    record({ file: 'e2e/old.e2e.mjs', test: '旧的', ms: 1_000, at: base + 9_000, run: 'r1', suite: 's1', settleMs: 500 })
  ]
}

test('settle 归因：按信号汇总，合计等于各信号之和', () => {
  const settle = settleAttribution(attributed())
  assert.equal(settle.calls, 5, '3 + 2 次调用')
  assert.equal(settle.attributedMs, 1_250, '800 + 450')
  assert.equal(settle.unattributedMs, 500, '旧记录没有 settleBy，单独算')
  assert.equal(settle.totalMs, 1_750, '合计还是全部记录相加，和 settleMs 对得上')
  assert.deepEqual(
    settle.signals.map((row) => [row.signal, row.ms]),
    [
      ['timers', 1_000],
      ['fonts', 150],
      ['animations', 60]
    ],
    '按合计从大到小'
  )
  assert.equal(Math.round(settle.signals[0].share * 100) / 100, 0.8, '1000/1250')
})

test('settle 归因：每个测试的主要信号，最慢的调用带 pending', () => {
  const settle = settleAttribution(attributed())
  const geometry = settle.rows.find((row) => row.test === '几何')
  assert.equal(geometry.settleMs, 800)
  assert.equal(geometry.settleCalls, 3)
  assert.equal(geometry.signal, 'timers', '最晚静止的是 timer，这次等的是自动保存的去抖')
  assert.equal(geometry.perCallMs, 266.7, '每次平均（800/3，一位小数）')
  assert.equal(geometry.settleTop[0].ms, 700)
  assert.equal(geometry.settleTop[0].signal, 'timers')
  assert.deepEqual(geometry.settleTop[0].pending, [], '停了，不是超时')

  // Rows are the settle-heavy tests, slowest first, and a timeout's `pending`
  // survives into the report: 「还在跑」 is a different bug from 「等了 700ms」.
  assert.deepEqual(
    settle.rows.map((row) => row.test),
    ['几何', '旧的', '自动保存']
  )
  const text = formatReport(summarize(attributed()))
  assert.match(text, /settle 花在哪/)
  assert.match(text, /按信号/)
  assert.match(text, /timers\s+1000ms\s+80%/)
  assert.match(text, /来自没有归因的旧记录/)
  assert.match(text, /最慢的几次调用/)
  assert.match(text, /700\s+timers/)
})

test('settle 归因：主要信号取最大的那个，没有归因时是 null 而不是一个假信号', () => {
  assert.equal(mainSignal({ timers: 10, fonts: 200 }), 'fonts')
  assert.equal(mainSignal({ timers: 10, fonts: 0 }), 'timers', '0 不是「一点没等」的候选')
  assert.equal(mainSignal({}), null)
  assert.equal(mainSignal(undefined), null)
  const summary = summarize([
    record({ file: 'a.mjs', test: 'x', ms: 10, at: 1, run: 'r1', settleMs: 300 })
  ])
  assert.equal(summary.tests[0].settleSignal, null)
  assert.deepEqual(summary.tests[0].settleBy, {})
  assert.match(formatReport(summary), /没有带归因的记录/)
})

test('settle 归因：多次运行的 top 3 是历史里最慢的三次', () => {
  const base = 1_700_200_000_000
  const summary = summarize([
    record({
      file: 'a.mjs',
      test: 'x',
      ms: 100,
      at: base,
      run: 'r1',
      settleMs: 100,
      settleCalls: 1,
      settleBy: { timers: 100 },
      settleTop: [
        { ms: 100, signal: 'timers', pending: [] },
        { ms: 40, signal: 'layout', pending: [] },
        { ms: 20, signal: 'fonts', pending: [] }
      ]
    }),
    // A later run is slower: its call has to displace the older third place,
    // and the run's own third place must not outrank the first run's second.
    record({
      file: 'a.mjs',
      test: 'x',
      ms: 900,
      at: base + 1_000,
      run: 'r2',
      settleMs: 900,
      settleCalls: 1,
      settleBy: { requests: 900 },
      settleTop: [
        { ms: 900, signal: 'requests', pending: ['requests'] },
        { ms: 10, signal: 'images', pending: [] }
      ]
    })
  ])
  const row = summary.tests[0]
  assert.equal(row.settleMs, 1_000)
  assert.equal(row.settleCalls, 2)
  assert.deepEqual(
    row.settleTop.map((call) => call.ms),
    [900, 100, 40]
  )
  assert.deepEqual(row.settleTop[0].pending, ['requests'], '超时的那次说它还在等什么')
  assert.equal(row.settleSignal, 'requests')
})

test('settle 归因：旧记录照样能读，新字段只在有归因时才写', () => {
  const old = parseRecords('{"t":1,"file":"a.mjs","test":"x","ms":10,"ok":true,"build":"out-1","run":"r1","settleMs":50}\n')[0]
  assert.equal(old.settleCalls, undefined)
  assert.equal(old.settleBy, undefined)
  const summary = summarize([old])
  assert.equal(summary.tests[0].settleMs, 50)
  assert.equal(summary.settle.unattributedMs, 50)
  assert.equal(summary.settle.calls, 0)

  // `makeRecord` keeps a line for an old-style caller free of the new fields,
  // and writes all four when the recorder read them.
  const bare = makeRecord({ file: 'a.mjs', test: 'x', ms: 3, ok: true, build: 'out-1', run: 'r1', settleMs: 5 })
  assert.deepEqual(Object.keys(bare).filter((key) => key.startsWith('settle')), ['settleMs'])
  const full = makeRecord({
    file: 'a.mjs',
    test: 'x',
    ms: 3,
    ok: true,
    build: 'out-1',
    run: 'r1',
    settleMs: 700.4,
    settleCalls: 2,
    settleBy: { timers: 700 },
    settleTop: [{ ms: 700.4, signal: 'timers', pending: [] }]
  })
  assert.equal(full.settleMs, 700, '毫秒取整')
  assert.equal(full.settleCalls, 2)
  assert.deepEqual(full.settleBy, { timers: 700 })
  assert.deepEqual(full.settleTop, [{ ms: 700, signal: 'timers', pending: [] }])
  // An empty breakdown is not written: `{}` would read as a test that waited on
  // nothing, which is a different fact from 「没记」.
  const empty = makeRecord({
    file: 'a.mjs',
    test: 'x',
    ms: 3,
    ok: true,
    build: 'out-1',
    run: 'r1',
    settleCalls: 0,
    settleBy: {},
    settleTop: []
  })
  assert.equal(empty.settleCalls, undefined)
  assert.equal(empty.settleBy, undefined)
  assert.equal(empty.settleTop, undefined)
})

// ---------------------------------------------------------------------------
// 动画模式：一条记录的用时是在哪个速度下得到的
// ---------------------------------------------------------------------------

test('动画模式：makeRecord 只在有值时写，旧记录照读', () => {
  const fast = makeRecord({ file: 'a.mjs', test: 'x', ms: 3, ok: true, build: 'out-1', run: 'r1', motion: 'fast' })
  assert.equal(fast.motion, 'fast')
  // Two apps under one test: both speeds were really used, so both are written.
  const both = makeRecord({ file: 'a.mjs', test: 'x', ms: 3, ok: true, build: 'out-1', run: 'r1', motion: 'fast,real' })
  assert.equal(both.motion, 'fast,real')
  // No value is not `''`: a line with an empty mode would read as a launch at no
  // speed at all, which is a different fact from 「这条没记」.
  const bare = makeRecord({ file: 'a.mjs', test: 'x', ms: 3, ok: true, build: 'out-1', run: 'r1' })
  assert.equal(bare.motion, undefined)
  assert.equal('motion' in bare, false)

  // A record written before the field existed reads back without it, and one
  // hand-written line with it reads as written.
  const old = parseRecords('{"t":1,"file":"a.mjs","test":"x","ms":10,"ok":true,"build":"out-1","run":"r1"}\n')[0]
  assert.equal(old.motion, undefined)
  const line = parseRecords('{"t":1,"file":"a.mjs","test":"x","ms":10,"ok":true,"build":"out-1","run":"r1","motion":"real"}\n')[0]
  assert.equal(line.motion, 'real')
})

test('动画模式：报告顶部按记录数 fast / real，最慢测试表里标出 real', () => {
  const base = 1_700_300_000_000
  const records = [
    record({ file: 'e2e/fast.e2e.mjs', test: '快的那条', ms: 2_000, at: base + 2_000, run: 'r1', motion: 'fast' }),
    // The reader's speed: twice the seconds of the fast row for the same work,
    // which is exactly the reading the label has to keep apart.
    record({ file: 'e2e/real.e2e.mjs', test: '常速的那条', ms: 4_000, at: base + 6_000, run: 'r1', motion: 'real' }),
    record({ file: 'e2e/both.e2e.mjs', test: '两个应用', ms: 1_000, at: base + 7_000, run: 'r1', motion: 'fast,real' }),
    // A record from before the field: counted as unknown, never as either mode.
    record({ file: 'e2e/old.e2e.mjs', test: '旧的', ms: 500, at: base + 7_500, run: 'r1' })
  ]
  assert.deepEqual(motionCounts(records), { fast: 2, real: 2, unknown: 1 })

  const summary = summarize(records)
  assert.deepEqual(summary.motion, { fast: 2, real: 2, unknown: 1 })
  const text = formatReport(summary)
  assert.match(text, /动画：fast 2 条 \/ real 2 条/)
  assert.match(text, /另有 1 条旧记录没记/)
  assert.match(text, /real\.e2e\.mjs › 常速的那条 · real/, '最慢测试表里标出 real')
  assert.match(text, /both\.e2e\.mjs › 两个应用 · real/, '一条记录里有过 real 也标')
  assert.doesNotMatch(text, /fast\.e2e\.mjs › 快的那条 · real/)

  // A summary built only from old records says nothing at all about motion,
  // rather than 「fast 0 / real 0」, which nobody can act on.
  const plain = summarize([record({ file: 'e2e/old.e2e.mjs', test: '旧的', ms: 500, at: base })])
  assert.deepEqual(plain.motion, { fast: 0, real: 0, unknown: 1 })
  assert.doesNotMatch(formatReport(plain), /动画：/)
})
