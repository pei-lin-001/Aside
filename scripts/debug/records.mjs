/**
 * The files a test run leaves behind: `.test-runs/runs.jsonl` and the failure
 * bundles beside it (docs/plan/debug-harness.md §C).
 *
 * This file is the one place the format lives. The writer (`reporter.mjs`) and
 * the reader (`scripts/test-stats.mjs`) both import it, so a record cannot mean
 * one thing when it is written and another when it is read, and a unit test can
 * drive the naming, the parsing and the statistics without a window.
 *
 * A record is one line, one test:
 *
 *   { t, file, test, ms, ok, error?, bundle?, build, run, motion?, settleMs,
 *     settleCalls?, settleBy?, settleTop?, suite? }
 *
 * - `t` is when the test ended; `ms` is the test's own time (body plus its
 *   `t.after` cleanups, which is what node itself counts).
 * - `settleMs` is how long the bridge's `settle()` calls made the test wait in
 *   total. A total answers 「这个测试慢了」 but not 「等的是什么」, so the three
 *   fields beside it name the cost: `settleCalls` how many calls, `settleBy` ms
 *   per signal (each call charged to the signal that went quiet last), and
 *   `settleTop` the three slowest calls as `{ ms, signal, pending }`. A record
 *   written before those existed reads as a test that waited and left no
 *   attribution; nothing is ever rewritten to add them.
 * - `build` identifies what was under test: a hash of the e2e build's mtime and
 *   size, or git HEAD plus a dirty flag when no build is there. The old build
 *   of new source is the failure mode that reads like a product bug (see
 *   e2e/README.md), so a record has to say which build it was.
 * - `run` identifies one execution of one file (its own process), `suite` one
 *   whole `pnpm e2e` invocation. Per-file medians and the full run's wall time
 *   both need the grouping, and neither can be guessed from timestamps alone.
 * - `motion` is the animation speed the page actually ran at: `fast` (ten times
 *   the reader's, what a launch does unless the file asks otherwise) or `real`.
 *   A test that launched two apps can have both, comma-separated. A slow test at
 *   the reader's speed and a slow one at ten times that are different facts, and
 *   the duration alone cannot tell them apart. Records written before the field
 *   existed have none; nothing is ever rewritten to add it.
 *
 * A reader skips lines it cannot parse: a crash mid-append leaves half a line,
 * and one bad line must not make `pnpm test:stats` useless.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const RUNS_DIR_NAME = '.test-runs'
export const RUNS_FILE_NAME = 'runs.jsonl'
export const FAIL_DIR_NAME = 'fail'

/** Where records go; a scenario can point this elsewhere to keep them out of the repo. */
export function runsDir(dir = process.env.ASIDE_TEST_RUNS_DIR || join(ROOT, RUNS_DIR_NAME)) {
  return dir
}

export const runsFile = (dir) => join(runsDir(dir), RUNS_FILE_NAME)
export const failDir = (dir) => join(runsDir(dir), FAIL_DIR_NAME)

/** A path as the records say it: relative to the repo, forward slashes. */
export function repoPath(file, root = ROOT) {
  if (!file) return ''
  const rel = relative(root, file)
  return (rel.startsWith('..') ? file : rel).split('\\').join('/')
}

/** `20261202-101530`, sortable, the same shape the debug sessions use. */
export function stamp(now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

/** A folder name for a test: readable, no separators, bounded. CJK is kept. */
export function slug(text, max = 60) {
  const clean = String(text ?? '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return clean.slice(0, max).replace(/-+$/, '') || 'test'
}

/** What a bundle folder is called: `<when>-<test>`, unique within the second. */
export function bundleName(when, test, taken) {
  const base = `${stamp(new Date(when))}-${slug(test)}`
  if (!taken?.has(base)) return base
  for (let index = 2; index < 100; index++) {
    const candidate = `${base}-${index}`
    if (!taken.has(candidate)) return candidate
  }
  return `${base}-${Date.now().toString(36)}`
}

// ---------------------------------------------------------------------------
// Line formats
// ---------------------------------------------------------------------------

/**
 * The line a failure is about: the message, never a stack frame.
 *
 * Node wraps a test's error in `ERR_TEST_FAILURE`, so the cause is what the
 * scenario actually threw. Messages that span lines keep their first one.
 */
export function firstLine(error) {
  if (!error) return ''
  const inner = error.cause ?? error
  const text = String(inner?.message ?? inner ?? error.message ?? error)
  const first = text.split('\n').map((line) => line.trim()).filter(Boolean)[0] ?? ''
  // A message that is nothing but the wrapper says nothing; the type at least
  // says what kind of thing went wrong.
  return first.replace(/^Error \[ERR_TEST_FAILURE\]: /, '') || String(inner?.name ?? 'Error')
}

/** One record object, with the fields a reader needs and nothing else. */
export function makeRecord(
  { file, test, ms, ok, error, bundle, bundleMs, build, run, motion, settleMs, settleCalls, settleBy, settleTop, suite },
  now = Date.now()
) {
  return {
    t: now,
    file: repoPath(file),
    test: String(test ?? ''),
    ms: Math.round(Number(ms) || 0),
    ok: Boolean(ok),
    ...(ok ? {} : { error: firstLine(error) }),
    ...(bundle ? { bundle } : {}),
    ...(bundleMs === undefined ? {} : { bundleMs: Math.round(bundleMs) }),
    build: String(build ?? 'unknown'),
    run: String(run ?? ''),
    // Only when the recorder read it: a line that said `motion: ''` would look
    // like a launch at no speed at all, which is a different fact from 「没记」.
    ...(motion ? { motion: String(motion) } : {}),
    ...(settleMs === undefined ? {} : { settleMs: Math.round(settleMs) }),
    // The attribution is written only when the recorder could read it: a line
    // that promised a breakdown of `{}` would look like a test that waited on
    // nothing, which is a different fact from 「没记」.
    ...(settleCalls ? { settleCalls: Math.round(Number(settleCalls) || 0) } : {}),
    ...(settleBy && Object.keys(settleBy).length
      ? { settleBy: Object.fromEntries(Object.entries(settleBy).map(([signal, value]) => [signal, Math.round(Number(value) || 0)])) }
      : {}),
    ...(settleTop?.length ? { settleTop: settleTop.map(normalizeTop) } : {}),
    ...(suite ? { suite } : {})
  }
}

/** One `settleTop` entry as a record keeps it: ms rounded, the rest as given. */
function normalizeTop(call) {
  return {
    ms: Math.round(Number(call?.ms) || 0),
    signal: call?.signal ?? null,
    pending: Array.isArray(call?.pending) ? call.pending.map(String) : []
  }
}

/** Append one record. One write per line, so no two processes interleave. */
export function appendRecord(record, { dir } = {}) {
  const file = runsFile(dir)
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${JSON.stringify(record)}\n`)
}

/** The records in a file, oldest first; unreadable lines are skipped. */
export function readRecords(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  return parseRecords(text)
}

export function parseRecords(text) {
  const records = []
  for (const line of String(text ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const value = JSON.parse(trimmed)
      if (value && typeof value === 'object') records.push(value)
    } catch {
      // A half-written line from a run that died: not a record.
    }
  }
  return records
}

// ---------------------------------------------------------------------------
// Build tag
// ---------------------------------------------------------------------------

/**
 * What was under test, as one short string.
 *
 * The e2e build's fingerprint comes first. The entry file's mtime and size
 * change on every rebuild, so two runs of one build share a tag and two builds
 * of one source do not. When there is no build (a unit-test record), git HEAD
 * plus a dirty flag is the next best answer; `--no-optional-locks` keeps
 * `git status` from touching the index while it looks.
 */
export function buildTag({ root = ROOT, env = process.env, cache = null } = {}) {
  if (cache && cache.tag) return cache.tag
  const out = join(root, env.ASIDE_E2E_OUT || 'out-e2e', 'main', 'index.js')
  let tag = 'unknown'
  try {
    const { mtimeMs, size } = statSync(out)
    tag = `out-${createHash('sha1').update(`${Math.round(mtimeMs)}:${size}`).digest('hex').slice(0, 8)}`
  } catch {
    const head = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' })
    const sha = head.status === 0 ? head.stdout.trim() : ''
    if (sha) {
      const status = spawnSync('git', ['status', '--porcelain', '--no-optional-locks'], {
        cwd: root,
        encoding: 'utf8'
      })
      tag = `git-${sha}${status.status === 0 && status.stdout.trim() ? '-dirty' : ''}`
    }
  }
  if (cache) cache.tag = tag
  return tag
}

/**
 * One execution of one file: this process, from when it started.
 *
 * Computed once: the start is the same for every test of a file, and a value
 * that drifted by a millisecond per call would split one file's records into
 * two runs — which is exactly what per-file medians group by.
 */
let thisRun
export function runId(pid = process.pid, startedAt = null) {
  if (pid === process.pid && startedAt === null) {
    thisRun ??= `${pid}@${Date.now() - Math.round(process.uptime() * 1000)}`
    return thisRun
  }
  return `${pid}@${startedAt ?? Date.now() - Math.round(process.uptime() * 1000)}`
}

/** One whole `pnpm e2e` invocation, when the script that started it says so. */
export const suiteId = (env = process.env) => env.ASIDE_TEST_RUN || undefined
