import assert from 'node:assert/strict'
import test from 'node:test'

import {
  deltaText,
  entryWordsText,
  groupHistory,
  reasonLabel,
  timeOfDay,
  versionLabel
} from '../../src/renderer/src/writing/historyGroups.ts'

/**
 * The history panel's column: days, word counts, what changed.
 *
 * The clock is injected, so a "today" test does not depend on when it runs.
 * Times are built from local components with `new Date(y, m, d, h, min)`, which
 * is what makes "23:30 belongs to that evening" testable at all.
 */

function at(y, m, d, h = 12, min = 0) {
  return new Date(y, m - 1, d, h, min).toISOString()
}

function snapshot(id, when, words, reason = 'auto') {
  return { id: `${id}-${reason}`, at: when, reason, words }
}

test('versions group by the reader’s own day, newest first', () => {
  const now = new Date(2026, 11, 3, 18, 0).getTime()
  const days = groupHistory(
    [
      snapshot('a', at(2026, 12, 3, 9, 5), 100),
      snapshot('b', at(2026, 12, 3, 8, 40), 90),
      snapshot('c', at(2026, 12, 2, 23, 30), 70),
      snapshot('d', at(2026, 12, 1, 10, 0), 60)
    ],
    now
  )
  assert.deepEqual(
    days.map((day) => [day.label, day.entries.map((entry) => entry.id)]),
    [
      ['今天', ['a-auto', 'b-auto']],
      ['昨天', ['c-auto']],
      ['12 月 1 日', ['d-auto']]
    ]
  )
})

test('23:30 stays on that evening, whatever the timezone offset is', () => {
  const now = new Date(2026, 11, 4, 9, 0).getTime()
  const days = groupHistory([snapshot('a', at(2026, 12, 3, 23, 30), 10)], now)
  assert.equal(days[0].label, '昨天')
  assert.equal(days[0].key, '2026-12-03')
})

test('a version from another year prints its year', () => {
  const now = new Date(2026, 11, 3, 18, 0).getTime()
  const days = groupHistory([snapshot('a', at(2025, 12, 1, 10, 0), 10)], now)
  assert.equal(days[0].label, '2025 年 12 月 1 日')
})

test('the word change is measured against the version below it in time', () => {
  const now = new Date(2026, 11, 3, 18, 0).getTime()
  const days = groupHistory(
    [
      snapshot('new', at(2026, 12, 3, 11, 0), 120),
      snapshot('mid', at(2026, 12, 3, 10, 0), 100),
      snapshot('old', at(2026, 12, 3, 9, 0), 130)
    ],
    now
  )
  assert.deepEqual(
    days[0].entries.map((entry) => entry.delta),
    [20, -30, null]
  )
})

test('the list keeps the order it was given wrong', () => {
  const now = new Date(2026, 11, 3, 18, 0).getTime()
  const days = groupHistory(
    [snapshot('old', at(2026, 12, 3, 8, 0), 10), snapshot('new', at(2026, 12, 3, 9, 0), 20)],
    now
  )
  assert.deepEqual(
    days[0].entries.map((entry) => entry.id),
    ['new-auto', 'old-auto']
  )
})

test('an empty list is no days at all', () => {
  assert.deepEqual(groupHistory([], Date.now()), [])
})

test('a row’s delta reads +120 字 / −38 字, and the oldest has nothing to compare to', () => {
  assert.equal(deltaText(120), '+120 字')
  assert.equal(deltaText(-38), '−38 字')
  assert.equal(deltaText(0), '0 字')
  assert.equal(deltaText(null), '—')
})

test('the reason names the moments a reader asked for; an autosave says nothing', () => {
  assert.equal(reasonLabel('auto'), '')
  assert.equal(reasonLabel('manual'), '手动')
  assert.equal(reasonLabel('before-restore'), '恢复前')
  assert.equal(reasonLabel('before-import'), '导入')
  assert.equal(reasonLabel('export'), '导出')
})

test('a time is 24-hour and zero-padded', () => {
  assert.equal(timeOfDay(at(2026, 12, 3, 9, 5)), '09:05')
  assert.equal(timeOfDay(at(2026, 12, 3, 23, 30)), '23:30')
  assert.equal(timeOfDay('not a date'), '')
})

test('a version is named by its day and time, never by the time alone', () => {
  const now = new Date(2026, 11, 3, 16, 0).getTime()
  assert.equal(versionLabel(at(2026, 12, 3, 15, 40), now), '今天 15:40')
  assert.equal(versionLabel(at(2026, 12, 2, 10, 10), now), '昨天 10:10')
  assert.equal(versionLabel(at(2026, 12, 1, 9, 12), now), '12 月 1 日 09:12')
  assert.equal(versionLabel(at(2025, 12, 1, 9, 12), now), '2025 年 12 月 1 日 09:12')
  assert.equal(versionLabel('not a date', now), '')
})

test('a word count is grouped with spaces, the way the list prints it', () => {
  assert.equal(entryWordsText(1240), '1 240 字')
  assert.equal(entryWordsText(0), '0 字')
})
