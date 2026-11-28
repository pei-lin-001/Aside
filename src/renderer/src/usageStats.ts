import type { Preset, UsageRecord } from '../../shared/types'

/**
 * Aggregation for the usage page. Pure functions over `UsageRecord[]` so the
 * charts only draw and everything that can be wrong about a number is tested
 * here. Days are the reader's local calendar days: an answer at 00:30 belongs
 * to the day it was read on, not to the UTC day it was stored under.
 */

export type RangeId = '7d' | '30d' | 'all'

export const RANGES: { id: RangeId; label: string; days?: number }[] = [
  { id: '7d', label: '近 7 天', days: 7 },
  { id: '30d', label: '近 30 天', days: 30 },
  { id: 'all', label: '全部' }
]

export const UNKNOWN_MODEL = '未知模型'

const pad = (n: number) => String(n).padStart(2, '0')

/** Local `YYYY-MM-DD`. */
export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Midnight at the start of the local day containing `ms`. */
export function startOfDay(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/** Calendar arithmetic, not +24h: a day with a DST change is 23 or 25 hours long. */
function addDays(dayStart: number, days: number): number {
  const d = new Date(dayStart)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

const num = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

/** Part of the prompt that was neither read from nor written to the cache. */
export function uncachedOf(record: Pick<UsageRecord, 'input' | 'cached' | 'cacheWrite'>): number {
  return Math.max(0, num(record.input) - num(record.cached) - num(record.cacheWrite))
}

/**
 * cached / input. Undefined (not 0) when the input is missing or zero: there is
 * nothing to take a share of, and a 0% would claim the cache failed.
 */
export function hitRate(cached: number | undefined, input: number | undefined): number | undefined {
  const total = num(input)
  if (!total) return undefined
  return Math.min(1, num(cached) / total)
}

export interface Totals {
  input: number
  output: number
  cached: number
  cacheWrite: number
  uncached: number
  answers: number
  /** Over the answers that reported an input only; undefined when none did. */
  hitRate: number | undefined
}

export function totals(records: UsageRecord[]): Totals {
  const sum: Totals = {
    input: 0,
    output: 0,
    cached: 0,
    cacheWrite: 0,
    uncached: 0,
    answers: records.length,
    hitRate: undefined
  }
  let rateInput = 0
  let rateCached = 0
  for (const record of records) {
    sum.input += num(record.input)
    sum.output += num(record.output)
    sum.cached += num(record.cached)
    sum.cacheWrite += num(record.cacheWrite)
    sum.uncached += uncachedOf(record)
    // An answer with no input would pull the rate down with cached tokens that
    // have no denominator, so it is left out of both sides.
    if (num(record.input)) {
      rateInput += num(record.input)
      rateCached += Math.min(num(record.cached), num(record.input))
    }
  }
  sum.hitRate = rateInput ? rateCached / rateInput : undefined
  return sum
}

/** Records inside the range, measured in local days ending with today. */
export function inRange(records: UsageRecord[], range: RangeId, now = Date.now()): UsageRecord[] {
  const days = RANGES.find((item) => item.id === range)?.days
  if (!days) return records
  const from = addDays(startOfDay(now), -(days - 1))
  return records.filter((record) => record.at >= from)
}

export interface DayBucket extends Omit<Totals, 'hitRate'> {
  /** Local `YYYY-MM-DD`. */
  day: string
  /** Local midnight, ms. */
  start: number
}

const emptyBucket = (start: number): DayBucket => ({
  day: dayKey(start),
  start,
  input: 0,
  output: 0,
  cached: 0,
  cacheWrite: 0,
  uncached: 0,
  answers: 0
})

/**
 * One bucket per local day with zeros for quiet days, so a gap on the chart is
 * a day nothing was asked rather than a day the axis skipped. A fixed range
 * always spans exactly its days ending today; "all" runs from the first record.
 * No records at all gives no buckets, which the page shows as an empty state.
 */
export function dailyBuckets(records: UsageRecord[], range: RangeId, now = Date.now()): DayBucket[] {
  if (!records.length) return []
  const days = RANGES.find((item) => item.id === range)?.days
  const today = startOfDay(now)
  const first = days
    ? addDays(today, -(days - 1))
    : startOfDay(records.reduce((min, record) => Math.min(min, record.at), Infinity))
  const lastRecord = startOfDay(records.reduce((max, record) => Math.max(max, record.at), -Infinity))
  const last = Math.max(today, lastRecord)

  const buckets = new Map<string, DayBucket>()
  const order: DayBucket[] = []
  for (let at = first; at <= last; at = addDays(at, 1)) {
    const bucket = emptyBucket(at)
    buckets.set(bucket.day, bucket)
    order.push(bucket)
  }
  for (const record of records) {
    const bucket = buckets.get(dayKey(record.at))
    if (!bucket) continue
    bucket.input += num(record.input)
    bucket.output += num(record.output)
    bucket.cached += num(record.cached)
    bucket.cacheWrite += num(record.cacheWrite)
    bucket.uncached += uncachedOf(record)
    bucket.answers += 1
  }
  return order
}

/** The model a record belongs to: what it says, else its preset's, else unknown. */
export function modelOf(record: UsageRecord, presets: Pick<Preset, 'id' | 'model'>[]): string {
  if (record.model?.trim()) return record.model.trim()
  const preset = record.presetId ? presets.find((item) => item.id === record.presetId) : undefined
  return preset?.model.trim() || UNKNOWN_MODEL
}

export interface ModelRow {
  model: string
  input: number
  output: number
  /** Cache reads over the answers that reported an input, so `cached / input` is a fair rate. */
  cached: number
  total: number
  answers: number
  /** True for the folded tail. */
  other?: boolean
}

/**
 * Per-model totals, largest first. At most `limit` rows: with more models than
 * that the smallest are folded into one "其他" row, which always sorts last
 * whatever its size, so it never reads as a model.
 */
export function byModel(
  records: UsageRecord[],
  presets: Pick<Preset, 'id' | 'model'>[],
  limit = 6
): ModelRow[] {
  const rows = new Map<string, ModelRow>()
  for (const record of records) {
    const model = modelOf(record, presets)
    const row = rows.get(model) ?? { model, input: 0, output: 0, cached: 0, total: 0, answers: 0 }
    // Same rule as `totals`: cached tokens with no input have no denominator.
    if (num(record.input)) row.cached += Math.min(num(record.cached), num(record.input))
    row.input += num(record.input)
    row.output += num(record.output)
    row.total = row.input + row.output
    row.answers += 1
    rows.set(model, row)
  }
  const sorted = [...rows.values()].sort((a, b) => b.total - a.total || a.model.localeCompare(b.model))
  if (sorted.length <= limit) return sorted
  const head = sorted.slice(0, limit - 1)
  const tail = sorted.slice(limit - 1)
  const other: ModelRow = {
    model: '其他',
    input: tail.reduce((n, row) => n + row.input, 0),
    output: tail.reduce((n, row) => n + row.output, 0),
    cached: tail.reduce((n, row) => n + row.cached, 0),
    total: 0,
    answers: tail.reduce((n, row) => n + row.answers, 0),
    other: true
  }
  other.total = other.input + other.output
  return [...head, other]
}

export interface AnswerPoint {
  /** 1-based position among the answers that reported usage. */
  n: number
  at: number
  model?: string
  input?: number
  cached?: number
  /** Undefined when the answer reported no input. */
  rate: number | undefined
}

/** Answers in the order they were given, each with its own cache hit rate. */
export function answerPoints(records: UsageRecord[]): AnswerPoint[] {
  return [...records]
    .sort((a, b) => a.at - b.at)
    .map((record, index) => ({
      n: index + 1,
      at: record.at,
      ...(record.model ? { model: record.model } : {}),
      ...(record.input !== undefined ? { input: record.input } : {}),
      ...(record.cached !== undefined ? { cached: record.cached } : {}),
      rate: hitRate(record.cached, record.input)
    }))
}
