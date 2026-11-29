import assert from 'node:assert/strict'
import test from 'node:test'

import {
  batchOutcome,
  createUploadBatch,
  MineruError,
  pollBatch,
  redact,
  uploadPdf
} from '../src/mineru.mjs'

const jsonResponse = (body) => ({
  ok: true,
  status: 200,
  async json() { return body },
  async text() { return JSON.stringify(body) },
  async arrayBuffer() { return new ArrayBuffer(0) }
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

test('pollBatch：完成时返回 zip 地址', async () => {
  let calls = 0
  const fetchImpl = async () => {
    calls += 1
    return jsonResponse({
      code: 0,
      data: {
        extract_result: calls < 2
          ? [{ state: 'running', extract_progress: { extracted_pages: 1, total_pages: 3 } }]
          : [{ state: 'done', full_zip_url: 'https://example.test/result.zip' }]
      }
    })
  }
  const result = await pollBatch({
    batchId: 'batch-1',
    token: 'secret-token',
    fetchImpl,
    intervalMs: 10,
    timeoutMs: 1000,
    now: () => 0,
    sleep: async () => {}
  })
  assert.equal(result.result.full_zip_url, 'https://example.test/result.zip')
  assert.equal(calls, 2)
})

test('pollBatch：failed 状态抛出错误', async () => {
  const fetchImpl = async () => jsonResponse({
    code: 0,
    data: { extract_result: [{ state: 'failed', err_msg: 'unsupported pdf' }] }
  })
  await assert.rejects(
    pollBatch({ batchId: 'b', token: 'secret-token', fetchImpl, intervalMs: 1, sleep: async () => {} }),
    /unsupported pdf/
  )
})

test('batchOutcome：converting 仍算运行中', () => {
  const outcome = batchOutcome({ data: { extract_result: [{ state: 'converting' }] } })
  assert.equal(outcome.done, false)
  assert.equal(outcome.failed, false)
})

test('pollBatch：超过截止时间抛出 timeout，且不泄露 token', async () => {
  let clock = 0
  const fetchImpl = async () => jsonResponse({
    code: 0,
    data: { extract_result: [{ state: 'running' }] }
  })
  let error
  try {
    await pollBatch({
      batchId: 'batch-timeout',
      token: 'super-secret',
      fetchImpl,
      intervalMs: 10,
      timeoutMs: 25,
      now: () => clock,
      sleep: async (ms) => { clock += Math.max(ms, 10) }
    })
  } catch (caught) {
    error = caught
  }
  assert.ok(error instanceof MineruError)
  assert.match(error.message, /timed out/)
  assert.doesNotMatch(error.message, /super-secret/)
})

test('createUploadBatch：请求体、鉴权头和 vlm 版本', async () => {
  let captured
  const fetchImpl = async (url, options) => {
    captured = { url, options }
    return jsonResponse({
      code: 0,
      data: { batch_id: 'batch-1', file_urls: ['https://upload.test/one'] }
    })
  }
  const result = await createUploadBatch({
    token: 'token-1',
    fileName: 'paper.pdf',
    dataId: 'paper',
    fetchImpl
  })
  assert.equal(result.batchId, 'batch-1')
  assert.equal(captured.url, 'https://mineru.net/api/v4/file-urls/batch')
  assert.equal(captured.options.headers.authorization, 'Bearer token-1')
  assert.deepEqual(JSON.parse(captured.options.body), {
    files: [{ name: 'paper.pdf', data_id: 'paper' }],
    model_version: 'vlm'
  })
})

test('uploadPdf：PUT 原始字节且不设置 Content-Type', async () => {
  let captured
  const fetchImpl = async (url, options) => {
    captured = { url, options }
    return jsonResponse({})
  }
  await uploadPdf('https://upload.test/one', Buffer.from('pdf bytes'), { fetchImpl, token: 'token-1' })
  assert.equal(captured.options.method, 'PUT')
  assert.equal(captured.options.headers, undefined)
  assert.ok(captured.options.body instanceof Uint8Array)
})

test('redact：去掉 Bearer 和 token 明文', () => {
  const text = redact('Authorization: Bearer secret-token failed for secret-token', 'secret-token')
  assert.doesNotMatch(text, /secret-token/)
  assert.match(text, /Bearer \[redacted\]/)
})
