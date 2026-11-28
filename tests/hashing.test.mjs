import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { ASYNC_HASH_MIN_BYTES, sha256File, sha256Hex } from '../src/main/hashing.ts'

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

test('sha256File 与 sha256Hex 的内容地址一致，空文件和分块边界也一样', async (t) => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'study-chat-sha-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const empty = join(dir, 'empty.bin')
  await writeFile(empty, Buffer.alloc(0))
  assert.equal(await sha256File(empty), sync(Buffer.alloc(0)))

  // Larger than the read stream's high-water mark, so more than one chunk is
  // hashed; the digest must not care where the chunks split.
  const big = Buffer.alloc(ASYNC_HASH_MIN_BYTES * 3 + 7)
  for (let index = 0; index < big.length; index += 1) big[index] = index % 251
  const file = join(dir, 'big.bin')
  await writeFile(file, big)
  assert.equal(await sha256File(file), sync(big))
  assert.equal(await sha256File(file), await sha256Hex(big))
})
