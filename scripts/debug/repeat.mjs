/**
 * `pnpm dbg repeat <e2e 文件> -n N`: is this test flaky, and what does it say
 * when it fails?
 *
 * Runs the file N times with `node --test`, one run after another (the point is
 * the same conditions each time), and reports the failure rate, each failure's
 * first error line and the failure bundle the harness left.
 *
 * The bundles are written by the harness itself into
 * `.test-runs/fail/<time>-<test>/` (see scripts/debug/testHook.mjs), and every
 * run's records go into `runs.jsonl` like any other, so a repeat also shows up
 * in `pnpm test:stats` as a failure rate rather than as a thing that happened
 * once.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { failDir } from './records.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const FAIL_DIR = failDir()

/** The line a failure is about: the assertion or the error type, not a stack frame. */
export function firstErrorLine(output) {
  const lines = String(output ?? '').split('\n')
  for (const line of lines) {
    const text = line.trim()
    if (!text) continue
    if (/^(not ok|✖|# fail)/.test(text)) continue
    if (/^(AssertionError|Error|TypeError|RangeError|ReferenceError|SyntaxError|DOMException)\b/.test(text))
      return text
  }
  // A run that timed out or died says nothing useful; the last words are what
  // there is, and they are better than an empty field.
  const tail = lines.map((line) => line.trim()).filter(Boolean).slice(-3)
  return tail.join(' / ')
}

/** The bundles written during one run, newest first. */
export function bundlesSince(startedAt) {
  if (!existsSync(FAIL_DIR)) return []
  return readdirSync(FAIL_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ path: join(FAIL_DIR, entry.name), at: statSync(join(FAIL_DIR, entry.name)).mtimeMs }))
    .filter((entry) => entry.at >= startedAt)
    .sort((a, b) => b.at - a.at)
    .map((entry) => entry.path)
}

export async function runRepeat(file, flags) {
  if (!file) throw new Error('repeat 需要一个 e2e 文件')
  const path = resolve(process.cwd(), file)
  if (!existsSync(path)) throw new Error(`没有这个文件：${path}`)
  const runs = Number(flags.n ?? 1)
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`-n 需要正整数，收到 ${flags.n}`)
  const timeoutMs = flags.timeout === undefined ? 600_000 : Number(flags.timeout) * 1000

  const results = []
  const started = Date.now()
  for (let index = 0; index < runs; index += 1) {
    const runStarted = Date.now()
    const result = spawnSync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--test', path],
      { cwd: ROOT, encoding: 'utf8', timeout: timeoutMs, env: process.env }
    )
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
    const ok = result.status === 0
    results.push({
      run: index + 1,
      ok,
      ms: Date.now() - runStarted,
      ...(ok
        ? {}
        : {
            firstError: result.error?.message?.includes('ETIMEDOUT') ? `超时 ${timeoutMs}ms` : firstErrorLine(output),
            bundles: bundlesSince(runStarted)
          })
    })
  }

  const failures = results.filter((entry) => !entry.ok)
  return {
    data: {
      file: path,
      runs,
      failures: failures.length,
      rate: runs ? failures.length / runs : 0,
      totalMs: Date.now() - started,
      results
    },
    ms: Date.now() - started,
    overBudget: false
  }
}
