import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { ASYNC_HASH_MIN_BYTES, sha256Hex } from '../src/main/hashing.ts'

const sync = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('阈值两侧都是同一个内容地址', async () => {
  const small = Buffer.from('旁问 · 附件', 'utf8')
  assert.equal(await sha256Hex(small), sync(small))

  const big = Buffer.alloc(ASYNC_HASH_MIN_BYTES + 3, 7)
  assert.equal(await sha256Hex(big), sync(big))
})

test('只哈希视图里的字节，不哈希它所在的整个 buffer', async () => {
  const host = Buffer.alloc(ASYNC_HASH_MIN_BYTES * 2, 1)
  const view = host.subarray(5, 5 + ASYNC_HASH_MIN_BYTES + 11)
  assert.equal(await sha256Hex(view), sync(view))
})
