/**
 * `pnpm e2e`: the whole scenario suite, sharded across parallel `node --test`
 * processes (docs/plan/debug-harness.md「快」: all e2e sharded ≤ 8 min).
 *
 * Why a script instead of a flag: node's own `--test-concurrency` runs files in
 * parallel but gives no control over which file lands where, and the one thing
 * that matters here is that the four heaviest files do not land in one shard.
 * The order comes from the history the suite already writes: each file's median
 * wall time in `.test-runs/runs.jsonl` (`scripts/debug/stats.mjs` reads the same
 * numbers for `pnpm test:stats`). A file with no history is estimated as the
 * median of the ones that have some, so the first sharded run is balanced by the
 * serial run's own timings.
 *
 * Three rules the runner keeps:
 *
 * - Build once, before anything starts: four processes must not race a build of
 *   the same output folder.
 * - One `ASIDE_TEST_RUN` for the whole invocation, inherited by every shard, so
 *   `pnpm test:stats` sees one run of the whole suite and compares its wall time
 *   with `BUDGET_MS.e2eAll` — not four single-file runs.
 * - Nothing about a scenario changes for being in a shard: the same node flags,
 *   the same `--import ./scripts/debug/testHook.mjs`, the same reporters. Each
 *   shard gets its own process, its own `run` id and its own temp userData (the
 *   harness makes one per launch, under `/tmp/aside-e2e`), so shards share no
 *   state.
 *
 * Usage:
 *
 *   node scripts/debug/shard.mjs                 # every e2e/*.e2e.mjs
 *   node scripts/debug/shard.mjs rail copy       # only files whose name matches
 *   node scripts/debug/shard.mjs --shards 2 toggles delete
 *   node scripts/debug/shard.mjs --no-build      # reuse the build that is there
 */
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUDGET_MS } from '../../src/shared/debug.ts'
import { parseRecords, repoPath, runsFile } from './records.mjs'
import { fileRuns } from './stats.mjs'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const E2E_DIR = join(ROOT, 'e2e')
const SHARD_LOG_DIR = join(ROOT, '.test-runs', 'shards')

/** The flags of one shard's process: the ones `pnpm e2e` has always passed. */
export const NODE_FLAGS = [
  '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
  '--import',
  './scripts/debug/testHook.mjs',
  '--test',
  '--test-concurrency=1',
  '--test-reporter=spec',
  '--test-reporter-destination=stdout',
  '--test-reporter=./scripts/debug/reporter.mjs',
  '--test-reporter-destination=/dev/null'
]

/**
 * How many shards to use by default: half the machine's cores, at most 4.
 *
 * Half, because each shard drives an Electron plus its fake servers and the
 * machine is somebody's laptop, not a CI box; 4, because past that the launches
 * cost more than the tests (each one is a cold boot) and the 8-minute budget is
 * already met.
 */
export function defaultShards(parallelism = availableParallelism()) {
  return Math.max(1, Math.min(4, Math.floor(parallelism / 2)))
}

/** Every `e2e/*.e2e.mjs`, relative to the repo, sorted. */
export function e2eFiles(dir = E2E_DIR) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.e2e.mjs'))
    .map((name) => relative(ROOT, join(dir, name)).split('\\').join('/'))
    .sort()
}

/**
 * `rail` → `e2e/rail.e2e.mjs`; a path that does not exist is an error, not a skip.
 *
 * Three ways to name a file, tried in this order: the whole path, the file's own
 * stem (`rail` is `rail.e2e.mjs`, not also `motion-rail.e2e.mjs`), then a
 * substring. The stem step is what makes `rail` mean the file a person means;
 * without it the same word picked up every scenario whose name contains it, and
 * a two-shard proof of four files silently became five.
 */
export function resolveSelection(terms, files = e2eFiles()) {
  const selected = []
  for (const term of terms) {
    const asPath = relative(ROOT, resolve(process.cwd(), term)).split('\\').join('/')
    const exact = files.find((file) => file === asPath)
    if (exact) {
      selected.push(exact)
      continue
    }
    const stem = term.replace(/\.e2e\.mjs$/, '')
    const byStem = files.filter((file) => file.replace(/^e2e\//, '').replace(/\.e2e\.mjs$/, '') === stem)
    if (byStem.length === 1) {
      selected.push(byStem[0])
      continue
    }
    const matches = files.filter((file) => file.includes(term))
    if (!matches.length) throw new Error(`没有匹配 ${term} 的 e2e 文件`)
    selected.push(...matches)
  }
  return [...new Set(selected)].sort()
}

const median = (values) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

/**
 * Each file's median wall time from the records, in ms: the same definition
 * `pnpm test:stats` uses for the file budget (one run of a file is from its
 * first record's start to its last record's end).
 */
export function mediansFrom(records) {
  const byFile = new Map()
  for (const run of fileRuns(records)) {
    const current = byFile.get(run.file) ?? []
    current.push(run.ms)
    byFile.set(run.file, current)
  }
  const medians = new Map()
  for (const [file, durations] of byFile) medians.set(file, median(durations))
  return medians
}

/** The records on disk, or none (the first run of a fresh checkout). */
export function readHistory(file = runsFile()) {
  if (!existsSync(file)) return []
  try {
    return parseRecords(readFileSync(file, 'utf8'))
  } catch {
    return []
  }
}

/**
 * Split `files` into `count` shards.
 *
 * The rule is longest-processing-time first: the files that take longest are
 * placed one at a time, each into the shard whose total is smallest so far. It
 * is not optimal bin packing, but on this list — one 40-second file and thirty
 * small ones — it is within a second of optimal and it is obvious to read.
 *
 * Two fallbacks, in this order:
 *
 * - A file with no history is estimated as the median of the files that have
 *   one (30000 ms, `BUDGET_MS.e2eFileMedian`, when nothing is known), so it lands
 *   in the middle of the pack instead of at the end.
 * - With no history at all, every file has the same estimate and the greedy pass
 *   degenerates to round-robin, which is what an unmeasured list deserves.
 *
 * The result is always `min(count, files.length)` non-empty shards, each a list
 * of files in name order, and the shards are ordered by their first file so two
 * runs over the same data produce the same assignment.
 */
export function balance(files, { shards = 1, medians = new Map(), fallbackMs = BUDGET_MS.e2eFileMedian } = {}) {
  const list = [...files]
  const count = Math.max(1, Math.min(shards, list.length || 1))
  if (!list.length) return []
  const known = [...medians.values()].filter((value) => value > 0)
  const middle = known.length ? median(known) : fallbackMs
  const estimate = (file) => medians.get(file) ?? middle
  const bins = Array.from({ length: count }, () => ({ files: [], total: 0 }))
  const ordered = list.sort((a, b) => estimate(b) - estimate(a) || a.localeCompare(b))
  for (const file of ordered) {
    // The lightest shard wins; on a tie the one that comes first, so the same
    // input always produces the same split.
    let target = bins[0]
    for (const bin of bins) if (bin.total < target.total) target = bin
    target.files.push(file)
    target.total += estimate(file)
  }
  return bins.map((bin) => ({ files: bin.files.sort(), estimateMs: Math.round(bin.total) }))
}

/** The `ℹ pass N` / `ℹ fail N` lines node's spec reporter ends a run with. */
export function countsFrom(output) {
  const counts = { pass: 0, fail: 0 }
  for (const line of String(output ?? '').split('\n')) {
    const match = /^ℹ (pass|fail) (\d+)\s*$/.exec(line.trim())
    if (match) counts[match[1]] = Number(match[2])
  }
  return counts
}

function logStream(path) {
  mkdirSync(dirname(path), { recursive: true })
  return createWriteStream(path)
}

/** Run one shard: one `node --test` over its files, its output to its own log. */
function runShard({ index, files, logPath, env, timeoutMs }) {
  return new Promise((resolvePromise) => {
    const started = Date.now()
    const out = logStream(logPath)
    const child = spawn(process.execPath, [...NODE_FLAGS, ...files], {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let tail = ''
    const keep = (chunk) => {
      tail = `${tail}${chunk.toString('utf8')}`
      if (tail.length > 200_000) tail = tail.slice(-100_000)
    }
    child.stdout.on('data', (chunk) => {
      keep(chunk)
      out.write(chunk)
    })
    child.stderr.on('data', (chunk) => {
      keep(chunk)
      out.write(chunk)
    })
    // A shard that never finishes is the whole run hanging: kill it, keep what
    // it printed, and let the summary call it a failure. Waiting is what makes a
    // hang look like an idle machine.
    const timer = setTimeout(() => {
      tail += `\n[shard] ${timeoutMs}ms 没有跑完，已杀掉\n`
      child.kill('SIGKILL')
    }, timeoutMs)
    timer.unref?.()
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      out.end()
      resolvePromise({
        index,
        files,
        logPath,
        code: code ?? 1,
        signal,
        ms: Date.now() - started,
        counts: countsFrom(tail),
        timedOut: signal === 'SIGKILL' && Date.now() - started >= timeoutMs - 1000
      })
    })
  })
}

/** The records this invocation wrote, which are the authoritative numbers. */
function suiteRecords(suite) {
  return readHistory().filter((record) => record.suite === suite)
}

/**
 * The merged summary: one line per shard and one for the whole suite.
 *
 * The per-shard numbers come from what each shard printed (its exit code and
 * node's own counts); the total comes from the records, because that is the
 * history `pnpm test:stats` reads and the two must agree.
 */
export function summaryText({ shards, results, records, wallMs, budgetMs }) {
  const secs = (ms) => `${(ms / 1000).toFixed(1)}s`
  const lines = [`e2e 分片：${shards} 片，${results.reduce((sum, run) => sum + run.files.length, 0)} 个文件`]
  for (const run of results) {
    const verdict = run.code === 0 ? '通过' : run.timedOut ? '超时' : '失败'
    lines.push(
      `  片 ${run.index + 1}：${String(run.files.length).padStart(2)} 个文件，${secs(run.ms)}，` +
        `${run.counts.pass} 通过 ${run.counts.fail} 失败，${verdict}${run.code === 0 ? '' : `（退出码 ${run.code}）`}`
    )
    if (run.code !== 0) lines.push(`    输出：${repoPath(run.logPath)}`)
  }
  const failures = records.filter((record) => !record.ok)
  lines.push(
    `合计：${records.length} 条记录、${new Set(records.map((record) => record.file)).size} 个文件，` +
      `${records.length - failures.length} 通过 ${failures.length} 失败，` +
      `墙钟 ${secs(wallMs)}（预算 ${secs(budgetMs)}${wallMs > budgetMs ? '，超预算' : ''}）`
  )
  for (const failure of failures.slice(0, 10))
    lines.push(`  ✖ ${failure.file} › ${failure.test || '（整个文件）'}：${failure.error ?? ''}`)
  if (failures.length > 10) lines.push(`  …还有 ${failures.length - 10} 条失败，见 pnpm test:stats`)
  const noRecords = results.filter((run) => run.code === 0 && !records.some((record) => run.files.includes(record.file)))
  if (noRecords.length)
    lines.push(`  注意：第 ${noRecords.map((run) => run.index + 1).join('、')} 片跑完但没有写出记录`)
  return lines.join('\n')
}

function parseShardCount(flags) {
  const value = flags.shards
  if (value === undefined) return null
  const count = Number(value)
  if (!Number.isInteger(count) || count < 1) throw new Error(`--shards 需要正整数，收到 ${value}`)
  return count
}

/** `--flag value` / `--flag=value` / a bare term, which selects files. */
export function parseCli(argv) {
  const terms = []
  const flags = { build: true, shards: undefined, timeoutMs: 900_000 }
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token.startsWith('-')) {
      terms.push(token)
      continue
    }
    const [name, inline] = token.replace(/^--?/, '').split('=')
    const value = () => (inline === undefined ? argv[++index] : inline)
    if (name === 'no-build') flags.build = false
    else if (name === 'shards') flags.shards = Number(value())
    else if (name === 'timeout') flags.timeoutMs = Number(value()) * 1000
    else throw new Error(`不认识的参数：${token}`)
  }
  return { terms, flags }
}

async function build() {
  const started = Date.now()
  const result = await new Promise((resolvePromise) => {
    const child = spawn('pnpm', ['-s', 'exec', 'electron-vite', 'build', '--outDir', process.env.ASIDE_E2E_OUT || 'out-e2e'], {
      cwd: ROOT,
      stdio: 'inherit'
    })
    child.on('close', (code) => resolvePromise(code ?? 1))
  })
  if (result !== 0) throw new Error('构建失败，没有跑任何场景')
  return Date.now() - started
}

async function main(argv) {
  const { terms, flags } = parseCli(argv)
  const all = e2eFiles()
  const files = terms.length ? resolveSelection(terms, all) : all
  if (!files.length) throw new Error('没有要跑的 e2e 文件')
  const medians = mediansFrom(readHistory())
  const shards = parseShardCount(flags) ?? defaultShards()
  const bins = balance(files, { shards, medians })
  if (flags.build) {
    const built = await build()
    console.log(`构建完成：${(built / 1000).toFixed(1)}s`)
  }
  const suite = String(Date.now())
  const env = { ...process.env, ASIDE_TEST_RUN: suite }
  const started = Date.now()
  mkdirSync(SHARD_LOG_DIR, { recursive: true })
  const runs = bins.map((bin, index) =>
    runShard({
      index,
      files: bin.files,
      logPath: join(SHARD_LOG_DIR, `${suite}-${index + 1}.log`),
      env,
      timeoutMs: flags.timeoutMs
    })
  )
  console.log(
    `e2e：${files.length} 个文件，${bins.length} 片（${bins.map((bin) => bin.files.length).join('+')}），` +
      `ASIDE_TEST_RUN=${suite}`
  )
  const results = await Promise.all(runs)
  const wallMs = Date.now() - started
  const records = suiteRecords(suite)
  console.log(summaryText({ shards: bins.length, results, records, wallMs, budgetMs: BUDGET_MS.e2eAll }))
  return results.some((run) => run.code !== 0) ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2)).catch((error) => {
    console.error(`[shard] ${error?.message ?? error}`)
    return 1
  })
}
