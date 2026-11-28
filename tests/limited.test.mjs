import assert from 'node:assert/strict'
import test from 'node:test'

import { mapLimit } from '../src/main/limited.ts'

test('mapLimit 保持输入顺序，且同时最多跑 limit 个', async () => {
  const items = Array.from({ length: 25 }, (_, i) => i)
  let running = 0
  let peak = 0
  const out = await mapLimit(items, 8, async (item) => {
    running += 1
    peak = Math.max(peak, running)
    await new Promise((resolve) => setTimeout(resolve, 1))
    running -= 1
    return item * 2
  })
  assert.deepEqual(out, items.map((i) => i * 2))
  assert.equal(peak, 8)
})

test('空列表和 limit 退化都不出错', async () => {
  assert.deepEqual(await mapLimit([], 8, async () => 1), [])
  const seen = []
  const out = await mapLimit([3, 1, 2], 0, async (item) => {
    seen.push(item)
    return item + 1
  })
  assert.deepEqual(out, [4, 2, 3])
  assert.equal(seen.length, 3)
})
