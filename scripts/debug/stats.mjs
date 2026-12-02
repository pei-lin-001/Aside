/**
 * What `.test-runs/runs.jsonl` says: the slowest tests, the slowest files, the
 * flaky ones, and whether the last full run fit in its budget
 * (docs/plan/debug-harness.md §C, S7).
 *
 * Everything here is a pure function of the records, so the numbers a person
 * reads on the terminal and the numbers a unit test asserts on are produced by
 * the same code. `scripts/test-stats.mjs` only does the file I/O and the
 * formatting of these results.
 *
 * Three groupings, because three different questions:
 *
 * - by test (`file` + `test`): is this one getting slower, does it fail;
 * - by file: one e2e file's median is the budget that catches a slow launch
 *   (`BUDGET_MS.e2eFileMedian`); the median over the file's runs, not the mean,
 *   so a single stall does not condemn it;
 * - by run (`suite`, or one process when no suite is nested): the wall time of
 *   one whole `pnpm e2e`, which is what `BUDGET_MS.e2eAll` is about.
 *
 * A "run" of a file is one process: its records share `run`, and its wall time
 * is from the first record's start to the last record's end. Using the run ids
 * rather than timestamps means two files running side by side are still two
 * files.
 */
import { BUDGET_MS } from '../../src/shared/debug.ts'

const round1 = (value) => Math.round(value * 10) / 10

/** Nearest-rank percentile on sorted numbers: always a time that happened. */
export function percentile(sorted, p) {
  if (!sorted.length) return 0
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]
}

const median = (values) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    n: sorted.length,
    mean: round1(sorted.reduce((sum, value) => sum + value, 0) / (sorted.length || 1)),
    median: round1(median(sorted)),
    p90: round1(percentile(sorted, 90)),
    max: round1(sorted[sorted.length - 1] ?? 0)
  }
}

/** The first line of the last error a test produced, for the table's narrow column. */
export function shortError(error, max = 80) {
  const text = String(error ?? '').split('\n')[0].trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * One file's wall time per run: `run` ids group the records, and each group is
 * as long as its own first start to last end.
 */
export function fileRuns(records) {
  const runs = new Map()
  for (const record of records) {
    const key = `${record.file}\u0000${record.run ?? ''}`
    const started = Number(record.t) - Number(record.ms ?? 0)
    const current = runs.get(key)
    if (!current) {
      runs.set(key, { file: record.file, run: record.run ?? '', start: started, end: Number(record.t) })
      continue
    }
    current.start = Math.min(current.start, started)
    current.end = Math.max(current.end, Number(record.t))
  }
  return [...runs.values()].map((run) => ({ ...run, ms: Math.max(0, run.end - run.start) }))
}

/**
 * The runs in the file, newest last: one per `suite` when the launcher named
 * one, else one per file process.
 *
 * `pnpm e2e` sets `ASIDE_TEST_RUN`, so a whole invocation is one run. Without
 * it (a single file started by hand) the per-file processes are the only
 * grouping there is; those are reported as single-file runs and are not
 * compared against the whole-suite budget.
 */
export function runsOf(records) {
  const bySuite = new Map()
  for (const record of records) {
    const key = record.suite || `solo:${record.run ?? ''}`
    const current = bySuite.get(key)
    const started = Number(record.t) - Number(record.ms ?? 0)
    if (!current) {
      bySuite.set(key, {
        id: key,
        suite: Boolean(record.suite),
        start: started,
        end: Number(record.t),
        files: new Set([record.file]),
        tests: 0,
        failures: 0,
        build: record.build ?? ''
      })
      bySuite.get(key).tests += 1
      if (!record.ok) bySuite.get(key).failures += 1
      continue
    }
    current.start = Math.min(current.start, started)
    current.end = Math.max(current.end, Number(record.t))
    current.files.add(record.file)
    current.tests += 1
    if (!record.ok) current.failures += 1
  }
  return [...bySuite.values()]
    .map((run) => ({ ...run, files: [...run.files].sort(), ms: Math.max(0, run.end - run.start) }))
    .sort((a, b) => a.start - b.start)
}

/** Per-test rows: how long, how often it failed, and where the last scene is. */
export function testRows(records) {
  const rows = new Map()
  for (const record of records) {
    const key = `${record.file}\u0000${record.test ?? ''}`
    const current = rows.get(key) ?? {
      file: record.file,
      test: record.test ?? '',
      durations: [],
      runs: 0,
      failures: 0,
      lastFailure: null,
      lastBundle: null,
      lastBuild: '',
      settle: 0
    }
    current.durations.push(Number(record.ms) || 0)
    current.runs += 1
    current.settle += Number(record.settleMs) || 0
    current.lastBuild = record.build ?? current.lastBuild
    if (!record.ok) {
      current.failures += 1
      current.lastFailure = { at: Number(record.t), error: record.error ?? '', bundle: record.bundle ?? null }
      if (record.bundle) current.lastBundle = record.bundle
    }
    rows.set(key, current)
  }
  return [...rows.values()].map((row) => ({
    file: row.file,
    test: row.test,
    ...stats(row.durations),
    runs: row.runs,
    failures: row.failures,
    rate: row.runs ? row.failures / row.runs : 0,
    lastFailure: row.lastFailure,
    bundle: row.lastBundle,
    settleMs: round1(row.settle),
    build: row.lastBuild
  }))
}

/** Per-file rows: the median of its runs is the budgeted number. */
export function fileRows(records) {
  const perFile = new Map()
  for (const run of fileRuns(records)) {
    const current = perFile.get(run.file) ?? { file: run.file, durations: [], runs: 0, failures: 0 }
    current.durations.push(run.ms)
    current.runs += 1
    perFile.set(run.file, current)
  }
  for (const record of records) {
    const current = perFile.get(record.file)
    if (current && !record.ok) current.failures += 1
  }
  return [...perFile.values()].map((row) => ({
    file: row.file,
    ...stats(row.durations),
    runs: row.runs,
    failures: row.failures
  }))
}

/**
 * The whole answer: rows, budgets and the verdicts.
 *
 * `budget` is passed in so a test can drive a small budget instead of waiting
 * for a real slow file; the CLI passes the contract's `BUDGET_MS`.
 */
export function summarize(records, { budget = BUDGET_MS, now = Date.now() } = {}) {
  const tests = testRows(records).sort((a, b) => b.mean - a.mean)
  const files = fileRows(records).sort((a, b) => b.median - a.median)
  const runs = runsOf(records)
  const lastRun = runs.length ? runs[runs.length - 1] : null
  const overFileBudget = files.filter((row) => row.median > budget.e2eFileMedian)
  const lastRunOver = Boolean(
    lastRun && lastRun.suite && lastRun.files.length > 1 && lastRun.ms > budget.e2eAll
  )
  const flaky = tests
    .filter((row) => row.failures > 0)
    .sort((a, b) => b.rate - a.rate || b.failures - a.failures)
  return {
    generatedAt: now,
    records: records.length,
    tests,
    files,
    runs,
    flaky,
    budget: {
      e2eFileMedian: budget.e2eFileMedian,
      e2eAll: budget.e2eAll,
      overFileBudget: overFileBudget.map((row) => row.file),
      lastRunOver,
      ok: overFileBudget.length === 0 && !lastRunOver
    },
    lastRun
  }
}

// ---------------------------------------------------------------------------
// For a person
// ---------------------------------------------------------------------------

const ANSI = { red: '\u001b[31m', dim: '\u001b[2m', reset: '\u001b[0m' }

const secs = (ms) => `${round1(ms / 1000).toFixed(1)}s`

function table(headers, rows) {
  const widths = headers.map((header, index) =>
    Math.max(width(header), ...rows.map((row) => width(row[index])))
  )
  const line = (cells) => cells.map((cell, index) => pad(cell, widths[index])).join('  ').trimEnd()
  return [line(headers), line(widths.map((value) => '─'.repeat(value))), ...rows.map(line)].join('\n')
}

/** Display width: CJK and fullwidth punctuation take two cells. */
function width(text) {
  let value = 0
  for (const char of String(text ?? '')) value += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(char) ? 2 : 1
  return value
}

function pad(text, to) {
  return `${text}${' '.repeat(Math.max(0, to - width(text)))}`
}

/**
 * The report as text. `color` is off unless the caller knows it has a terminal:
 * a colour code in a redirected log is noise, not a verdict.
 */
export function formatReport(summary, { color = false, top = 10 } = {}) {
  const red = (text) => (color ? `${ANSI.red}${text}${ANSI.reset}` : text)
  const dim = (text) => (color ? `${ANSI.dim}${text}${ANSI.reset}` : text)
  const lines = []
  lines.push(
    `测试记录：${summary.records} 条，${summary.files.length} 个文件，${summary.tests.length} 个测试`
  )
  if (!summary.records) {
    lines.push('没有记录：先跑一次 pnpm e2e（记录写在 .test-runs/runs.jsonl）')
    return lines.join('\n')
  }

  lines.push('', `最慢的测试（按平均，前 ${top}）`)
  lines.push(
    table(
      ['平均', 'p90', '次数', '失败', '测试'],
      summary.tests
        .slice(0, top)
        .map((row) => [secs(row.mean), secs(row.p90), String(row.runs), String(row.failures), `${row.file} › ${row.test || '（整个文件）'}`])
    )
  )

  lines.push('', `最慢的文件（运行一次的中位，预算 ${secs(summary.budget.e2eFileMedian)}）`)
  lines.push(
    table(
      ['中位', '平均', '次数', '文件'],
      summary.files.map((row) => {
        const cell = secs(row.median)
        return [
          row.median > summary.budget.e2eFileMedian ? red(cell) : cell,
          secs(row.mean),
          String(row.runs),
          row.file
        ]
      })
    )
  )
  if (summary.budget.overFileBudget.length)
    lines.push(red(`超预算的文件：${summary.budget.overFileBudget.join('、')}`))

  lines.push('', '失败过的测试')
  if (!summary.flaky.length) lines.push(dim('（没有）'))
  else
    for (const row of summary.flaky) {
      const rate = `${Math.round(row.rate * 1000) / 10}%`
      lines.push(`${red(rate)}  ${row.file} › ${row.test || '（整个文件）'}  （${row.failures}/${row.runs}）`)
      if (row.lastFailure?.error) lines.push(`      ${shortError(row.lastFailure.error)}`)
      if (row.bundle) lines.push(`      现场：${row.bundle}`)
    }

  lines.push('', '上一轮')
  const run = summary.lastRun
  if (!run) lines.push(dim('（没有完整的一轮记录）'))
  else {
    // A run is the whole suite only when it really was one: one file started by
    // hand carries a suite id too (`pnpm e2e`'s own wrapper), and calling that
    // 「一轮 pnpm e2e」 would make its wall time look like the suite's.
    const whole = run.suite && run.files.length > 1
    const kind = whole ? '一轮 pnpm e2e' : '单文件运行'
    const verdict = whole
      ? run.ms > summary.budget.e2eAll
        ? red(`超预算（${secs(summary.budget.e2eAll)}）`)
        : `预算内（${secs(summary.budget.e2eAll)}）`
      : dim('单文件运行不按整轮预算判')
    lines.push(
      `${kind}：${run.files.length} 个文件、${run.tests} 条记录、${run.failures} 次失败，墙钟 ${secs(run.ms)} ${verdict}`
    )
    lines.push(dim(`构建 ${run.build || '未知'}，开始于 ${new Date(run.start).toLocaleString()}`))
  }
  return lines.join('\n')
}
