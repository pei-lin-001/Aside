#!/usr/bin/env node
/**
 * `pnpm diag`: what the local diagnostics log says happened (docs/plan/debug-
 * harness.md §D, S6). Run it when a reader reports 「刚才卡了一下」 or an error
 * with no clue attached.
 *
 *   pnpm diag                        # the whole folder, last 20 MB of history
 *   pnpm diag --since 2h             # 30m / 2h / 1d, or an ISO timestamp
 *   pnpm diag --json                 # the same answer, for a script
 *   pnpm diag --dir <folder>         # somewhere else than the app's own folder
 *
 * The folder is only ever read. Without `--dir` it is resolved the way Electron
 * resolves `app.getPath('userData')` for this app, which is read-only work too;
 * nothing here writes, deletes or moves anything.
 *
 * This file holds the argument parsing and the exit codes; the walk and the
 * layout are in `src/main/diagnostics/summary.ts` so the unit test can drive
 * them without a process.
 */
import { existsSync } from 'node:fs'
import { BUDGET_MS } from '../src/shared/debug.ts'
import {
  diagDirFor,
  formatSummary,
  parseSince,
  summarizeDir
} from '../src/main/diagnostics/summary.ts'

const USAGE = `pnpm diag [--dir <目录>] [--since 2h|1d|<ISO 时间>] [--json]

  --dir    日志目录，默认是应用的 userData/diagnostics（只读）
  --since  只看这个时间之后的记录，例如 30m、2h、1d、2026-12-02T10:00:00Z
  --json   输出 JSON，便于脚本处理`

function fail(message) {
  console.error(message)
  process.exit(2)
}

function parse(argv) {
  const options = { dir: undefined, since: undefined, json: false, help: false }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--dir' || arg.startsWith('--dir=')) {
      options.dir = arg.includes('=') ? arg.slice('--dir='.length) : argv[++index]
      if (!options.dir) fail('--dir 需要一个目录')
    } else if (arg === '--since' || arg.startsWith('--since=')) {
      options.since = arg.includes('=') ? arg.slice('--since='.length) : argv[++index]
      if (!options.since) fail('--since 需要一个时间，例如 2h 或 2026-12-02')
    } else fail(`不认识的参数：${arg}\n\n${USAGE}`)
  }
  return options
}

async function main() {
  const options = parse(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return
  }
  const since = parseSince(options.since)
  if (since === undefined) fail(`看不懂的时间：${options.since}（用 30m、2h、1d 或 2026-12-02T10:00:00Z）`)
  const dir = options.dir ?? diagDirFor(process.platform, process.env)
  if (!existsSync(dir)) {
    // An empty folder and a missing one are the same answer to the reader's
    // question, and the second one usually means the app has not been started.
    console.log(`没有诊断日志：${dir}`)
    process.exit(0)
  }
  let summary
  try {
    summary = await summarizeDir(dir, { since })
  } catch (error) {
    fail(`读不了 ${dir}：${error instanceof Error ? error.message : String(error)}`)
  }
  if (options.json) {
    console.log(JSON.stringify({ ...summary, budgetMs: BUDGET_MS.diagSummary, overBudget: summary.ms > BUDGET_MS.diagSummary }, null, 2))
  } else {
    console.log(formatSummary(summary, { overBudgetMs: summary.ms }))
  }
  // Over budget is a failure, not a warning (src/shared/debug.ts): a check that
  // is too slow gets skipped, and a skipped check is no check.
  if (summary.ms > BUDGET_MS.diagSummary) process.exit(1)
}

await main()
