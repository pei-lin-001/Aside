/**
 * The node:test reporter for e2e runs (docs/plan/debug-harness.md §C).
 *
 * Why a reporter at all: the records must cover every e2e file without editing
 * thirty of them, and this is the only place that sees every file — including
 * one that leaves no test behind. Those are exactly the runs a person is
 * looking for when something is wrong, so they are recorded too.
 *
 * The per-test half (screenshot, snapshot, event ring, the record itself) is
 * done inside the test's own process by `testHook.mjs`, which is where the app
 * the test launched lives. This file is the other half, and it exists for the
 * cases the hook cannot cover:
 *
 * - a file that never loaded (a syntax error, a bad import): no test ran, so
 *   there is no test to blame, and the record says so (`test` empty);
 * - a file whose process died mid-test (`process.exit`, a crash): the tests
 *   before it are recorded, the one that killed it is not, and node's verdict on
 *   the file is the only trace of it anywhere in the run.
 *
 * It writes nothing to the run's output: `--test-reporter=spec` keeps the
 * screen exactly as it was, and this one is sent to /dev/null.
 */
import { appendRecord, buildTag, makeRecord } from './records.mjs'

/**
 * The first useful line the file printed about itself.
 *
 * A file that cannot be loaded fails with node's placeholder (`'test failed'`)
 * and explains itself on stderr instead — `SyntaxError: Unexpected token '('`,
 * `Cannot find module …`. Keeping the placeholder would put 「test failed」 in
 * the history for every broken file, which is the same as saying nothing.
 */
function fileFailureLine(events, file) {
  for (const event of events) {
    if (event.type !== 'test:stderr' || event.data?.file !== file) continue
    for (const line of String(event.data.message ?? '').split('\n')) {
      const text = line.trim()
      if (!text || text.startsWith('node:')) continue
      if (/^(SyntaxError|TypeError|ReferenceError|RangeError|Error|Cannot find|ERR_)/.test(text)) return text
    }
  }
  return '文件没有跑完'
}

/** The file's own entry: node names it after the file, at nesting 0. */
export function isFileEntry(data) {
  return data?.nesting === 0 && String(data?.name ?? '').endsWith('.mjs')
}

/**
 * What the events say about each file: how it ended, and whether it ended at
 * all.
 *
 * Node reports a file in three ways, and the difference between them is the
 * whole point of this function:
 *
 * - `complete` on the file's entry means the file finished. Whether its tests
 *   passed is theirs to say (the hook records each one), so a file with a
 *   failing test still completes.
 * - `fail` on the file's entry means the file itself broke — a syntax error, a
 *   test that called `process.exit`, a crash in the runner. No test is to
 *   blame, and often no test record exists at all.
 * - `enqueue` without a `complete` means the file was started and its process
 *   died under it.
 *
 * All three are answers to 「did this file get recorded?」, which is what the
 * reporter adds a record for when the hook could not.
 */
export function fileVerdicts(events) {
  const files = new Map()
  const ensure = (file) => {
    if (!files.has(file))
      files.set(file, { file, completed: false, failed: false, error: undefined, ms: 0 })
    return files.get(file)
  }
  for (const event of events) {
    const data = event.data ?? {}
    if (!isFileEntry(data)) continue
    const file = data.file ?? data.entryFile
    if (!file) continue
    const verdict = ensure(file)
    if (event.type === 'test:enqueue') continue
    if (event.type === 'test:complete') {
      verdict.completed = true
      verdict.ms = Math.round(data.details?.duration_ms ?? verdict.ms)
      continue
    }
    if (event.type === 'test:fail') {
      verdict.failed = true
      // A file that broke before it could finish has no `complete`, and its
      // `fail` is the only place its duration is: a record with `ms: 0` would
      // read as instantaneous.
      verdict.ms = Math.round(data.details?.duration_ms ?? verdict.ms)
      // Node's message for a file is `'test failed'`, a placeholder that says
      // nothing. The file's own output is where the reason is (`SyntaxError: …`
      // on stderr), so that is what a record keeps when there is no better error.
      const own = data.details?.error
      verdict.error =
        own && String(own.message ?? own) !== 'test failed' ? own : new Error(fileFailureLine(events, file))
    }
  }
  // A file enqueued and never completed died mid-run: its record is missing for
  // the same reason a broken file's is, and it is just as invisible otherwise.
  return [...files.values()].filter((verdict) => verdict.failed || !verdict.completed)
}

/**
 * The `file` values a hook record wrote at or after `since`.
 *
 * The hook's `file` is relative to the repo and node's is absolute; comparing
 * both through `repoPath` keeps one file from looking like two.
 */
export function filesRecordedSince(since, records) {
  const files = new Set()
  for (const record of records) if (Number(record.t) >= since) files.add(record.file)
  return files
}

/**
 * The record for a file that failed as a file: no test name, because no test is
 * to blame.
 *
 * `verdict.error` is node's own for a file that broke; a file whose process died
 * mid-test leaves no error of its own, so that case says what happened instead
 * of pretending a test threw something.
 */
export function brokenFileRecord(verdict, { build, run }, now = Date.now()) {
  return makeRecord(
    {
      file: verdict.file,
      test: '',
      ms: verdict.ms,
      ok: false,
      error: verdict.error ?? new Error('文件没有跑完：进程中途退出'),
      build,
      run
    },
    now
  )
}
export default async function* reporter(source) {
  const startedAt = Date.now()
  const events = []
  for await (const event of source) {
    events.push(event)
    const message = event.data?.message
    // The reporters are chained, so one of them has to keep the process's own
    // output: without this a scenario's `console.log` would vanish from the run.
    if ((event.type === 'test:stdout' || event.type === 'test:stderr') && message) yield message
  }
  try {
    // Node's own verdict on the file: the hook records tests, and a file can
    // fail without one of them — a syntax error, a `process.exit`, a process
    // killed mid-test. Nothing else in the run would say so.
    const verdicts = fileVerdicts(events)
    if (!verdicts.length) return
    const build = buildTag()
    for (const verdict of verdicts) appendRecord(brokenFileRecord(verdict, { build, run: `reporter@${startedAt}` }))
  } catch {
    // A record is not worth failing the run it describes.
  }
}
