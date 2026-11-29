import assert from 'node:assert/strict'
import test from 'node:test'

import {
  batchOutcome,
  createUploadBatch,
  MineruError,
  pagesOf,
  pickZipFiles,
  pollBatch,
  redact,
  startParse,
  uploadPdf,
  zipTarget
} from '../src/main/papers/mineru.ts'
import { crc32, readZip, writeZip } from '../src/main/papers/zip.ts'

const jsonResponse = (body) => ({
  ok: true,
  status: 200,
  async json() {
    return body
  },
  async text() {
    return JSON.stringify(body)
  },
  async arrayBuffer() {
    return new ArrayBuffer(0)
  }
})

test('MinerU 状态机：等待、运行、完成', () => {
  const waiting = batchOutcome({ data: { extract_result: [{ state: 'waiting-file' }] } })
  assert.equal(waiting.done, false)
  assert.equal(waiting.failed, false)
  const running = batchOutcome({ data: { extract_result: [{ state: 'running' }] } })
  assert.equal(running.state, 'running')
  const done = batchOutcome({
    data: { extract_result: [{ state: 'done', full_zip_url: 'https://example.test/a.zip' }] }
  })
  assert.equal(done.state, 'done')
  assert.equal(done.done, true)
  assert.equal(done.result.full_zip_url, 'https://example.test/a.zip')
})

test('MinerU 状态机：失败会带上 err_msg', () => {
  const outcome = batchOutcome({
    data: { extract_result: [{ state: 'failed', err_msg: 'page limit exceeded' }] }
  })
  assert.equal(outcome.state, 'failed')
  assert.equal(outcome.failed, true)
  assert.equal(outcome.error, 'page limit exceeded')
})

test('MinerU 状态机：一个失败就不能算完成', () => {
  const outcome = batchOutcome({
    data: {
      extract_result: [
        { state: 'done', full_zip_url: 'https://example.test/a.zip' },
        { state: 'failed', err_msg: 'bad pdf' }
      ]
    }
  })
  assert.equal(outcome.failed, true)
  assert.equal(outcome.done, false)
})

test('MinerU 进度：按页数报告，已完成页数进 meta', () => {
  const outcome = batchOutcome({
    data: {
      extract_result: [{ state: 'running', extract_progress: { extracted_pages: 3, total_pages: 9 } }]
    }
  })
  assert.deepEqual(pagesOf(outcome), { done: 3, total: 9 })
})

test('pollBatch：完成时返回 zip 地址', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return jsonResponse({
      code: 0,
      data: {
        extract_result: [
          {
            state: calls < 3 ? 'running' : 'done',
            full_zip_url: 'https://example.test/a.zip'
          }
        ]
      }
    })
  }
  const outcome = await pollBatch('batch-1', {
    token: 'k',
    fetchImpl,
    intervalMs: 1,
    sleep: async () => undefined
  })
  assert.equal(outcome.done, true)
  assert.equal(calls, 3)
})

test('pollBatch：超时以 timeout 结束，不无限轮询', async () => {
  let clock = 0
  const fetchImpl = async () =>
    jsonResponse({ code: 0, data: { extract_result: [{ state: 'running' }] } })
  await assert.rejects(
    pollBatch('batch-2', {
      token: 'k',
      fetchImpl,
      intervalMs: 1000,
      timeoutMs: 3000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      }
    }),
    (error) => error instanceof MineruError && error.code === 'timeout'
  )
})

test('pollBatch：失败的批次直接抛错，不再等', async () => {
  await assert.rejects(
    pollBatch('batch-3', {
      token: 'k',
      fetchImpl: async () =>
        jsonResponse({ code: 0, data: { extract_result: [{ state: 'failed', err_msg: 'bad pdf' }] } }),
      sleep: async () => undefined
    }),
    (error) => error instanceof MineruError && error.code === 'failed'
  )
})

test('MinerU 请求：文件名、data_id 与 Bearer 头', async () => {
  let captured
  const fetchImpl = async (url, init) => {
    captured = { url, init }
    return jsonResponse({ code: 0, data: { batch_id: 'b1', file_urls: ['https://upload.test/x'] } })
  }
  const batch = await createUploadBatch({
    token: 'secret-key',
    fileName: 'paper.pdf',
    dataId: 'abcdef0123456789',
    fetchImpl
  })
  assert.equal(batch.batchId, 'b1')
  assert.equal(captured.url, 'https://mineru.net/api/v4/file-urls/batch')
  assert.equal(captured.init.headers.authorization, 'Bearer secret-key')
  assert.deepEqual(JSON.parse(captured.init.body).files, [
    { name: 'paper.pdf', data_id: 'abcdef0123456789' }
  ])
})

test('MinerU 上传：PUT 原始字节，不带 Content-Type', async () => {
  let captured
  await uploadPdf('https://upload.test/x', new Uint8Array([1, 2, 3]), {
    token: 'k',
    fetchImpl: async (url, init) => {
      captured = { url, init }
      return jsonResponse({})
    }
  })
  assert.equal(captured.init.method, 'PUT')
  assert.equal(captured.init.headers, undefined)
})

test('脱敏：key 与 Bearer 不会出现在报错文本里', () => {
  assert.equal(
    redact('failed with Bearer abc123 and key hunter2', 'hunter2'),
    'failed with Bearer [redacted] and key [redacted]'
  )
  assert.equal(redact('Bearer sk-live-1', ''), 'Bearer [redacted]')
})

test('MinerU 拒绝：没有 key 时以 auth 结束', async () => {
  await assert.rejects(createUploadBatch({ token: '', fileName: 'a.pdf', dataId: 'x' }), (error) =>
    error instanceof MineruError && error.code === 'auth'
  )
})

test('zip：写入后能原样读回，名字与内容都不变', () => {
  const zip = writeZip([
    { name: 'paper/x_content_list.json', data: Buffer.from('[{"type":"text"}]') },
    { name: 'paper/layout.json', data: Buffer.from('{"pdf_info":[]}') },
    { name: 'paper/images/a.jpg', data: Buffer.from([0xff, 0xd8, 0xff]) }
  ])
  const entries = readZip(zip)
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ['paper/x_content_list.json', 'paper/layout.json', 'paper/images/a.jpg']
  )
  assert.equal(entries[0].data.toString(), '[{"type":"text"}]')
  assert.deepEqual([...entries[2].data], [0xff, 0xd8, 0xff])
  assert.equal(crc32(Buffer.from('abc')), 0x352441c2)
})

test('zip：缺 MinerU 的必要文件时说出来，不猜路径', () => {
  assert.equal(pickZipFiles(['a/layout.json']), null)
  const picked = pickZipFiles([
    'a/x_content_list.json',
    'a/layout.json',
    'a/x_model.json',
    'a/full.md',
    'a/images/f1.jpg'
  ])
  assert.equal(picked.contentList, 'a/x_content_list.json')
  assert.deepEqual(picked.images, ['a/images/f1.jpg'])
  assert.deepEqual(picked.extras, ['a/x_model.json', 'a/full.md'])
  // The zip's own folder name must not reach paper.json: figures are named
  // relative to the paper's own `mineru/` folder.
  assert.equal(zipTarget('a/images/f1.jpg'), 'mineru/images/f1.jpg')
  assert.equal(zipTarget('a/layout.json'), 'mineru/layout.json')
})

test('startParse：没有 key 时连不上网', async () => {
  let fetched = false
  await assert.rejects(
    startParse({
      pdfPath: '/nonexistent.pdf',
      paperId: 'abcdef0123456789',
      token: '',
      fetchImpl: async () => {
        fetched = true
        return jsonResponse({})
      }
    }),
    (error) => error instanceof MineruError && error.code === 'auth'
  )
  assert.equal(fetched, false)
})
