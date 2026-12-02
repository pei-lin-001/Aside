#!/usr/bin/env node
/**
 * `pnpm test:stats`: what the e2e runs left behind (docs/plan/debug-harness.md
 * §C, S7 — 「哪些测试最慢、最不稳」).
 *
 *   pnpm test:stats                # 最慢的测试、最慢的文件、失败过的测试、上一轮
 *   pnpm test:stats --since 7d     # 只看 7 天内的记录（30m / 2h / 7d / ISO 时间）
 *   pnpm test:stats --json         # 同样的答案，给脚本
 *   pnpm test:stats --dir <目录>    # 换一个 .test-runs（默认仓库里那个）
 *   pnpm test:stats --top 20       # 最慢的测试列几条
 *
 * The reading and the arithmetic are in `scripts/debug/stats.mjs`; this file is
 * the command line. Exit codes: 0 when everything is inside its budget, 1 when
 * a file's median or the last full run is over budget (over budget is a
 * failure, not a warning), 2 when the arguments make no sense.
 *
 * The record file is only ever read.
 */
import { existsSync } from 'node:fs'
import { BUDGET_MS } from '../src/shared/debug.ts'
import { readRecords, runsFile } from './debug/records.mjs'
import { formatReport, summarize } from './debug/stats.mjs'

const USAGE = `pnpm test:stats [--since 7d] [--json] [--dir <目录>] [--top N]

  --since  只看这段时间之后的记录：30m、2h、7d、2026-12-02 或 ISO 时间
  --json   输出 JSON，便于脚本处理
  --dir    换一个记录目录，默认是仓库里的 .test-runs
  --top    最慢的测试列几条，默认 10`

const UNITS_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }

/** `30m` / `2h` / `7d` / an ISO date → a timestamp; `undefined` when unreadable. */
export function parseSince(text, now = Date.now()) {
  if (text === undefined) return null
  const value = String(text).trim()
  if (!value) return undefined
  const duration = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(value)
  if (duration) return now - Math.round(Number(duration[1]) * UNITS_MS[duration[2]])
  const at = Date.parse(value)
  return Number.isFinite(at) ? at : undefined
}

function fail(message) {
  console.error(message)
  process.exit(2)
}

export function parse(argv) {
  const options = { since: undefined, json: false, dir: undefined, top: 10, help: false }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    const take = (name) => (arg.includes('=') ? arg.slice(name.length + 1) : argv[++index])
    if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--since' || arg.startsWith('--since=')) {
      options.since = take('--since')
      if (options.since === undefined) fail('--since 需要一个时间，例如 7d 或 2026-12-02')
    } else if (arg === '--dir' || arg.startsWith('--dir=')) {
      options.dir = take('--dir')
      if (!options.dir) fail('--dir 需要一个目录')
    } else if (arg === '--top' || arg.startsWith('--top=')) {
      options.top = Number(take('--top'))
      if (!Number.isInteger(options.top) || options.top < 1) fail(`--top 需要正整数，收到 ${options.top}`)
    } else fail(`不认识的参数：${arg}\n\n${USAGE}`)
  }
  return options
}

function main() {
  const options = parse(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return 0
  }
  const since = parseSince(options.since)
  if (since === undefined)
    fail(`看不懂的时间：${options.since}（用 30m、2h、7d 或 2026-12-02T10:00:00Z）`)
  const file = runsFile(options.dir)
  if (!existsSync(file)) {
    // Nothing has run yet is an answer, not an error: the file appears with the
    // first e2e run.
    if (options.json) console.log(JSON.stringify({ records: 0, file, note: '没有记录' }, null, 2))
    else console.log(`没有测试记录：${file}\n先跑一次 pnpm e2e，每条记录会写在这里。`)
    return 0
  }
  const all = readRecords(file)
  const records = since === null ? all : all.filter((record) => Number(record.t) >= since)
  const summary = summarize(records, { budget: BUDGET_MS, top: options.top })
  if (options.json) {
    console.log(JSON.stringify({ ...summary, file, since }, null, 2))
  } else {
    console.log(formatReport(summary, { color: process.stdout.isTTY, top: options.top }))
  }
  return summary.budget.ok ? 0 : 1
}

process.exitCode = main()
