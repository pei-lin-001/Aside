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
import { fileRuns, formatReport, runsOf, summarize } from '../scripts/debug/stats.mjs'

const ROOT = new URL('..', import.meta.url).pathname

/** One run of one file, as `pnpm e2e` would write it. */
function record({ file, test, ms, ok = true, at, error, bundle, build = 'out-aaaa1111', run, suite }) {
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
    settleMs: 0,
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
