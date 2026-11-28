import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_READING_FONT,
  READING_FONTS,
  normalizeReading
} from '../src/shared/reading.ts'

test('阅读偏好：没有字体字段的旧配置读成默认字体', () => {
  assert.deepEqual(normalizeReading(undefined), {
    fontScale: 1,
    leading: 1.78,
    col: 700,
    font: DEFAULT_READING_FONT
  })
  // A profile saved before the font existed: three numbers, no font.
  assert.deepEqual(normalizeReading({ fontScale: 1.08, leading: 1.9, col: 780 }), {
    fontScale: 1.08,
    leading: 1.9,
    col: 780,
    font: 'wenkai'
  })
})

test('阅读偏好：每个可选字体都原样保留，未知值退回默认', () => {
  for (const font of READING_FONTS) assert.equal(normalizeReading({ font: font.value }).font, font.value)
  for (const bad of ['comic', '', 42, null, {}]) assert.equal(normalizeReading({ font: bad }).font, 'wenkai')
})

test('阅读偏好：字号、行距、栏宽仍被夹在可用范围内', () => {
  assert.deepEqual(normalizeReading({ fontScale: 3, leading: 4, col: 5000, font: 'sans' }), {
    fontScale: 1.25,
    leading: 2.1,
    col: 880,
    font: 'sans'
  })
  assert.deepEqual(normalizeReading({ fontScale: 0.1, leading: 0.2, col: 10 }), {
    fontScale: 0.85,
    leading: 1.5,
    col: 560,
    font: 'wenkai'
  })
  // Not a number, not even a real one: the designed value.
  assert.equal(normalizeReading({ fontScale: NaN, leading: Infinity }).fontScale, 1)
  assert.equal(normalizeReading({ fontScale: NaN, leading: Infinity }).leading, 1.78)
})
