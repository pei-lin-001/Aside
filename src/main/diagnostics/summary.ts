/**
 * What `pnpm diag` makes of the log (docs/plan/debug-harness.md §D: S6, 「读者
 * 说刚才卡了一下 / 报错了」).
 *
 * The reader's folder is capped at 20 MB with one file per day, so a summary is
 * a full read of it: the files are streamed line by line and folded into
 * counters as they arrive, and nothing is kept but the numbers a percentile
 * needs. A single day of a busy app can be a few hundred thousand lines, so
 * every allocation here is per entry, not per file, and the whole walk has to
 * stay inside `BUDGET_MS.diagSummary` (3 s over 20 MB) — a check that is too
 * slow gets skipped, and a skipped check is no check.
 *
 * This module imports no Electron: the CLI reads a folder, the unit test writes
 * one, and both go through `summarizeDir`.
 */
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { DiagEntry, PlaceKind } from '../../shared/debug.ts'
import { BUDGET_MS } from '../../shared/debug.ts'

type Kind = DiagEntry['kind']

// ---------------------------------------------------------------------------
// Where the log lives, resolved the way Electron resolves `userData`
// ---------------------------------------------------------------------------

/**
 * `app.getPath('userData')` for app name `study-chat`, on the platform the
 * caller names. Kept here, as a pure function of the environment, because the
 * CLI runs outside Electron: guessing the folder is how a reader ends up being
 * told there is no log while thirty megabytes of it sit on their disk.
 *
 * - darwin: `~/Library/Application Support/<name>`
 * - win32: `%APPDATA%\<name>` (`appData` is roaming, which is what Electron uses)
 * - linux: `$XDG_CONFIG_HOME/<name>`, else `~/.config/<name>`
 */
export function userDataDirFor(options: {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  home?: string
}): string {
  const home = options.home ?? homedir()
  if (options.platform === 'darwin') return join(home, 'Library', 'Application Support', 'study-chat')
  if (options.platform === 'win32') {
    const roaming = options.env.APPDATA
    return join(roaming || join(home, 'AppData', 'Roaming'), 'study-chat')
  }
  const config = options.env.XDG_CONFIG_HOME || join(home, '.config')
  return join(config, 'study-chat')
}

/** The folder the writer owns: `<userData>/diagnostics`. */
export function diagDirFor(platform: NodeJS.Platform, env: Record<string, string | undefined>): string {
  return join(userDataDirFor({ platform, env }), 'diagnostics')
}

// ---------------------------------------------------------------------------
// `--since`
// ---------------------------------------------------------------------------

/**
 * `2h` / `90m` / `1d`, or a timestamp (`2026-12-02`, `2026-12-02T10:00:00Z`).
 * Returns the cut-off in epoch milliseconds, or null for "no cut-off"; an
 * argument this cannot read is `undefined`, so the caller can say so instead of
 * silently summarising everything.
 */
const UNITS_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000
}

export function parseSince(text: string | undefined, now = Date.now()): number | null | undefined {
  if (text === undefined) return null
  const value = text.trim()
  if (!value) return undefined
  const duration = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(value)
  if (duration) return now - Math.round(Number(duration[1]) * UNITS_MS[duration[2]])
  const at = Date.parse(value)
  return Number.isFinite(at) ? at : undefined
}

// ---------------------------------------------------------------------------
// Percentiles
// ---------------------------------------------------------------------------

/**
 * The nearest-rank percentile, on a sorted array: the answer is always a
 * duration that actually happened, never an average of two, because "the p90
 * save took 1.2 s" has to be a thing the reader can look up.
 */
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]
}

const round1 = (value: number): number => Math.round(value * 10) / 10

export interface Stat {
  n: number
  p50: number
  p90: number
  max: number
}

function statOf(values: number[]): Stat {
  if (!values.length) return { n: 0, p50: 0, p90: 0, max: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  return {
    n: sorted.length,
    p50: round1(percentile(sorted, 50)),
    p90: round1(percentile(sorted, 90)),
    max: round1(sorted[sorted.length - 1])
  }
}

// ---------------------------------------------------------------------------
// The summary
// ---------------------------------------------------------------------------

export interface ErrorGroup {
  name: string
  message: string
  processes: string[]
  places: PlaceKind[]
  count: number
  first: number
  last: number
}

export interface ChannelStat extends Stat {
  channel: string
  failed: number
}

/** The three buckets the plan names; anything under the threshold lands in the first. */
export const LONG_TASK_BUCKETS = ['50–100ms', '100–250ms', '250ms+'] as const

export interface LongTaskPlace {
  /** `—` when the renderer did not say where it happened. */
  place: PlaceKind | '—'
  counts: number[]
  total: number
}

export interface StreamModelStat {
  model: string
  /** `start` entries: one per attempt, which is what a failure rate divides by. */
  attempts: number
  failures: number
  firstToken: Stat
  total: Stat
}

export interface WriteStat {
  count: number
  failed: number
  p90: number
  max: number
}

export interface MemoryStat {
  process: 'main' | 'renderer'
  samples: number
  rssMaxMb: number
  heapMaxMb: number
  rssLastMb: number
}

export interface DiagSummaryData {
  dir: string
  files: Array<{ name: string; bytes: number }>
  bytes: number
  /** Entries folded in; `skipped` is lines that were not a `DiagEntry`. */
  entries: number
  skipped: number
  since: number | null
  /** First and last `t` of the kept entries; null when there are none. */
  span: { from: number | null; to: number | null }
  counts: Record<string, number>
  errors: ErrorGroup[]
  ipc: { calls: number; failed: number; channels: ChannelStat[] }
  longTasks: { total: number; buckets: number[]; places: LongTaskPlace[] }
  streams: StreamModelStat[]
  writes: { save: WriteStat; export: WriteStat }
  memory: MemoryStat[]
  startup: Stat
}

const KINDS: Kind[] = ['error', 'ipc', 'stream', 'save', 'export', 'longtask', 'memory', 'startup']

function emptyCounts(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const kind of KINDS) counts[kind] = 0
  return counts
}

function bucketOf(ms: number): number {
  if (ms < 100) return 0
  if (ms < 250) return 1
  return 2
}

export interface SummaryOptions {
  /** Entries older than this are left out; null keeps everything. */
  since?: number | null
  /** Kept for the shape of `DiagWriter`, which stamps `t` itself. */
  dir?: string
}

/**
 * The accumulating half: one line at a time, so a 20 MB folder is never a 20 MB
 * array. `addLine` is the only entry point the reader of the file needs.
 */
export function createSummary(options: SummaryOptions = {}) {
  const since = options.since ?? null
  const counts = emptyCounts()
  const errors = new Map<string, ErrorGroup>()
  const channels = new Map<string, { durations: number[]; failed: number }>()
  const longTaskBuckets = [0, 0, 0]
  const longTaskPlaces = new Map<string, number[]>()
  const streams = new Map<
    string,
    { attempts: number; failures: number; first: number[]; total: number[] }
  >()
  const writes = {
    save: { durations: [] as number[], failed: 0 },
    export: { durations: [] as number[], failed: 0 }
  }
  const memory = new Map<string, { samples: number; rssMax: number; heapMax: number; rssLast: number }>()
  const startups: number[] = []
  let ipcCalls = 0
  let ipcFailed = 0
  let entries = 0
  let skipped = 0
  let from: number | null = null
  let to: number | null = null

  function fold(entry: DiagEntry): void {
    if (since !== null && entry.t < since) return
    entries += 1
    counts[entry.kind] = (counts[entry.kind] ?? 0) + 1
    if (from === null || entry.t < from) from = entry.t
    if (to === null || entry.t > to) to = entry.t

    if (entry.kind === 'error') {
      // Name plus message, because a `TypeError` says nothing on its own and the
      // message is already scrubbed of the reader's words (`scrub.ts`). A line an
      // older build wrote without one is still a line: it is kept under `Error`
      // rather than dropped, or the count would be a lie.
      const name = typeof entry.name === 'string' && entry.name ? entry.name : 'Error'
      const message = typeof entry.message === 'string' ? entry.message : ''
      const key = `${name}\u0000${message}`
      const group = errors.get(key)
      if (group) {
        group.count += 1
        group.last = entry.t
        if (entry.place && !group.places.includes(entry.place)) group.places.push(entry.place)
      } else {
        errors.set(key, {
          name,
          message,
          processes: [entry.process],
          places: entry.place ? [entry.place] : [],
          count: 1,
          first: entry.t,
          last: entry.t
        })
      }
      return
    }

    if (entry.kind === 'ipc') {
      ipcCalls += 1
      if (!entry.ok) ipcFailed += 1
      const channel = channels.get(entry.channel) ?? { durations: [], failed: 0 }
      channel.durations.push(entry.ms)
      if (!entry.ok) channel.failed += 1
      channels.set(entry.channel, channel)
      return
    }

    if (entry.kind === 'stream') {
      const model = streams.get(entry.model) ?? {
        attempts: 0,
        failures: 0,
        first: [],
        total: []
      }
      if (entry.phase === 'start') model.attempts += 1
      if (entry.phase === 'error') {
        model.failures += 1
        if (entry.ms !== undefined) model.total.push(entry.ms)
      }
      if (entry.phase === 'first' && entry.ms !== undefined) model.first.push(entry.ms)
      if (entry.phase === 'end' && entry.ms !== undefined) model.total.push(entry.ms)
      streams.set(entry.model, model)
      return
    }

    if (entry.kind === 'save' || entry.kind === 'export') {
      const write = writes[entry.kind]
      write.durations.push(entry.ms)
      if (!entry.ok) write.failed += 1
      return
    }

    if (entry.kind === 'longtask') {
      const index = bucketOf(entry.ms)
      longTaskBuckets[index] += 1
      const place = entry.place ?? '—'
      const countsForPlace = longTaskPlaces.get(place) ?? [0, 0, 0]
      countsForPlace[index] += 1
      longTaskPlaces.set(place, countsForPlace)
      return
    }

    if (entry.kind === 'memory') {
      const sample = memory.get(entry.process) ?? { samples: 0, rssMax: 0, heapMax: 0, rssLast: 0 }
      sample.samples += 1
      sample.rssMax = Math.max(sample.rssMax, entry.rssMb)
      sample.heapMax = Math.max(sample.heapMax, entry.heapMb)
      sample.rssLast = entry.rssMb
      memory.set(entry.process, sample)
      return
    }

    startups.push(entry.ms)
  }

  function addLine(line: string): void {
    const text = line.trim()
    if (!text) return
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      // A half-written last line is the writer being interrupted, not a bug in
      // the log; it is counted so a folder full of them is still visible.
      skipped += 1
      return
    }
    if (!value || typeof value !== 'object') {
      skipped += 1
      return
    }
    const entry = value as Partial<DiagEntry> & { kind?: string; t?: unknown }
    if (typeof entry.t !== 'number' || !Number.isFinite(entry.t) || !KINDS.includes(entry.kind as Kind)) {
      skipped += 1
      return
    }
    fold(entry as DiagEntry)
  }

  function finish(files: Array<{ name: string; bytes: number }> = []): DiagSummaryData {
    const channelStats: ChannelStat[] = [...channels.entries()]
      .map(([channel, value]) => ({ channel, failed: value.failed, ...statOf(value.durations) }))
      // Slowest first: the one channel a reader's "it froze" is about is at the top.
      .sort((a, b) => b.p90 - a.p90 || b.max - a.max || b.n - a.n)

    const errorGroups = [...errors.values()].sort((a, b) => b.count - a.count || a.last - b.last)

    const streamStats: StreamModelStat[] = [...streams.entries()].map(([model, value]) => {
      // A stream that never said `start` (an old entry, a truncated file) still
      // counts as one attempt per outcome, or a failure rate would divide by
      // zero and the failure would vanish from the summary.
      const attempts = value.attempts || value.failures + value.total.length
      return {
        model,
        attempts,
        failures: value.failures,
        firstToken: statOf(value.first),
        total: statOf(value.total)
      }
    })
    streamStats.sort((a, b) => b.attempts - a.attempts || a.model.localeCompare(b.model))

    const write = (kind: 'save' | 'export'): WriteStat => {
      const value = writes[kind]
      const sorted = [...value.durations].sort((a, b) => a - b)
      return {
        count: sorted.length,
        failed: value.failed,
        p90: round1(percentile(sorted, 90)),
        max: round1(sorted[sorted.length - 1] ?? 0)
      }
    }

    const memoryStats: MemoryStat[] = (['main', 'renderer'] as const)
      .map((process) => {
        const value = memory.get(process)
        if (!value) return null
        return {
          process,
          samples: value.samples,
          rssMaxMb: round1(value.rssMax),
          heapMaxMb: round1(value.heapMax),
          rssLastMb: round1(value.rssLast)
        }
      })
      .filter((value): value is MemoryStat => value !== null)

    const longTaskPlacesOut: LongTaskPlace[] = [...longTaskPlaces.entries()]
      .map(([place, countsForPlace]) => ({
        place: place as PlaceKind | '—',
        counts: countsForPlace,
        total: countsForPlace.reduce((sum, value) => sum + value, 0)
      }))
      .sort((a, b) => b.total - a.total)

    return {
      dir: options.dir ?? '',
      files,
      bytes: files.reduce((sum, file) => sum + file.bytes, 0),
      entries,
      skipped,
      since,
      span: { from, to },
      counts,
      errors: errorGroups,
      ipc: { calls: ipcCalls, failed: ipcFailed, channels: channelStats },
      longTasks: { total: longTaskBuckets.reduce((sum, value) => sum + value, 0), buckets: longTaskBuckets, places: longTaskPlacesOut },
      streams: streamStats,
      writes: { save: write('save'), export: write('export') },
      memory: memoryStats,
      startup: statOf(startups)
    }
  }

  return { addLine, add: fold, finish }
}

// ---------------------------------------------------------------------------
// Reading a folder
// ---------------------------------------------------------------------------

/** One day's file: the writer's own name, so anything else in the folder is ignored. */
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/

export interface SummarizeResult extends DiagSummaryData {
  /** How long the walk took; the budget is `BUDGET_MS.diagSummary`. */
  ms: number
}

/**
 * Every day file in `dir`, streamed and folded. The whole folder is read: the
 * cap is 20 MB and the point of the command is last week too.
 */
export async function summarizeDir(
  dir: string,
  options: { since?: number | null } = {}
): Promise<SummarizeResult> {
  const started = performance.now()
  const names = (await readdir(dir, { withFileTypes: true }))
    .filter((item) => item.isFile() && DAY_FILE.test(item.name))
    .map((item) => item.name)
    .sort()
  const files: Array<{ name: string; bytes: number }> = []
  const summary = createSummary({ since: options.since ?? null, dir })
  for (const name of names) {
    const path = join(dir, name)
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) continue
    files.push({ name, bytes: info.size })
    const input = createReadStream(path, { encoding: 'utf8' })
    const lines = createInterface({ input, crlfDelay: Infinity })
    for await (const line of lines) summary.addLine(line)
  }
  const data = summary.finish(files)
  return { ...data, ms: Math.round((performance.now() - started) * 10) / 10 }
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const pad = (value: number) => String(value).padStart(2, '0')

/** `2026-12-02 10:03:11`, local time: the reader compares it with their own clock. */
export function formatTime(t: number | null): string {
  if (t === null) return '—'
  const at = new Date(t)
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
}

/** A duration as a person reads it: `840ms`, `1.2s`, `2m 05s`. */
export function formatMs(ms: number): string {
  if (!ms) return '0ms'
  if (ms < 1000) return `${ms < 10 ? ms.toFixed(1) : Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return `${minutes}m ${pad(seconds)}s`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

const PLACE_LABEL: Record<string, string> = {
  conversation: '对话',
  projectFile: '项目文件',
  library: '论文库',
  paper: '论文',
  manuscripts: '文稿列表',
  manuscript: '文稿',
  notes: '笔记',
  settings: '设置',
  '—': '—'
}

const writeLine = (value: WriteStat): string =>
  value.count
    ? `${value.count} 次 · 失败 ${value.failed} · p90 ${formatMs(value.p90)} · 最大 ${formatMs(value.max)}`
    : '（无）'

/**
 * The same answer as `--json`, laid out for a person. Empty sections say so
 * rather than disappearing: 「没有错误」 is information, a missing heading is a
 * question.
 */
export function formatSummary(data: DiagSummaryData, options: { overBudgetMs?: number } = {}): string {
  const lines: string[] = []
  const span = data.span.from === null ? '—' : `${formatTime(data.span.from)} → ${formatTime(data.span.to)}`
  lines.push(`目录  ${data.dir}`)
  lines.push(
    `文件  ${data.files.length} 个 · ${formatBytes(data.bytes)} · 记录 ${data.entries} 条` +
      (data.skipped ? ` · 跳过 ${data.skipped} 行` : '')
  )
  lines.push(`时间  ${span}` + (data.since === null ? '' : `（自 ${formatTime(data.since)}）`))
  const counts = Object.entries(data.counts)
    .filter(([, value]) => value > 0)
    .map(([kind, value]) => `${kind} ${value}`)
    .join(' · ')
  lines.push(`分布  ${counts || '（无记录）'}`)

  lines.push('')
  lines.push(`错误  ${data.errors.reduce((sum, group) => sum + group.count, 0)} 次 · ${data.errors.length} 组`)
  for (const group of data.errors) {
    const places = group.places.length ? ` · ${group.places.map((place) => PLACE_LABEL[place] ?? place).join('/')}` : ''
    lines.push(
      `  ${group.count}×  ${group.name}: ${group.message.slice(0, 120)}${places} · ${formatTime(group.first)} → ${formatTime(group.last)}`
    )
  }

  lines.push('')
  lines.push(`IPC  ${data.ipc.calls} 次 · 失败 ${data.ipc.failed} · 通道 ${data.ipc.channels.length} 个`)
  for (const channel of data.ipc.channels.slice(0, 10)) {
    lines.push(
      `  ${channel.channel}  ${channel.n} 次 · 失败 ${channel.failed} · p50 ${formatMs(channel.p50)} · p90 ${formatMs(channel.p90)} · 最大 ${formatMs(channel.max)}`
    )
  }

  lines.push('')
  lines.push(
    `长任务  ${data.longTasks.total} 个 · ${LONG_TASK_BUCKETS.map((label, index) => `${label} ${data.longTasks.buckets[index]}`).join(' · ')}`
  )
  for (const place of data.longTasks.places) {
    lines.push(
      `  ${PLACE_LABEL[place.place as string] ?? place.place}  ${LONG_TASK_BUCKETS.map((label, index) => `${label} ${place.counts[index]}`).join(' · ')}`
    )
  }

  lines.push('')
  lines.push('流式')
  if (!data.streams.length) lines.push('  （无）')
  for (const model of data.streams) {
    const rate = model.attempts ? `${((model.failures / model.attempts) * 100).toFixed(0)}%` : '—'
    lines.push(
      `  ${model.model}  ${model.attempts} 次 · 失败 ${model.failures}（${rate}） · 首字 p50 ${formatMs(model.firstToken.p50)} / p90 ${formatMs(model.firstToken.p90)} · 总 p50 ${formatMs(model.total.p50)} / p90 ${formatMs(model.total.p90)}`
    )
  }

  lines.push('')
  lines.push(`保存  ${writeLine(data.writes.save)}`)
  lines.push(`导出  ${writeLine(data.writes.export)}`)

  lines.push('')
  lines.push('内存')
  if (!data.memory.length) lines.push('  （无）')
  for (const sample of data.memory) {
    lines.push(
      `  ${sample.process === 'main' ? '主进程' : '渲染进程'}  ${sample.samples} 次 · RSS 峰值 ${sample.rssMaxMb}MB · 堆峰值 ${sample.heapMaxMb}MB · 最新 ${sample.rssLastMb}MB`
    )
  }

  lines.push('')
  lines.push(
    `启动  ${data.startup.n} 次` +
      (data.startup.n ? ` · p50 ${formatMs(data.startup.p50)} · p90 ${formatMs(data.startup.p90)} · 最大 ${formatMs(data.startup.max)}` : '')
  )
  if (options.overBudgetMs !== undefined) {
    lines.push('')
    lines.push(
      `用时  ${formatMs(options.overBudgetMs)}` +
        (options.overBudgetMs > BUDGET_MS.diagSummary ? '（超预算）' : '')
    )
  }
  return lines.join('\n')
}
