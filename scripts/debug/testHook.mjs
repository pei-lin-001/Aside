/**
 * Every e2e test leaves a record, and a failed one leaves the scene
 * (docs/plan/debug-harness.md §C).
 *
 * The e2e files are not edited for this: the `e2e` script loads this module with
 * `--import`, and `e2e/harness.mjs` imports it as well, so a file run by hand
 * (`node --test e2e/rail.e2e.mjs`) behaves the same. It registers one
 * `afterEach`, which node calls while the test's own `t.after` cleanups are
 * still ahead of it — that ordering is the whole trick: the app is still open
 * when the bundle is written, and the test file is still closed by its own code.
 *
 * Two rules:
 *
 * - Nothing here may throw. A broken recorder that fails a test it was watching
 *   is worse than no recorder, so every step is guarded and the guard prints one
 *   line instead.
 * - The bundle has a deadline (`BUDGET_MS.failBundle`): a scene that takes ten
 *   seconds to collect is a scene nobody waits for. Every piece is raced against
 *   what is left of the budget, and whatever arrived is written.
 *
 * The apps under test register themselves here (`registerApp`), because only the
 * harness knows which app a test launched and whether it is still open.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach } from 'node:test'
import { BUDGET_MS } from '../../src/shared/debug.ts'
import {
  appendRecord,
  buildTag,
  bundleName,
  failDir,
  makeRecord,
  repoPath,
  runId,
  suiteId
} from './records.mjs'
import { mergeSettleStats, settleCostOf, settleStatsOf } from './harnessHelpers.mjs'

/** Shared even when this module is instantiated twice (two specifiers, one file). */
const REGISTRY = Symbol.for('aside.e2e.apps')
const STARTED = Symbol.for('aside.e2e.started')
const INSTALLED = Symbol.for('aside.e2e.hookInstalled')

const apps = () => (globalThis[REGISTRY] ??= [])

/** Called by the harness for every app it launches in this test. */
export function registerApp(handle) {
  apps().push(handle)
}

/**
 * Resolve with the promise's value, or with `undefined` once `ms` has passed.
 *
 * A rejection is part of the answer, not an error: a page that closed under a
 * screenshot must not turn into an unhandled rejection in the test process.
 */
function settleSoon(promise, ms) {
  const value = Promise.resolve(promise).then(
    (result) => ({ ok: true, result }),
    (error) => ({ ok: false, error })
  )
  return Promise.race([
    value,
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ late: true }), Math.max(0, ms))
      timer.unref?.()
    })
  ]).then((outcome) => (outcome.late ? undefined : outcome.result))
}

/** `git`/`stat` once per test process, not once per test. */
const build = { tag: '' }

/** The `<time>-<test>` folder for this failure, made once. */
function makeBundleDir(test) {
  const base = failDir()
  mkdirSync(base, { recursive: true })
  const name = bundleName(Date.now(), test, new Set())
  const dir = join(base, name)
  mkdirSync(dir, { recursive: true })
  return { dir, path: repoPath(dir) }
}

const write = (dir, name, text) => {
  try {
    writeFileSync(join(dir, name), text)
  } catch {
    // A folder that vanished mid-write is not worth failing a test over.
  }
}

/** The renderer's bridge data, as one round trip; `null` when there is no bridge. */
function bridgeState(page, timeout) {
  return settleSoon(
    page.evaluate(() => {
      const debug = window.__asideDebug
      if (!debug) return null
      let snapshot = null
      let events = null
      try {
        snapshot = debug.snapshot()
      } catch (error) {
        snapshot = { error: String(error && error.message ? error.message : error) }
      }
      try {
        events = debug.events()
      } catch (error) {
        events = [{ kind: 'error', t: Date.now(), source: 'renderer', message: String(error) }]
      }
      return { snapshot, events }
    }),
    timeout
  )
}

/**
 * Write what the window looked like at the failure, into `<dir>`.
 *
 * The pieces are collected together, oldest deadline first: the screenshot is
 * the slow one, and a snapshot that arrives after the budget is gone is worth
 * nothing.
 */
async function writeBundle(handle, dir, error) {
  const deadline = Date.now() + BUDGET_MS.failBundle
  const left = () => Math.max(0, deadline - Date.now())
  const shot = handle.page
    ? settleSoon(handle.page.screenshot({ path: join(dir, 'screenshot.png'), timeout: left() }), left())
    : Promise.resolve(undefined)
  const state = handle.page ? bridgeState(handle.page, left()) : Promise.resolve(null)
  const [, bridged] = await Promise.all([shot, state])
  if (bridged) {
    if (bridged.snapshot) write(dir, 'snapshot.json', `${JSON.stringify(bridged.snapshot, null, 2)}\n`)
    if (bridged.events) write(dir, 'events.json', `${JSON.stringify(bridged.events, null, 2)}\n`)
  }
  write(dir, 'console-renderer.log', `${(handle.consoleLines ?? []).join('\n')}\n`)
  write(dir, 'console-main.log', `${(handle.mainLines ?? []).join('\n')}\n`)
  write(dir, 'error.txt', error ? `${error}\n` : '')
}

/** One failed test: the scene, and the record's pointer to it. */
async function recordFailure(handles, t) {
  const open = handles.filter((handle) => !handle.closed && handle.page)
  let bundle
  let bundleMs
  if (open.length) {
    try {
      const made = makeBundleDir(t.fullName)
      const before = Date.now()
      await writeBundle(open[0], made.dir, errorText(t.error))
      bundleMs = Date.now() - before
      // A folder with no screenshot is not a bundle: it is what a page that had
      // already gone leaves behind. The record then promises nothing, instead of
      // pointing at a scene nobody can look at.
      bundle = existsSync(join(made.dir, 'screenshot.png')) ? made.path : undefined
    } catch (error) {
      report(`打包失败现场失败：${String(error)}`)
    }
  }
  report(`失败现场：${bundle ?? '（没有可拍的应用或截图没写成）'}`)
  return { bundle, bundleMs }
}

function report(message) {
  try {
    console.log(`[test-runs] ${message}`)
  } catch {
    // Nothing to do; a closed stdout is not a reason to fail a test.
  }
}

/** The error's own text — its stack — for `error.txt`: the bundle is where the detail goes. */
function errorText(error) {
  if (!error) return ''
  const inner = error.cause ?? error
  return String(inner?.stack ?? inner?.message ?? inner ?? error)
}

/** The record's settle fields with nothing in them. */
function emptySettleStats() {
  return { settleMs: 0, settleCalls: 0, settleBy: {}, settleTop: [] }
}

/**
 * The ring's settle events as the record's fields.
 *
 * The same charge rule as the ledger's (`settleCostOf`: the signal that went
 * quiet last owns the wait), because a total that is summed one way here and
 * another way there would disagree with itself on the same run.
 */
function settleStatsFromEvents(events) {
  const stats = emptySettleStats()
  if (!Array.isArray(events)) return stats
  for (const event of events) {
    const result = event?.kind === 'settle' ? event.result : null
    if (!result || typeof result.waitedMs !== 'number') continue
    const ms = Math.max(0, Math.round(result.waitedMs))
    const signal = settleCostOf(result)
    stats.settleMs += ms
    stats.settleCalls += 1
    if (signal) stats.settleBy[signal] = (stats.settleBy[signal] ?? 0) + ms
    stats.settleTop.push({ ms, signal, pending: [...(result.pending ?? [])] })
  }
  stats.settleTop.sort((a, b) => b.ms - a.ms)
  if (stats.settleTop.length > 3) stats.settleTop.length = 3
  return stats
}

/**
 * What the bridge's `settle()` calls cost this test: total, count, per signal,
 * and the slowest calls.
 *
 * Two sources, and the larger total wins: the in-page ledger (`harnessHelpers.mjs`
 * adds every `settle(page)` / `goto(page)` / `act(page)` to it, and it survives a
 * page that closed while the record was still being written), and the event ring
 * (which also holds the settles a scenario called on `window.__asideDebug`
 * directly). Neither is the whole story alone; whichever it is, the breakdown
 * is read from the same source as the total, so a test's signals add up to its
 * `settleMs`. The count is the source's own too, which is why it can be read as
 * 「一次 settle 平均等了多久」.
 */
async function settleStats(handles) {
  let ledger = emptySettleStats()
  for (const handle of handles) ledger = mergeSettleStats([ledger, settleStatsOf(handle.page)])
  let best = ledger
  for (const handle of handles) {
    if (!handle.page || handle.closed) continue
    const events = await settleSoon(
      handle.page.evaluate(() => window.__asideDebug?.events?.() ?? []),
      500
    )
    const ring = settleStatsFromEvents(events)
    if (ring.settleMs > best.settleMs) best = ring
  }
  return best
}

/**
 * Whether this test is one of the e2e scenarios.
 *
 * The harness is imported by `tests/e2eReap.test.mjs` too (for `leftoverTargets`,
 * a pure function), and that unit test must not write a record: `runs.jsonl` is
 * the history of the e2e suite, and a unit test in it would show up in
 * `pnpm test:stats` as a file nobody can run. The repo's own rule for what an
 * e2e scenario is — a file named `*.e2e.mjs` — is what this reads, so a
 * throwaway scenario outside `e2e/` (a check that the bundle works) is
 * recorded too, and a unit test is not.
 */
const isScenario = (file) => Boolean(file) && file.endsWith('.e2e.mjs')

function install() {
  if (globalThis[INSTALLED]) return
  globalThis[INSTALLED] = true
  beforeEach((t) => {
    if (!isScenario(t.filePath)) return
    t[STARTED] = performance.now()
  })
  afterEach(async (t) => {
    const file = t.filePath ?? ''
    // A test this hook was not started for (a unit test importing the harness
    // for one of its pure functions) is not recorded at all: `runs.jsonl` is the
    // history of the e2e suite.
    if (!isScenario(file)) return
    const startedAt = t[STARTED]
    if (startedAt === undefined) return
    const handles = apps().splice(0)
    const failed = !t.passed
    // The animation speed the page really ran at, per app and joined (`fast`,
    // `real`, `fast,real`). Read from the handles the tests registered, because
    // only the harness knows what a launch decided; a test with no app leaves it
    // empty and the record says nothing rather than guessing.
    const motion = [...new Set(handles.map((handle) => handle.motion).filter(Boolean))].join(',')
    // The scene first, while the app is still open: the test's own `t.after`
    // runs after this hook and is what closes it. A bundle taken later would be
    // a screenshot of a window that is already gone.
    let bundle
    let bundleMs
    if (failed) ({ bundle, bundleMs } = await recordFailure(handles, t))
    // The settle numbers are read here for the same reason as the scene: after
    // the cleanups the page is gone and its event ring with it.
    const settleReadAt = performance.now()
    const { settleMs, settleCalls, settleBy, settleTop } = await settleStats(handles)
    const recorderMs = (bundleMs ?? 0) + (performance.now() - settleReadAt)
    // The record comes last, after the cleanups: node runs `t.after` callbacks
    // in registration order, and this one is the last registered.
    t.after(async () => {
      try {
        if (!build.tag) build.tag = buildTag()
        appendRecord(
          makeRecord({
            file,
            test: t.fullName,
            ok: !failed,
            // Cleanups included (they are what a slow close costs a run), the
            // recorder's own work excluded: a failing test must not look slower
            // than a passing one just because it left a bundle behind.
            ms: performance.now() - startedAt - recorderMs,
            error: t.error,
            bundle,
            bundleMs,
            build: build.tag,
            run: runId(),
            motion,
            settleMs,
            settleCalls,
            settleBy,
            settleTop,
            suite: suiteId()
          })
        )
      } catch (error) {
        report(`记录失败：${String(error)}`)
      }
    })
  })
}

install()
