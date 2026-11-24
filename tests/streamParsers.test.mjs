import assert from 'node:assert/strict'
import test from 'node:test'

import { readNDJSON, readSSE } from '../src/main/streamParsers.ts'

const encoder = new TextEncoder()

function byteStream(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
      controller.close()
    }
  })
}

test('NDJSON 支持跨 chunk 行和非尾随换行的最后一行', async () => {
  const values = []
  await readNDJSON(
    byteStream([
      '{"message":{"content":"你"}}\n{"mess',
      'age":{"content":"好"}}\n\n',
      '{"done":true}'
    ]),
    (value) => values.push(value)
  )

  assert.deepEqual(values, [
    { message: { content: '你' } },
    { message: { content: '好' } },
    { done: true }
  ])
})

test('NDJSON 对损坏行和 JSON 非对象给出带行号的错误', async () => {
  await assert.rejects(
    readNDJSON(byteStream(['{"ok":true}\n', 'not-json\n']), () => {}),
    /无法解析的 NDJSON（第 2 行）：not-json/
  )
  await assert.rejects(
    readNDJSON(byteStream(['[1,2,3]\n']), () => {}),
    /非对象的 NDJSON（第 1 行）/
  )
})

test('NDJSON 不吞掉回调抛出的协议错误', async () => {
  const failure = new Error('provider payload rejected')

  await assert.rejects(
    readNDJSON(byteStream(['{"error":"bad"}\n']), () => {
      throw failure
    }),
    (error) => error === failure
  )
})

test('SSE 支持 CRLF、多 data 行、UTF-8 跨 chunk 和无尾部空行', async () => {
  const bytes = encoder.encode('data: 你\n\n')
  const values = []
  await readSSE(
    byteStream([
      ': keepalive\n\n',
      'data: first\r\ndata: second\r\n\r\n',
      bytes.slice(0, 7),
      bytes.slice(7),
      'data: tail'
    ]),
    (value) => values.push(value)
  )

  assert.deepEqual(values, ['first\nsecond', '你', 'tail'])
})

test('SSE 不吞掉回调抛出的解析或协议错误', async () => {
  const failure = new Error('invalid SSE JSON')

  await assert.rejects(
    readSSE(byteStream(['data: {}\n\n']), () => {
      throw failure
    }),
    (error) => error === failure
  )
})

test('空流不产生回调', async () => {
  const ndjson = []
  const sse = []

  await readNDJSON(byteStream(['\n', '  \n']), (value) => ndjson.push(value))
  await readSSE(byteStream([': heartbeat\n\n']), (value) => sse.push(value))

  assert.deepEqual(ndjson, [])
  assert.deepEqual(sse, [])
})
