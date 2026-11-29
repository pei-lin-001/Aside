import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addQuote,
  clearQuotes,
  draftKey,
  messageQuotes,
  readQuotes,
  removeQuote,
  requestQuoteFocus,
  restoreQuotes,
  subscribeQuotes,
  takeQuoteFocus
} from '../src/renderer/src/composerDraft.ts'

const file = { kind: 'file', projectId: 'p1', path: 'a.md' }
const locator = {
  kind: 'text',
  start: 0,
  end: 2,
  lineStart: 1,
  lineEnd: 1,
  text: '原文',
  before: '',
  after: '',
  docHash: 'h'
}

const quote = (text) => ({ doc: file, locator, text })

test('引用挂在草稿上：可以加多条、删一条、清空', () => {
  const key = draftKey('s1', 'main')
  assert.deepEqual(readQuotes(key), [])

  addQuote(key, quote('第一条'))
  addQuote(key, quote('第二条'))
  const [first, second] = readQuotes(key)
  assert.equal(first.text, '第一条')
  assert.equal(second.text, '第二条')
  assert.notEqual(first.id, second.id)

  removeQuote(key, first.id)
  assert.deepEqual(
    readQuotes(key).map((entry) => entry.text),
    ['第二条']
  )
  // Removing an id that is not there changes nothing.
  removeQuote(key, first.id)
  assert.equal(readQuotes(key).length, 1)

  clearQuotes(key)
  assert.deepEqual(readQuotes(key), [])
})

test('不同会话、不同线程的引用不串', () => {
  const a = draftKey('s1', 'main')
  const b = draftKey('s1', 'aside')
  addQuote(a, quote('主线程'))
  addQuote(b, quote('分支'))
  assert.deepEqual(
    readQuotes(a).map((entry) => entry.text),
    ['主线程']
  )
  assert.deepEqual(
    readQuotes(b).map((entry) => entry.text),
    ['分支']
  )
})

test('订阅在引用变化时通知，取消后不再通知', () => {
  const key = draftKey('s2', 'main')
  let calls = 0
  const stop = subscribeQuotes(() => {
    calls += 1
  })
  addQuote(key, quote('一'))
  removeQuote(key, readQuotes(key)[0].id)
  clearQuotes(key)
  assert.equal(calls, 2)
  stop()
  addQuote(key, quote('二'))
  assert.equal(calls, 2)
  clearQuotes(key)
})

test('发送失败后放回引用，但不覆盖读者新加的', () => {
  const key = draftKey('s3', 'main')
  const sent = quote('已经发出去的')
  addQuote(key, sent)
  const taken = [...readQuotes(key)]
  clearQuotes(key)

  restoreQuotes(key, taken)
  assert.deepEqual(
    readQuotes(key).map((entry) => entry.text),
    ['已经发出去的']
  )

  // The reader typed a newer passage while the request was being refused.
  clearQuotes(key)
  addQuote(key, quote('新的'))
  restoreQuotes(key, taken)
  assert.deepEqual(
    readQuotes(key).map((entry) => entry.text),
    ['新的']
  )
  clearQuotes(key)
})

test('焦点请求只被消费一次', () => {
  const key = draftKey('s4', 'main')
  assert.equal(takeQuoteFocus(key), false)
  requestQuoteFocus(key)
  assert.equal(takeQuoteFocus(key), true)
  assert.equal(takeQuoteFocus(key), false)
})

test('发送时去掉草稿自己的 id', () => {
  const quotes = messageQuotes([{ ...quote('原文'), id: 'q1' }])
  assert.deepEqual(quotes, [{ doc: file, locator, text: '原文' }])
})
