import assert from 'node:assert/strict'
import test from 'node:test'

import { groupRailChats, railGroupOf } from '../src/shared/railGroups.ts'

/** A local instant, so the buckets are the reader's days in every timezone. */
const at = (year, month, day, hour, minute, second = 0) =>
  new Date(year, month - 1, day, hour, minute, second).getTime()

const row = (id, updatedAt, pinnedAt) => ({
  id,
  updatedAt,
  ...(pinnedAt !== undefined ? { pinnedAt } : {})
})

const now = at(2026, 12, 13, 12, 0)

test('散的对话按今天/昨天/7 天内/更早分组', () => {
  const groups = groupRailChats(
    [
      row('today', at(2026, 12, 13, 0, 0, 1)),
      row('yesterday', at(2026, 12, 12, 23, 59, 59)),
      row('two-days', at(2026, 12, 11, 9, 0)),
      row('six-days', at(2026, 12, 7, 9, 0)),
      row('seven-days', at(2026, 12, 6, 9, 0)),
      row('old', at(2025, 12, 1, 9, 0))
    ],
    now
  )
  assert.deepEqual(
    groups.map((group) => [group.key, group.label, group.rows.map((item) => item.id)]),
    [
      ['today', '今天', ['today']],
      ['yesterday', '昨天', ['yesterday']],
      ['week', '7 天内', ['two-days', 'six-days']],
      ['older', '更早', ['seven-days', 'old']]
    ]
  )
})

test('跨午夜：23:59 与 00:01 是两个组', () => {
  assert.equal(railGroupOf(at(2026, 12, 12, 23, 59), undefined, now), 'yesterday')
  assert.equal(railGroupOf(at(2026, 12, 13, 0, 1), undefined, now), 'today')
  // The boundary uses the reader's midnight, not UTC's: an instant that is
  // already "tomorrow" in UTC can still be this evening at home.
  assert.equal(railGroupOf(at(2026, 12, 13, 23, 59), undefined, now), 'today')
})

test('置顶单独一组，排在所有日期组之前，组内按更新时间', () => {
  const groups = groupRailChats(
    [
      row('new-pinned', at(2026, 12, 13, 9, 0), at(2026, 12, 10, 9, 0)),
      row('today', at(2026, 12, 13, 10, 0)),
      row('old-pinned', at(2025, 1, 1, 9, 0), at(2026, 12, 10, 8, 0))
    ],
    now
  )
  assert.deepEqual(
    groups.map((group) => group.key),
    ['pinned', 'today']
  )
  assert.deepEqual(
    groups[0].rows.map((item) => item.id),
    ['new-pinned', 'old-pinned']
  )
})

test('组按固定顺序出现，空组不画', () => {
  assert.deepEqual(
    groupRailChats([row('one', at(2026, 12, 13, 9, 0))], now).map((group) => group.key),
    ['today']
  )
  assert.deepEqual(groupRailChats([], now), [])
})
