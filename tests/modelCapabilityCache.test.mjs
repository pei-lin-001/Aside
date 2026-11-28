import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  JSONModelCapabilityStorage,
  ModelCapabilityCache
} from '../src/main/modelCapabilityCache.ts'
import { modelCapabilityCacheKey } from '../src/main/openaiCapability.ts'

const provider = {
  id: 'relay',
  kind: 'openai',
  baseURL: 'https://relay.example/v1'
}
const cacheKey = modelCapabilityCacheKey(provider, 'relay-model', 'sk-live-secret')
const initialMeta = {
  values: ['none', 'low', 'medium', 'high'],
  default: 'medium'
}

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-chat-capabilities-'))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
  })
  return root
}

test('明确档位只探测一次并跨缓存实例读取，磁盘不含明文凭据或接口身份', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  let calls = 0

  const first = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await first.resolve(cacheKey, async () => {
      calls += 1
      return initialMeta
    }),
    initialMeta
  )
  assert.equal(calls, 1)

  const text = await readFile(path, 'utf8')
  assert.match(text, new RegExp(cacheKey))
  assert.match(text, /"low"/)
  assert.doesNotMatch(text, /sk-live-secret|relay\.example|relay-model/)
  if (process.platform !== 'win32')
    assert.equal((await stat(path)).mode & 0o777, 0o600)

  const restarted = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await restarted.resolve(cacheKey, async () => {
      calls += 1
      return { values: ['different'] }
    }),
    initialMeta
  )
  assert.equal(calls, 1)
})

test('null 与异常不长期保存，后续启动仍会重新探测', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  const nullKey = modelCapabilityCacheKey(provider, 'plain-model', 'sk-live-secret')
  const failedKey = modelCapabilityCacheKey(provider, 'offline-model', 'sk-live-secret')
  let nullCalls = 0
  let failedCalls = 0

  const cache = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.equal(
    await cache.resolve(nullKey, async () => {
      nullCalls += 1
      return null
    }),
    null
  )
  await assert.rejects(
    cache.resolve(failedKey, async () => {
      failedCalls += 1
      throw new Error('temporary offline')
    }),
    /temporary offline/
  )
  await assert.rejects(readFile(path), /ENOENT/)

  const restarted = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.equal(
    await restarted.resolve(nullKey, async () => {
      nullCalls += 1
      return null
    }),
    null
  )
  await assert.rejects(
    restarted.resolve(failedKey, async () => {
      failedCalls += 1
      throw new Error('still offline')
    }),
    /still offline/
  )
  assert.equal(nullCalls, 2)
  assert.equal(failedCalls, 2)
})

test('手动刷新绕过内存与磁盘，失败时保留上次成功结果', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  const first = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  await first.resolve(cacheKey, async () => initialMeta)

  const refreshedMeta = {
    values: ['minimal', 'high'],
    default: 'high',
    contextLength: 65536
  }
  const current = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  let calls = 0
  assert.deepEqual(
    await current.resolve(
      cacheKey,
      async () => {
        calls += 1
        return refreshedMeta
      },
      { refresh: true }
    ),
    refreshedMeta
  )
  assert.equal(calls, 1)

  await assert.rejects(
    current.resolve(
      cacheKey,
      async () => {
        calls += 1
        throw new Error('refresh failed')
      },
      { refresh: true }
    ),
    /refresh failed/
  )
  assert.equal(calls, 2)

  const restarted = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await restarted.resolve(cacheKey, async () => {
      calls += 1
      return { values: ['unexpected'] }
    }),
    refreshedMeta
  )
  assert.equal(calls, 2)

  assert.equal(
    await restarted.resolve(
      cacheKey,
      async () => {
        calls += 1
        return null
      },
      { refresh: true }
    ),
    null
  )
  assert.equal(calls, 3)

  const afterRemoval = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await afterRemoval.resolve(cacheKey, async () => {
      calls += 1
      return initialMeta
    }),
    initialMeta
  )
  assert.equal(calls, 4)
})

test('Ollama 刷新只返回 contextLength 时保留旧档位并更新上下文窗口', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  const first = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  await first.resolve(cacheKey, async () => ({
    ...initialMeta,
    contextLength: 32768
  }))

  const current = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await current.resolve(
      cacheKey,
      async () => ({ contextLength: 65536 }),
      { refresh: true }
    ),
    {
      ...initialMeta,
      contextLength: 65536
    }
  )

  const restarted = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await restarted.resolve(cacheKey, async () => {
      throw new Error('persisted context-only refresh should preserve levels')
    }),
    {
      ...initialMeta,
      contextLength: 65536
    }
  )
})

test('Ollama 明确无思考能力时清除旧档位但保留上下文窗口', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  const first = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  await first.resolve(cacheKey, async () => initialMeta)

  const current = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await current.resolve(
      cacheKey,
      async () => ({ values: [], contextLength: 65536 }),
      { refresh: true }
    ),
    { contextLength: 65536 }
  )

  const restarted = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  let calls = 0
  assert.deepEqual(
    await restarted.resolve(cacheKey, async () => {
      calls += 1
      return initialMeta
    }),
    initialMeta
  )
  assert.equal(calls, 1)
})

test('损坏缓存退化为 miss，并在下一次成功后原子修复', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  await writeFile(path, '{"version":1,"entries":')

  let calls = 0
  const cache = new ModelCapabilityCache(
    new JSONModelCapabilityStorage(path, () => undefined)
  )
  assert.deepEqual(
    await cache.resolve(cacheKey, async () => {
      calls += 1
      return initialMeta
    }),
    initialMeta
  )
  assert.equal(calls, 1)

  const repaired = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(repaired.version, 1)
  assert.deepEqual(repaired.entries[cacheKey].values, initialMeta.values)
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.includes('.tmp')),
    []
  )
})

test('缓存写入失败不阻断当前探测结果', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'cache-is-a-directory')
  await mkdir(path)
  let errors = 0
  const storage = new JSONModelCapabilityStorage(path, () => {
    errors += 1
  })
  let saveAttempts = 0
  const cache = new ModelCapabilityCache(
    {
      load: () => storage.load(),
      save: (key, meta) => {
        saveAttempts += 1
        return storage.save(key, meta)
      }
    },
    () => {
      errors += 1
    }
  )

  // The probe result survives, the write really is attempted, and the failure
  // is reported instead of being swallowed by the cache.
  assert.deepEqual(await cache.resolve(cacheKey, async () => initialMeta), initialMeta)
  assert.equal(saveAttempts, 1)
  assert.ok(errors >= 1)
})

test('视觉能力与上下文一起缓存，部分响应不会抹掉已确认的档位', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'model-capabilities.json')
  const visionKey = modelCapabilityCacheKey(provider, 'vision-model', 'sk-vision')
  const cache = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await cache.resolve(visionKey, async () => ({ values: ['low', 'high'] })),
    { values: ['low', 'high'] }
  )
  // /api/show can confirm modalities and a window without listing levels.
  assert.deepEqual(
    await cache.resolve(
      visionKey,
      async () => ({ contextLength: 131072, vision: true }),
      { refresh: true }
    ),
    { values: ['low', 'high'], contextLength: 131072, vision: true }
  )
  const restarted = new ModelCapabilityCache(new JSONModelCapabilityStorage(path))
  assert.deepEqual(
    await restarted.resolve(visionKey, async () => ({ values: ['other'] })),
    { values: ['low', 'high'], contextLength: 131072, vision: true }
  )
})
