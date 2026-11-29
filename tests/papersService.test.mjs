import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { PaperService } from '../src/main/papers/service.ts'
import { writeZip } from '../src/main/papers/zip.ts'
import { tinyPdf } from '../e2e/fixtures.mjs'

/**
 * The pipeline as one piece: a real service, a real library on a temp folder, a
 * local MinerU and a translator that is a function. This is the layer a test can
 * reach without Electron, and it is where the resume, retry and per-block rules
 * are checked end to end.
 */

const CONTENT = [
  { type: 'text', text: 'A Fixture Paper', text_level: 1, page_idx: 0, bbox: [100, 40, 900, 90] },
  { type: 'text', text: 'Abstract— A short abstract about nothing.', text_level: 2, page_idx: 0, bbox: [100, 120, 900, 200] },
  { type: 'text', text: 'I. INTRODUCTION', text_level: 2, page_idx: 0, bbox: [100, 220, 900, 250] },
  { type: 'text', text: 'The first paragraph of the fixture.', page_idx: 0, bbox: [100, 260, 500, 330] },
  { type: 'text', text: 'The second paragraph of the fixture.', page_idx: 0, bbox: [100, 340, 500, 410] }
]

const LAYOUT = {
  pdf_info: [
    {
      page_idx: 0,
      page_size: [612, 792],
      para_blocks: [
        { type: 'text', bbox: [61, 31, 551, 71], lines: [{ bbox: [0, 0, 0, 10] }] }
      ]
    }
  ]
}

function fixtureZip() {
  return writeZip([
    { name: 'f/x_content_list.json', data: Buffer.from(JSON.stringify(CONTENT)) },
    { name: 'f/layout.json', data: Buffer.from(JSON.stringify(LAYOUT)) }
  ])
}

/** A MinerU that answers with the fixture; `polls` running answers first. */
async function startMineru() {
  const state = { polls: 0, fail: '', batches: 0, uploads: 0, pollCount: new Map() }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const send = (status, body, headers = {}) => {
      const text = typeof body === 'string' ? body : JSON.stringify(body)
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(text)
    }
    if (req.method === 'POST' && url.pathname === '/api/v4/file-urls/batch') {
      state.batches += 1
      send(200, {
        code: 0,
        data: { batch_id: `b${state.batches}`, file_urls: [`${base}/upload/b${state.batches}`] }
      })
      return
    }
    if (req.method === 'PUT') {
      state.uploads += 1
      send(200, {})
      return
    }
    if (url.pathname.startsWith('/api/v4/extract-results/batch/')) {
      const id = url.pathname.split('/').pop()
      const polls = (state.pollCount.get(id) ?? 0) + 1
      state.pollCount.set(id, polls)
      if (state.fail)
        send(200, { code: 0, data: { extract_result: [{ state: 'failed', err_msg: state.fail }] } })
      else if (polls <= state.polls)
        send(200, { code: 0, data: { extract_result: [{ state: 'running' }] } })
      else
        send(200, {
          code: 0,
          data: { extract_result: [{ state: 'done', full_zip_url: `${base}/result.zip` }] }
        })
      return
    }
    if (url.pathname === '/result.zip') {
      const zip = fixtureZip()
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length })
      res.end(zip)
      return
    }
    send(404, { code: -1, msg: 'no route' })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    baseUrl: `${base}/api/v4`,
    state,
    setPolls(count) {
      state.polls = count
    },
    failWith(reason) {
      state.fail = reason
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
  }
}

const settings = {
  providers: [{ id: 'p', name: 'P', kind: 'openai', baseURL: 'http://127.0.0.1:1/v1' }],
  presets: [
    { id: 'main', name: '主', providerId: 'p', model: 'm', temperature: 0, contextLimit: 0, thinking: '' }
  ],
  mainPresetId: 'main',
  branchPresetId: 'main',
  activeSessionId: null
}

/** A translator with no model behind it: every unit comes back marked. */
function fakeTranslator({ fail = () => false } = {}) {
  return () => async (messages) => {
    const user = messages.at(-1).content
    if (user.includes('TASK: GLOSSARY')) return '[]'
    const source = user.match(/<<<SOURCE>>>\n([\s\S]*?)\n<<<END>>>/)?.[1] ?? ''
    if (fail(source)) throw new Error('translator down')
    return `译文 ${source}`
  }
}

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'aside-service-'))
  t.after(async () => {
    await rm(root, { recursive: true, force: true })
  })
  return root
}

function serviceFor({ root, mineru, translator, key = 'mineru-test-key' }) {
  const events = []
  const service = new PaperService({
    userData: root,
    settings: async () => settings,
    emit: (event) => events.push(event),
    mineruKey: async () => key,
    resolveModel: async () => ({
      provider: settings.providers[0],
      model: 'm',
      apiKey: 'k'
    }),
    mineruBaseUrl: mineru.baseUrl,
    pollMs: 1,
    // A failing call's backoff is not what these tests measure.
    retryBaseMs: 1,
    ...(translator ? { translator } : {}),
    log: () => undefined
  })
  return { service, events }
}

/** Waits for a paper to reach one of the statuses, reading the library. */
async function settle(service, id, statuses, timeout = 20000) {
  const wanted = new Set(statuses)
  return waitFor(service, id, (record) => wanted.has(record.meta.status), [...wanted].join('/'), timeout)
}

/**
 * Waits for something a status alone cannot say: a batch id on disk, or one
 * block turning green. Waits on the state, never on a fixed delay.
 */
async function waitFor(service, id, test, what, timeout = 20000) {
  const deadline = Date.now() + timeout
  for (;;) {
    const record = await service.get(id)
    if (record && test(record)) return record
    if (Date.now() > deadline)
      throw new Error(`没有等到 ${what}：${record?.meta.status ?? '不存在'}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('服务：导入 → 解析 → 翻译 → 可读，meta 与译文都落在盘上', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'in', 'paper.pdf')
  await (await import('node:fs/promises')).mkdir(join(root, 'in'), { recursive: true })
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())

  const { service, events } = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => service.dispose())
  const [result] = await service.import([pdf])
  assert.equal(result.created, true)
  const record = await settle(service, result.paperId, ['ready'])
  assert.equal(record.meta.title, 'A Fixture Paper')
  assert.equal(record.doc.blocks.some((block) => block.kind === 'heading'), true)
  assert.ok(Object.values(record.translation.blocks).every((entry) => entry.status === 'done'))
  // The window hears about the paper it is going to show.
  assert.ok(events.some((event) => event.type === 'meta' && event.paperId === result.paperId))
  assert.ok(events.some((event) => event.type === 'translation'))
})

test('服务：没有 MinerU key 时失败，原因固定', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  const { service } = serviceFor({ root, mineru, translator: fakeTranslator(), key: '' })
  t.after(() => service.dispose())
  const [result] = await service.import([pdf])
  const record = await settle(service, result.paperId, ['failed'])
  assert.equal(record.meta.error, '没有 MinerU key')
})

test('服务：MinerU 失败时写原因；重试从解析重来', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  const { service } = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => service.dispose())
  mineru.failWith('bad pdf')
  const [result] = await service.import([pdf])
  const failed = await settle(service, result.paperId, ['failed'])
  assert.match(failed.meta.error, /bad pdf/)
  mineru.failWith('')
  await service.retry(result.paperId)
  const ready = await settle(service, result.paperId, ['ready'])
  assert.equal(ready.meta.error, undefined)
})

test('服务：重启时只继续解析中/翻译中的论文，失败的要等重试', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  const first = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => first.service.dispose())
  // A batch that never finishes: the paper stays parsing when its service stops.
  mineru.setPolls(Number.MAX_SAFE_INTEGER)
  const [result] = await first.service.import([pdf])
  // The upload has to have happened before the quit: the batch id is what the
  // next launch resumes from, and it is on disk the moment it exists.
  await waitFor(first.service, result.paperId, () => mineru.state.uploads === 1, '上传')
  await waitFor(
    first.service,
    result.paperId,
    (record) => record.meta.status === 'parsing',
    '解析中'
  )
  first.service.dispose()

  const second = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => second.service.dispose())
  mineru.setPolls(0)
  await second.service.resume()
  const record = await settle(second.service, result.paperId, ['ready'])
  assert.equal(record.meta.status, 'ready')
  // The resumed run asked about the batch it found; it did not upload again.
  assert.equal(mineru.state.batches, 1)
  assert.equal(mineru.state.uploads, 1)
})

test('服务：单段失败只标那段，retryBlock 只翻那一段', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  let broken = true
  const translator = fakeTranslator({
    fail: (source) => broken && source.includes('second paragraph')
  })
  const { service } = serviceFor({ root, mineru, translator })
  t.after(() => service.dispose())
  const [result] = await service.import([pdf])
  const record = await settle(service, result.paperId, ['ready'])
  assert.equal(record.meta.status, 'ready')
  const failed = Object.entries(record.translation.blocks).filter(
    ([, entry]) => entry.status === 'failed'
  )
  assert.equal(failed.length, 1)
  assert.equal(record.meta.failedUnits, 1)

  const blockId = failed[0][0]
  const untouched = Object.entries(record.translation.blocks).find(
    ([id, entry]) => id !== blockId && entry.status === 'done'
  )
  broken = false
  await service.retryBlock(result.paperId, blockId)
  const after = await waitFor(
    service,
    result.paperId,
    (fresh) => fresh.translation.blocks[blockId]?.status === 'done',
    '这一段重新译好'
  )
  // The retry touched one block: the rest keep the text and the stamp they had.
  assert.equal(after.translation.blocks[untouched[0]].text, untouched[1].text)
  assert.equal(after.translation.blocks[untouched[0]].at, untouched[1].at)
  assert.equal(after.meta.status, 'ready')
})

test('服务：重复导入返回同一个 id，不新建目录', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  const { service } = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => service.dispose())
  const [first] = await service.import([pdf])
  await settle(service, first.paperId, ['ready'])
  const [second] = await service.import([pdf])
  assert.equal(second.created, false)
  assert.equal(second.paperId, first.paperId)
  assert.equal((await service.list()).length, 1)
})

test('服务：删除论文清掉目录与索引，别的论文不受影响', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  await (await import('node:fs/promises')).mkdir(join(root, 'in'), { recursive: true })
  const first = join(root, 'in', 'a.pdf')
  const second = join(root, 'in', 'b.pdf')
  await (await import('node:fs/promises')).writeFile(first, tinyPdf('First.'))
  await (await import('node:fs/promises')).writeFile(second, tinyPdf('Second.'))
  const { service } = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => service.dispose())
  const [a] = await service.import([first])
  await settle(service, a.paperId, ['ready'])
  const [b] = await service.import([second])
  await settle(service, b.paperId, ['ready'])

  await service.delete(a.paperId)
  assert.equal(await service.get(a.paperId), null)
  assert.deepEqual(
    (await service.list()).map((meta) => meta.id),
    [b.paperId]
  )
})

test('服务：项目列表写进 meta，列表里读得到', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  const { service } = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => service.dispose())
  const [result] = await service.import([pdf])
  await settle(service, result.paperId, ['ready'])
  await service.setProjects(result.paperId, ['p1', 'p1', '', 'p2'])
  const record = await service.get(result.paperId)
  assert.deepEqual(record.meta.projectIds, ['p1', 'p2'])
})

test('服务：翻译进度写进 meta，读者能看见翻到哪了', async (t) => {
  const root = await workspace(t)
  const mineru = await startMineru()
  t.after(() => mineru.close())
  const pdf = join(root, 'p.pdf')
  await (await import('node:fs/promises')).writeFile(pdf, tinyPdf())
  const { service, events } = serviceFor({ root, mineru, translator: fakeTranslator() })
  t.after(() => service.dispose())
  const [result] = await service.import([pdf])
  const record = await settle(service, result.paperId, ['ready'])
  assert.equal(record.meta.progress.stage, 'translate')
  assert.ok(record.meta.progress.done > 0)
  assert.equal(record.meta.progress.total, record.meta.progress.done)
  const stages = events
    .filter((event) => event.type === 'meta')
    .map((event) => event.meta.progress?.stage)
  assert.ok(stages.includes('parse'))
  assert.ok(stages.includes('translate'))
})


