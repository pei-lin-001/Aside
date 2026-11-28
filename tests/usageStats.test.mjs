import assert from 'node:assert/strict'
import test from 'node:test'

import {
  UNKNOWN_MODEL,
  answerPoints,
  byModel,
  dailyBuckets,
  dayKey,
  hitRate,
  inRange,
  modelOf,
  totals,
  uncachedOf
} from '../src/renderer/src/usageStats.ts'
import { fmtPct, fmtTokens, niceTicks, nearestIndex } from '../src/renderer/src/settings/charts/scale.ts'
import { collectUsageRecords } from '../src/shared/usageRecords.ts'

// Local-time constructors: the suite must pass in any time zone.
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const rec = (when, extra = {}) => ({ at: when, sessionId: 's', ...extra })

test('空数据：没有分桶、没有命中率、合计为 0', () => {
  assert.deepEqual(dailyBuckets([], '7d'), [])
  assert.deepEqual(dailyBuckets([], 'all'), [])
  assert.deepEqual(byModel([], []), [])
  assert.deepEqual(answerPoints([]), [])
  const sum = totals([])
  assert.equal(sum.input, 0)
  assert.equal(sum.answers, 0)
  assert.equal(sum.hitRate, undefined)
})

test('命中率 = cached / input；input 缺失或 0 时不算，而不是 0%', () => {
  assert.equal(hitRate(30, 100), 0.3)
  assert.equal(hitRate(undefined, 100), 0)
  assert.equal(hitRate(50, undefined), undefined)
  assert.equal(hitRate(50, 0), undefined)
  // A provider cannot serve more from cache than it was sent.
  assert.equal(hitRate(150, 100), 1)
})

test('合计的命中率只在有 input 的回答里算分子分母', () => {
  const sum = totals([
    rec(1, { input: 100, cached: 50 }),
    rec(2, { input: 100, cached: 0 }),
    // No input: its cached tokens have no denominator and must not count.
    rec(3, { cached: 999 }),
    rec(4, { output: 7 })
  ])
  assert.equal(sum.input, 200)
  assert.equal(sum.cached, 1049)
  assert.equal(sum.hitRate, 0.25)
  assert.equal(sum.output, 7)
  assert.equal(sum.answers, 4)
})

test('缺字段的记录不会产生 NaN', () => {
  const sum = totals([rec(1, {}), rec(2, { input: undefined, output: 5 })])
  assert.equal(sum.input, 0)
  assert.equal(sum.output, 5)
  assert.ok(Object.values(sum).every((value) => value === undefined || Number.isFinite(value)))
  const [bucket] = dailyBuckets([rec(at(2026, 3, 3), {})], 'all', at(2026, 3, 3))
  assert.equal(bucket.input, 0)
  assert.equal(bucket.answers, 1)
})

test('未缓存 = input − cached − cacheWrite，下限 0', () => {
  assert.equal(uncachedOf({ input: 1000, cached: 600, cacheWrite: 100 }), 300)
  assert.equal(uncachedOf({ input: 1000 }), 1000)
  assert.equal(uncachedOf({ input: 100, cached: 90, cacheWrite: 50 }), 0)
  assert.equal(uncachedOf({}), 0)
})

test('跨天分桶按本地时区：深夜和凌晨落在各自的日子', () => {
  const records = [
    rec(at(2026, 3, 1, 23, 59), { input: 10 }),
    rec(at(2026, 3, 2, 0, 1), { input: 20 }),
    rec(at(2026, 3, 2, 18, 0), { input: 5, cached: 5 })
  ]
  const buckets = dailyBuckets(records, 'all', at(2026, 3, 2, 20))
  assert.deepEqual(buckets.map((b) => b.day), ['2026-03-01', '2026-03-02'])
  assert.equal(buckets[0].input, 10)
  assert.equal(buckets[1].input, 25)
  assert.equal(buckets[1].cached, 5)
  assert.equal(buckets[1].answers, 2)
  assert.equal(dayKey(at(2026, 12, 31, 23, 59)), '2026-12-31')
})

test('固定范围恰好覆盖 N 个本地日并补零；范围外的记录不计', () => {
  const now = at(2026, 3, 10, 9)
  const records = [
    rec(at(2026, 3, 4, 0, 5), { input: 1 }), // first day of a 7-day window
    rec(at(2026, 3, 3, 23, 59), { input: 100 }), // one minute outside
    rec(now, { input: 4 })
  ]
  const week = dailyBuckets(inRange(records, '7d', now), '7d', now)
  assert.equal(week.length, 7)
  assert.equal(week[0].day, '2026-03-04')
  assert.equal(week[6].day, '2026-03-10')
  assert.deepEqual(week.map((b) => b.input), [1, 0, 0, 0, 0, 0, 4])
  assert.equal(inRange(records, '7d', now).length, 2)
  assert.equal(inRange(records, 'all', now).length, 3)
  assert.equal(dailyBuckets(records, '30d', now).length, 30)
})

test('「全部」从第一条记录所在的日子数到今天', () => {
  const now = at(2026, 3, 10)
  const buckets = dailyBuckets([rec(at(2026, 3, 8), { input: 1 })], 'all', now)
  assert.deepEqual(buckets.map((b) => b.day), ['2026-03-08', '2026-03-09', '2026-03-10'])
})

test('跨夏令时仍是每天一桶', () => {
  // US DST began 2026-03-08; harmless elsewhere, and 23h days must not skip or repeat a key.
  const now = at(2026, 3, 10)
  const days = dailyBuckets([rec(at(2026, 3, 6), { input: 1 })], 'all', now).map((b) => b.day)
  assert.deepEqual(days, ['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10'])
})

test('模型：自带 model 优先，其次按 presetId 查，查不到记为未知模型', () => {
  const presets = [{ id: 'p1', model: 'deepseek-v4' }]
  assert.equal(modelOf(rec(1, { model: 'gpt-x', presetId: 'p1' }), presets), 'gpt-x')
  assert.equal(modelOf(rec(1, { presetId: 'p1' }), presets), 'deepseek-v4')
  assert.equal(modelOf(rec(1, { presetId: 'gone' }), presets), UNKNOWN_MODEL)
  assert.equal(modelOf(rec(1, {}), presets), UNKNOWN_MODEL)
})

test('按模型：按 token 总量排序，超过 6 个把尾部并入「其他」且排在最后', () => {
  const records = []
  for (let i = 1; i <= 8; i++) records.push(rec(i, { model: `m${i}`, input: i * 100, output: i }))
  const rows = byModel(records, [])
  assert.equal(rows.length, 6)
  assert.deepEqual(rows.slice(0, 5).map((r) => r.model), ['m8', 'm7', 'm6', 'm5', 'm4'])
  const other = rows[5]
  assert.equal(other.model, '其他')
  assert.equal(other.other, true)
  assert.equal(other.answers, 3)
  assert.equal(other.input, 100 + 200 + 300)
  assert.equal(other.total, 600 + 6)
  // Exactly six models need no folding.
  assert.equal(byModel(records.slice(0, 6), []).length, 6)
  assert.ok(!byModel(records.slice(0, 6), []).some((r) => r.other))
})

test('逐次回答的命中率点：按时间排序，缺 input 的点没有 rate', () => {
  const points = answerPoints([
    rec(30, { input: 100, cached: 80 }),
    rec(10, { input: 100 }),
    rec(20, { output: 5 })
  ])
  assert.deepEqual(points.map((p) => p.n), [1, 2, 3])
  assert.deepEqual(points.map((p) => p.rate), [0, undefined, 0.8])
})

test('collectUsageRecords：只收有 usage 的回答，带上模型信息', () => {
  const session = {
    id: 's1',
    nodes: {
      u: { id: 'u', role: 'user', content: 'q', createdAt: 1, usage: { input: 99 } },
      a1: { id: 'a1', role: 'assistant', content: 'x', createdAt: 5, model: 'm', providerId: 'p', presetId: 'pr', usage: { input: 10, output: 2, cached: 4, cacheWrite: 1 } },
      a2: { id: 'a2', role: 'assistant', content: 'y', createdAt: 3, usage: { output: 7 } },
      a3: { id: 'a3', role: 'assistant', content: 'z', createdAt: 4 },
      a4: { id: 'a4', role: 'assistant', content: 'w', createdAt: 2, usage: {} }
    }
  }
  const out = collectUsageRecords(session)
  assert.deepEqual(out, [
    { at: 3, sessionId: 's1', output: 7 },
    { at: 5, sessionId: 's1', model: 'm', providerId: 'p', presetId: 'pr', input: 10, output: 2, cached: 4, cacheWrite: 1 }
  ])
  assert.deepEqual(collectUsageRecords({ id: 'x' }), [])
})

test('数字格式：1.2k / 3.4M，边界不出现 1000k', () => {
  assert.equal(fmtTokens(0), '0')
  assert.equal(fmtTokens(999), '999')
  assert.equal(fmtTokens(1000), '1k')
  assert.equal(fmtTokens(1234), '1.2k')
  assert.equal(fmtTokens(12345), '12k')
  assert.equal(fmtTokens(123456), '123k')
  assert.equal(fmtTokens(999_600), '1M')
  assert.equal(fmtTokens(3_400_000), '3.4M')
  assert.equal(fmtPct(0.756), '76%')
  assert.equal(fmtPct(Number.NaN), '—')
})

test('坐标轴刻度取整，且总含 0 与最大值', () => {
  assert.deepEqual(niceTicks(0), { ticks: [0, 1], top: 1 })
  const { ticks, top } = niceTicks(8300)
  assert.equal(ticks[0], 0)
  assert.ok(top >= 8300)
  assert.equal(ticks.at(-1), top)
  assert.ok(ticks.length <= 7)
  assert.deepEqual(niceTicks(100, 4).ticks, [0, 25, 50, 75, 100])
  assert.equal(nearestIndex([0, 10, 20], 13), 1)
  assert.equal(nearestIndex([], 5), -1)
})
