import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ATTACHMENT_NAME_COLUMNS,
  imageBox,
  middleTruncate,
  sentImageLayout,
  SENT_GRID_TILES,
  stepImage
} from '../src/renderer/src/attachmentLayout.ts'

test('附件：一张图按原比例，两到四张铺成方格，第五张起把余数压在末格', () => {
  assert.deepEqual(sentImageLayout(0), { mode: 'single', tiles: 0, extra: 0 })
  assert.deepEqual(sentImageLayout(1), { mode: 'single', tiles: 1, extra: 0 })
  assert.deepEqual(sentImageLayout(2), { mode: 'grid', tiles: 2, extra: 0 })
  assert.deepEqual(sentImageLayout(3), { mode: 'grid', tiles: 3, extra: 0 })
  assert.deepEqual(sentImageLayout(4), { mode: 'grid', tiles: 4, extra: 0 })
  assert.deepEqual(sentImageLayout(5), { mode: 'grid', tiles: SENT_GRID_TILES, extra: 1 })
  assert.deepEqual(sentImageLayout(9), { mode: 'grid', tiles: SENT_GRID_TILES, extra: 5 })
  // A bad count never draws a negative tile or a negative +N.
  assert.deepEqual(sentImageLayout(-3), { mode: 'single', tiles: 0, extra: 0 })
  assert.deepEqual(sentImageLayout(Number.NaN), { mode: 'single', tiles: 0, extra: 0 })
})

test('附件：一张发送的图片按原比例收进 320×240，不放大', () => {
  // Landscape, portrait and a small image that must keep its own size.
  assert.deepEqual(imageBox(800, 400, 320, 240), { width: 320, height: 160 })
  assert.deepEqual(imageBox(200, 600, 320, 240), { width: 80, height: 240 })
  assert.deepEqual(imageBox(100, 50, 320, 240), { width: 100, height: 50 })
  assert.deepEqual(imageBox(1000, 1000, 320, 240), { width: 240, height: 240 })
  // Unknown dimensions leave the image to its own file; bad caps are refused.
  assert.equal(imageBox(0, 10, 320, 240), null)
  assert.equal(imageBox(10, 0, 320, 240), null)
  assert.equal(imageBox(100, 100, 0, 240), null)
})

test('附件：预览里的方向键在图片之间绕圈，一张图时停在原地', () => {
  assert.equal(stepImage(0, 1, 3), 1)
  assert.equal(stepImage(2, 1, 3), 0)
  assert.equal(stepImage(0, -1, 3), 2)
  assert.equal(stepImage(1, 5, 3), 0)
  // One image, no image, and a broken index all land on the first.
  assert.equal(stepImage(0, 1, 1), 0)
  assert.equal(stepImage(3, -1, 1), 0)
  assert.equal(stepImage(0, 1, 0), 0)
  assert.equal(stepImage(-1, 1, 3), 0)
})

test('附件：长文件名从中间截断，保留开头和扩展名', () => {
  // A name that already fits is untouched.
  assert.equal(middleTruncate('notes.md', ATTACHMENT_NAME_COLUMNS), 'notes.md')
  assert.equal(middleTruncate('', 20), '')

  const long = middleTruncate('a-very-long-filename-for-a-document.pdf', ATTACHMENT_NAME_COLUMNS)
  assert.equal(long, 'a-very-l…ocument.pdf')
  assert.ok(long.startsWith('a-very'))
  assert.ok(long.endsWith('.pdf'))
  assert.ok(long.includes('…'))

  // CJK glyphs and emoji count double, so a mixed name keeps fitting.
  assert.equal(middleTruncate('一个非常非常长的中文文件名.pdf', ATTACHMENT_NAME_COLUMNS), '一个非常…文件名.pdf')
  assert.ok(!middleTruncate('一个非常非常长的中文文件名.pdf', ATTACHMENT_NAME_COLUMNS).includes('非常非常'))

  // A suffix too long to be an extension is cut like the rest of the name.
  assert.equal(middleTruncate('abc.defghijklmnop', 8), 'abc.…nop')
  // Tiny budgets still return something that cannot overflow.
  assert.equal(middleTruncate('README', 3), 'R…E')
  assert.equal(middleTruncate('README', 1), '…')
  assert.equal(middleTruncate('README', 0), '')
})
