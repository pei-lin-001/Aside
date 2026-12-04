/**
 * What `pnpm dbg` says about itself: one line per call, and the summary a person
 * reads to find out whether the tool was any good this week.
 *
 * The tool is used by several workers at once, and a worker's memory of 「那个
 * 命令不好用」 arrives too late to change anything. So the CLI writes the fact
 * down instead of asking anyone to remember it:
 *
 *   { ts, who, cmd, args, ok, exit, ms, overBudget, error? }
 *
 * and `pnpm dbg note` adds the sentence a line of numbers cannot carry:
 *
 *   { ts, who, note, kind, cmd? }
 *
 * Both live in `.test-runs/dbg-calls.jsonl`, beside the e2e records and ignored
 * by git. The file is append-only and every line stands alone, so a call that
 * dies mid-write costs one line and never the history.
 *
 * Everything here is pure except the two writers and the one reader: the summary
 * is a function of the records, so a test can pin the numbers a person reads
 * without starting an app or touching the real file.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runsDir } from './records.mjs'

export const CALLS_FILE_NAME = 'dbg-calls.jsonl'

/** The three things a note can be about; anything else is a typo, not a fourth. */
export const NOTE_KINDS = ['clumsy', 'wrong', 'missing']

/** How many failures the summary carries: enough to see a pattern, short enough to read. */
export const FAILURE_LIMIT = 30

/** An error's message is one line of evidence, not a stack: the first 300 characters. */
const MESSAGE_MAX = 300

/** Where the lines go; a scenario can point the whole record set elsewhere. */
export const callsFile = (dir) => join(runsDir(dir), CALLS_FILE_NAME)

/** One line's worth of text: collapsed whitespace, trimmed, bounded. */
function clip(value, max = MESSAGE_MAX) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback)

/** The worker that typed the command; the lead when nobody said. */
export const callerName = (env = process.env) => clip(env.PI_WORKER_NAME, 80) || 'lead'

/**
 * One call, as the log keeps it.
 *
 * `ok` is the command's own verdict (`false` also covers an over-budget run that
 * printed a good answer), while `exit` is the process exit code — the two differ
 * exactly where a check was too slow, and that difference is why both are here.
 */
export function makeCallRecord(input, now = Date.now()) {
  const error = clip(input?.error)
  return {
    ts: new Date(now).toISOString(),
    who: clip(input?.who, 80) || 'lead',
    cmd: clip(input?.cmd, 40),
    args: Array.isArray(input?.args) ? input.args.map((arg) => String(arg)) : [],
    ok: input?.ok !== false,
    exit: Math.round(finite(input?.exit)),
    ms: Math.max(0, Math.round(finite(input?.ms))),
    overBudget: input?.overBudget === true,
    ...(error ? { error } : {})
  }
}

/**
 * One sentence from a worker. `kind` defaults to `clumsy` because a note that
 * names no fault is still a note about the tool; `cmd` is left out when the
 * sentence is about the tool as a whole rather than one command.
 */
export function makeNoteRecord(input, now = Date.now()) {
  const kind = NOTE_KINDS.includes(input?.kind) ? input.kind : 'clumsy'
  const cmd = clip(input?.cmd, 40)
  return {
    ts: new Date(now).toISOString(),
    who: clip(input?.who, 80) || 'lead',
    note: clip(input?.note, 300),
    kind,
    ...(cmd ? { cmd } : {})
  }
}

/**
 * Append one record. Returns whether it landed: the caller is a CLI that has
 * already printed its answer, and a full disk must not change that answer or its
 * exit code, so nothing here throws.
 */
export function appendRecord(record, { dir } = {}) {
  try {
    const file = callsFile(dir)
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${JSON.stringify(record)}\n`)
    return true
  } catch {
    return false
  }
}

/** `pnpm dbg <cmd>` leaving its line behind, whatever the command did. */
export function logCall(input, { dir, now } = {}) {
  return appendRecord(makeCallRecord(input, now), { dir })
}

/** `pnpm dbg note` leaving its sentence behind. */
export function logNote(input, { dir, now } = {}) {
  return appendRecord(makeNoteRecord(input, now), { dir })
}

/**
 * The records in a file, oldest first.
 *
 * A line that is not JSON, or JSON that is neither a call nor a note, is not a
 * record: an app that died mid-append leaves half a line, and one bad line must
 * not make the summary useless.
 */
export function readCalls({ dir } = {}) {
  let text
  try {
    text = readFileSync(callsFile(dir), 'utf8')
  } catch {
    return []
  }
  return parseCallLines(text)
}

export function parseCallLines(text) {
  const records = []
  for (const line of String(text ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let value
    try {
      value = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    if (typeof value.ts !== 'string') continue
    if (typeof value.note === 'string') records.push(value)
    else if (typeof value.cmd === 'string') records.push(value)
  }
  return records
}

/**
 * `--since`: an ISO instant, or a span backwards from now (`90s`, `30m`, `2h`,
 * `1d`, `1w`). A negative or unparseable span is an error rather than a silent
 * 「all time」, because a filter that quietly stops filtering is a report that lies.
 */
export function parseSince(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new Error(`--since 要 ISO 时间或 2h / 1d 这样的跨度，收到 ${value}`)
  const raw = value.trim()
  const span = /^(\d+(?:\.\d+)?)\s*([smhdw])$/.exec(raw)
  if (span) {
    const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[span[2]]
    return now - Math.round(Number(span[1]) * unit)
  }
  const at = Date.parse(raw)
  // `Date.parse` reads a bare `2` as a year, so a number that is not a span must
  // look like a date before it is trusted: a silently re-anchored window is a
  // filter that stops filtering.
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw) || !Number.isFinite(at))
    throw new Error(`--since 要 ISO 时间或 2h / 1d 这样的跨度，收到 ${raw}`)
  return at
}

/**
 * A quantile of an ascending list, by nearest rank: 95% of four calls is the
 * fourth of them, which is the answer a person can check by eye. Empty lists
 * have no quantile and read as 0, the same way 「no calls」 reads as no time spent.
 */
export function quantile(sorted, q) {
  if (!sorted.length) return 0
  const rank = Math.ceil(q * sorted.length) - 1
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]
}

const ascending = (values) => values.slice().sort((a, b) => a - b)

/** One command's row: how often, how often badly, and how slow. */
function commandRow(cmd, calls) {
  const durations = ascending(calls.map((call) => finite(call.ms)).filter((ms) => ms >= 0))
  return {
    cmd,
    count: calls.length,
    failed: calls.filter((call) => call.ok === false).length,
    overBudget: calls.filter((call) => call.overBudget === true).length,
    p50: quantile(durations, 0.5),
    p95: quantile(durations, 0.95)
  }
}

/** Most-used first; two commands used equally often sort by name, so the table is stable. */
const byCount = (a, b) => b.count - a.count || a.cmd.localeCompare(b.cmd)

/**
 * The whole answer: what was called how often, how it went, and what people said
 * about it.
 *
 * `since` is an epoch ms (from `parseSince`) and `who` names one caller; both
 * filter calls and notes alike, because 「这个工具在这个人手里怎么样」 is the
 * question a note answers. A record without a readable `ts` cannot be placed in
 * time, so a `--since` filter drops it and an unfiltered summary keeps it.
 */
export function summarize(records, { since = null, who = null } = {}) {
  const calls = []
  const notes = []
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== 'object') continue
    const at = Date.parse(record.ts)
    if (since !== null && !(Number.isFinite(at) && at >= since)) continue
    if (who && record.who !== who) continue
    if (typeof record.note === 'string') notes.push(record)
    else if (typeof record.cmd === 'string') calls.push(record)
  }

  const grouped = new Map()
  for (const call of calls) {
    const cmd = call.cmd
    if (!grouped.has(cmd)) grouped.set(cmd, [])
    grouped.get(cmd).push(call)
  }
  const byCmd = [...grouped.entries()].map(([cmd, rows]) => commandRow(cmd, rows)).sort(byCount)

  const people = new Map()
  for (const call of calls) {
    const name = call.who ?? ''
    if (!people.has(name)) people.set(name, [])
    people.get(name).push(call)
  }
  const byWho = [...people.entries()]
    .map(([name, rows], index) => ({
      who: name,
      count: rows.length,
      failed: rows.filter((call) => call.ok === false).length,
      // Keeps the sort stable without inventing a second comparator.
      _index: index
    }))
    .sort((a, b) => b.count - a.count || a._index - b._index)
    .map(({ _index, ...row }) => row)

  // The newest failures, still oldest-first: a list that flips direction between
  // the JSON and the table is a list someone will misread.
  const failures = calls
    .filter((call) => call.ok === false || call.exit !== 0)
    .slice(-FAILURE_LIMIT)
    .map((call) => ({
      ts: call.ts,
      who: call.who ?? '',
      cmd: call.cmd,
      args: Array.isArray(call.args) ? call.args : [],
      ...(call.error ? { error: call.error } : {})
    }))

  const byKind = new Map(NOTE_KINDS.map((kind) => [kind, []]))
  for (const note of notes) {
    const kind = NOTE_KINDS.includes(note.kind) ? note.kind : NOTE_KINDS[0]
    byKind.get(kind).push({
      ts: note.ts,
      who: note.who ?? '',
      note: note.note,
      ...(note.cmd ? { cmd: note.cmd } : {})
    })
  }

  return {
    since: since === null ? null : new Date(since).toISOString(),
    who: who ?? null,
    totals: {
      calls: calls.length,
      failed: calls.filter((call) => call.ok === false).length,
      overBudget: calls.filter((call) => call.overBudget === true).length,
      notes: notes.length
    },
    byCmd,
    byWho,
    failures,
    notes: [...byKind.entries()].map(([kind, items]) => ({ kind, count: items.length, items }))
  }
}
