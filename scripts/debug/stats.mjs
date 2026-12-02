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
 * The animation speed the run really had, counted per record.
 *
 * `fast` and `real` are counted apart because a test at the reader's speed and
 * the same test at ten times that are not comparable, and the duration alone
 * says nothing about which one it was. A record can name both (a test that
 * launched two apps); it then counts on both sides, which is the honest reading
 * of 「这一条里有 fast，也有 real」. Records from before the field existed are
 * `unknown`, never folded into either.
 */
export function motionCounts(records) {
  const counts = { fast: 0, real: 0, unknown: 0 }
  for (const record of records) {
    const modes = String(record.motion ?? '')
      .split(',')
      .map((mode) => mode.trim())
      .filter(Boolean)
    if (!modes.length) counts.unknown += 1
    if (modes.includes('fast')) counts.fast += 1
    if (modes.includes('real')) counts.real += 1
  }
  return counts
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
      motions: new Set(),
      settle: 0,
      settleCalls: 0,
      settleBy: {},
      settleTop: []
    }
    current.durations.push(Number(record.ms) || 0)
    current.runs += 1
    for (const mode of String(record.motion ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean))
      current.motions.add(mode)
    current.settle += Number(record.settleMs) || 0
    current.settleCalls += Number(record.settleCalls) || 0
    for (const [signal, value] of Object.entries(record.settleBy ?? {}))
      current.settleBy[signal] = (current.settleBy[signal] ?? 0) + (Number(value) || 0)
    // A row keeps the slowest calls it has seen, not only the last run's:
    // 「最慢的那次等的是什么」 is a question about the history, and the history
    // is every record. `settleTop` of one run is already the top three of that
    // run, so pushing them all and keeping three keeps the right three.
    if (Array.isArray(record.settleTop)) current.settleTop.push(...record.settleTop)
    current.lastBuild = record.build ?? current.lastBuild
    if (!record.ok) {
      current.failures += 1
      current.lastFailure = { at: Number(record.t), error: record.error ?? '', bundle: record.bundle ?? null }
      if (record.bundle) current.lastBundle = record.bundle
    }
    rows.set(key, current)
  }
  return [...rows.values()].map((row) => {
    const settleBy = Object.fromEntries(
      Object.entries(row.settleBy).map(([signal, value]) => [signal, round1(value)])
    )
    const settleTop = [...row.settleTop]
      .sort((a, b) => (Number(b.ms) || 0) - (Number(a.ms) || 0))
      .slice(0, 3)
      .map((call) => ({ ms: round1(Number(call.ms) || 0), signal: call.signal ?? null, pending: [...(call.pending ?? [])] }))
    return {
      file: row.file,
      test: row.test,
      ...stats(row.durations),
      runs: row.runs,
      failures: row.failures,
      rate: row.runs ? row.failures / row.runs : 0,
      lastFailure: row.lastFailure,
      bundle: row.lastBundle,
      settleMs: round1(row.settle),
      settleCalls: row.settleCalls,
      settleBy,
      /** The signal most of the settle time went to, or `null` with no attribution. */
      settleSignal: mainSignal(settleBy),
      settleTop,
      /** The motion modes this test ran at, joined; `''` for records that did not say. */
      motion: [...row.motions].join(','),
      build: row.lastBuild
    }
  })
}

/** The signal with the most ms in a `settleBy` map; ties go by the larger group. */
export function mainSignal(settleBy = {}) {
  let best = null
  let bestMs = 0
  for (const [signal, ms] of Object.entries(settleBy)) {
    const value = Number(ms) || 0
    if (value > bestMs) {
      best = signal
      bestMs = value
    }
  }
  return best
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
 * Where the settle time went, across every test that left an attribution.
 *
 * Two questions, two tables: which signal the suite waits on (a file that is
 * slow because of a debounce is fixed in a different place than one waiting on
 * fonts), and which tests pay the most for it, each with the signal it paid
 * with. Records written before the attribution existed are counted as tests
 * with a `settleMs` and no breakdown — the `settleCalls` of 0 says so, instead
 * of charging their time to no signal and reading as 「等得不多」.
 */
export function settleAttribution(records, { top = 10 } = {}) {
  const bySignal = {}
  let unattributedMs = 0
  let attributedMs = 0
  let calls = 0
  for (const record of records) {
    const ms = Number(record.settleMs) || 0
    const bySignalOf = Object.entries(record.settleBy ?? {})
    if (!Number(record.settleCalls) || !bySignalOf.length) {
      unattributedMs += ms
      continue
    }
    attributedMs += ms
    calls += Number(record.settleCalls) || 0
    for (const [signal, value] of bySignalOf) bySignal[signal] = (bySignal[signal] ?? 0) + (Number(value) || 0)
  }
  const signals = Object.entries(bySignal)
    .map(([signal, ms]) => ({ signal, ms: round1(ms), share: attributedMs ? ms / attributedMs : 0 }))
    .sort((a, b) => b.ms - a.ms)

  const rows = testRows(records)
    .filter((row) => row.settleMs > 0)
    .sort((a, b) => b.settleMs - a.settleMs)
    .slice(0, top)
    .map((row) => ({
      file: row.file,
      test: row.test,
      settleMs: row.settleMs,
      settleCalls: row.settleCalls,
      signal: row.settleSignal,
      perCallMs: row.settleCalls ? round1(row.settleMs / row.settleCalls) : null,
      settleBy: row.settleBy,
      settleTop: row.settleTop
    }))

  return {
    /** Total settle across every record, attributed or not. */
    totalMs: round1(attributedMs + unattributedMs),
    attributedMs: round1(attributedMs),
    unattributedMs: round1(unattributedMs),
    calls,
    signals,
    rows
  }
}

/**
 * The whole answer: rows, budgets and the verdicts.
 *
 * `budget` is passed in so a test can drive a small budget instead of waiting
 * for a real slow file; the CLI passes the contract's `BUDGET_MS`.
 */
export function summarize(records, { budget = BUDGET_MS, now = Date.now(), top = 10 } = {}) {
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
    /** fast / real / unknown record counts, so a duration can be read at its own speed. */
    motion: motionCounts(records),
    tests,
    files,
    runs,
    flaky,
    settle: settleAttribution(records, { top }),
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
 * The 「settle 花在哪」 section, as lines.
 *
 * Two tables because there are two readers: the signal table tells whoever is
 * fixing speed *where* the waiting is (a debounce and a font load are fixed in
 * different files), and the test table says which test pays for it and what was
 * still running on its slowest call. The slowest calls carry `pending`, which is
 * the difference between 「等了 700ms 的 timer」 and 「等到超时还没停」.
 */
function settleLines(settle, { top, dim, red }) {
  const lines = []
  if (!settle || !settle.totalMs) {
    lines.push(dim('（记录里没有 settle 用时）'))
    return lines
  }
  const says = (ms) => `${Math.round(ms)}ms`
  // One count, one total per side: the attributed calls add up to the signals
  // below, and the old records are named as a whole instead of being split into
  // a count nobody knows.
  if (!settle.signals.length) {
    lines.push(`合计 ${secs(settle.totalMs)}（还没有带归因的记录）`)
    return lines
  }
  lines.push(
    `合计 ${secs(settle.totalMs)}：${settle.calls} 次 settle 带归因` +
      (settle.unattributedMs ? dim(`；另有 ${secs(settle.unattributedMs)} 来自没有归因的旧记录`) : '')
  )
  lines.push('', '按信号（一次 settle 的时间全归到最晚静止的那个信号）')
  lines.push(
    table(
      ['信号', '合计', '占归因后'],
      settle.signals.map((row) => [row.signal, says(row.ms), `${Math.round(row.share * 1000) / 10}%`])
    )
  )

  if (settle.rows.length) {
    const slowest = settle.rows.some((row) => row.signal)
    lines.push('', `settle 最多的测试（前 ${top}）`)
    lines.push(
      table(
        slowest ? ['settle', '次数', '每次', '主要信号', '测试'] : ['settle', '次数', '测试'],
        settle.rows.map((row) => {
          const name = `${row.file} › ${row.test || '（整个文件）'}`
          if (!slowest) return [secs(row.settleMs), String(row.settleCalls || '—'), name]
          const spread = Object.entries(row.settleBy)
            .sort((a, b) => b[1] - a[1])
            .map(([signal, ms]) => `${signal} ${says(ms)}`)
            .join('，')
          return [
            secs(row.settleMs),
            String(row.settleCalls || '—'),
            row.perCallMs === null ? '—' : says(row.perCallMs),
            row.signal ? `${row.signal}${spread ? dim(`（${spread}）`) : ''}` : dim('没记'),
            name
          ]
        })
      )
    )
    // The slowest calls are the ones worth opening: a 700ms timer that one
    // test waits for three times is a different problem from a 2000ms timeout.
    const calls = settle.rows
      .flatMap((row) => row.settleTop.map((call) => ({ ...call, where: `${row.file} › ${row.test}` })))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 3)
    if (calls.length) {
      lines.push('', '最慢的几次调用')
      lines.push(
        table(
          ['ms', '信号', 'pending', '测试'],
          calls.map((call) => [
            String(call.ms),
            call.signal ?? dim('无'),
            call.pending?.length ? red(call.pending.join('、')) : dim('—'),
            call.where
          ])
        )
      )
    }
  }
  return lines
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
  const motion = summary.motion
  if (motion && (motion.fast || motion.real))
    lines.push(
      `动画：fast ${motion.fast} 条 / real ${motion.real} 条` +
        (motion.unknown ? dim(`（另有 ${motion.unknown} 条旧记录没记）`) : '')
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
        .map((row) => {
          const name = `${row.file} › ${row.test || '（整个文件）'}`
          // A `real` row costs the reader's speed, so its seconds are not the
          // same seconds as a `fast` row's.
          return [
            secs(row.mean),
            secs(row.p90),
            String(row.runs),
            String(row.failures),
            row.motion?.includes('real') ? `${name}${dim(' · real')}` : name
          ]
        })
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

  lines.push('', 'settle 花在哪')
  lines.push(...settleLines(summary.settle, { top, dim, red }))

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
