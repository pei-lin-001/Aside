import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readJSONFile, writeJSONFile } from '../src/main/atomicJson.ts'

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-chat-json-'))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
  })
  return root
}

test('缺失文件使用调用方 fallback，已有文件正常解析', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'settings.json')
  const fallback = { providers: [], presets: [] }

  assert.equal(await readJSONFile(path, fallback), fallback)
  await mkdir(root, { recursive: true })
  await writeFile(path, '{"schema":3,"providers":[]}')
  assert.deepEqual(await readJSONFile(path, fallback), { schema: 3, providers: [] })
})

test('损坏 JSON 作为显式错误暴露，不退化成 fallback', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'broken.json')
  await writeFile(path, '{"schema":')

  await assert.rejects(
    readJSONFile(path, { fallback: true }),
    (error) =>
      error instanceof Error &&
      error.message.includes('JSON 格式损坏') &&
      error.message.includes(path)
  )
})

test('写入自动创建父目录并可按 0600 创建密钥文件', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'nested', 'secrets.json')

  await writeJSONFile(path, { saved: true }, 0o600)

  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { saved: true })
  if (process.platform !== 'win32')
    assert.equal((await stat(path)).mode & 0o777, 0o600)
})

test('同路径并发写入按调用顺序串行，最后一次内容落盘且无临时文件残留', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'queue.json')

  await Promise.all([
    writeJSONFile(path, { sequence: 1 }),
    writeJSONFile(path, { sequence: 2 }),
    writeJSONFile(path, { sequence: 3 })
  ])

  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { sequence: 3 })
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.includes('.tmp')),
    []
  )
})

test('一次写入失败不会卡住同路径后续写入', async (t) => {
  const root = await workspace(t)
  const path = join(root, 'recover.json')
  const circular = {}
  circular.self = circular

  await assert.rejects(writeJSONFile(path, circular), /circular/i)
  await writeJSONFile(path, { recovered: true })

  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { recovered: true })
})
