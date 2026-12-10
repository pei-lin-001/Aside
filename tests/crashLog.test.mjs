import assert from 'node:assert/strict'
import test from 'node:test'

import {
  LOG_LIMIT_BYTES,
  formatLogLine,
  shouldRotate
} from '../src/shared/crashLog.ts'

test('日志：一行时间、来源、消息，随后是前几行栈', () => {
  const line = formatLogLine({
    at: Date.UTC(2026, 0, 2, 3, 4, 5),
    source: 'renderer',
    message: '第一行\n第二行',
    stack: 'Error: 第一行\n  at a.js:1:2\n  at b.js:3:4\n  at c.js:5:6\n  at d.js:7:8\n  at e.js:9:10'
  })
  assert.equal(
    line,
    [
      '2026-01-02T03:04:05.000Z [renderer] 第一行 第二行',
      '  Error: 第一行',
      '  at a.js:1:2',
      '  at b.js:3:4',
      '  at c.js:5:6',
      ''
    ].join('\n')
  )
})

test('日志：没有消息或栈时也写一条完整记录', () => {
  const line = formatLogLine({ at: 0, source: '', message: '' })
  assert.equal(line, '1970-01-01T00:00:00.000Z [main] (无消息)\n')
})

test('日志：到 1 MB 才轮转，边界包含在内', () => {
  assert.equal(LOG_LIMIT_BYTES, 1024 * 1024)
  assert.equal(shouldRotate(LOG_LIMIT_BYTES - 1), false)
  assert.equal(shouldRotate(LOG_LIMIT_BYTES), true)
  assert.equal(shouldRotate(LOG_LIMIT_BYTES + 1), true)
  assert.equal(shouldRotate(Number.NaN), false)
  assert.equal(shouldRotate(10, 10), true)
  assert.equal(shouldRotate(9, 10), false)
})
