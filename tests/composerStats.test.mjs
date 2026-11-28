import assert from 'node:assert/strict'
import test from 'node:test'

import {
  LIVE_WINDOW_MS,
  answerSpeed,
  answeredRounds,
  fmtContext,
  fmtTps,
  lastAnswer,
  liveTokensPerSecond,
  streamedTokens,
  usageSummary
} from '../src/renderer/src/composerStats.ts'

const node = (id, extra = {}) => ({
  id,
  role: 'assistant',
  content: '',
  createdAt: 0,
  ...extra
})

test('轮数只算本分支自己已答出的回答，不算继承和空回答', () => {
  const nodes = {
    q: node('q', { role: 'user', content: '问题' }),
    a: node('a', { content: '答案' }),
    empty: node('empty', { content: ' \n ' }),
    other: node('other', { content: '另一条分支的答案' })
  }
  assert.equal(answeredRounds(['q', 'a', 'empty'], nodes), 1)
  assert.equal(answeredRounds([], nodes), 0)
  assert.equal(answeredRounds(['missing'], nodes), 0)
})

test('最后一条回答跳过结尾的问题，但不会越过空回答去找更早的', () => {
  const nodes = {
    a: node('a', { content: '第一次' }),
    q: node('q', { role: 'user', content: '追问' }),
    empty: node('empty', { content: '', error: '模型没有返回内容' })
  }
  assert.equal(lastAnswer(['a', 'q', 'empty'], nodes)?.id, 'empty')
  assert.equal(lastAnswer(['a', 'q'], nodes)?.id, 'a')
  assert.equal(lastAnswer([], nodes), undefined)
})

test('tok/s = 输出 token ÷ 首 token 到结束的时间', () => {
  assert.equal(answerSpeed(1000, { firstTokenAt: 2000, doneAt: 4000 }), 500)
  assert.equal(answerSpeed(500, { firstTokenAt: 2000, doneAt: 3000 }), 500)
  // Nothing to divide, or nothing to divide by.
  assert.equal(answerSpeed(undefined, { firstTokenAt: 1, doneAt: 2 }), undefined)
  assert.equal(answerSpeed(0, { firstTokenAt: 1, doneAt: 2 }), undefined)
  assert.equal(answerSpeed(10, undefined), undefined)
  assert.equal(answerSpeed(10, { firstTokenAt: 5, doneAt: 5 }), undefined)
  assert.equal(answerSpeed(10, { firstTokenAt: 9, doneAt: 5 }), undefined)
})

test('流式估计在窗口够长之前不给数，之后按已到时时间算', () => {
  const first = 1000
  assert.equal(liveTokensPerSecond(10, first, first + LIVE_WINDOW_MS - 1), undefined)
  assert.equal(liveTokensPerSecond(10, first, first + LIVE_WINDOW_MS), 20)
  assert.equal(liveTokensPerSecond(10, first, first + 2000), 5)
  assert.equal(liveTokensPerSecond(10, undefined, first + 2000), undefined)
  assert.equal(liveTokensPerSecond(0, first, first + 2000), undefined)
})

test('流式 token 估计同时算正文和思考，CJK 按字、拉丁按四字符', () => {
  assert.equal(streamedTokens({ content: '你好', reasoning: 'abcd' }), 3)
  assert.equal(streamedTokens({ content: '', reasoning: undefined }), 0)
  assert.equal(streamedTokens({ content: 'abcd'.repeat(10) }), 10)
})

test('会话总量是输入加输出；命中率只在报了缓存的记录上出现', () => {
  const records = [
    { at: 1, sessionId: 's', input: 100, output: 10, cached: 50 },
    { at: 2, sessionId: 's', input: 100, output: 5, cached: 0 },
    // Cached tokens without an input have no denominator.
    { at: 3, sessionId: 's', cached: 999 },
    { at: 4, sessionId: 's', output: 7 }
  ]
  const sum = usageSummary(records)
  assert.equal(sum.total, 222)
  assert.equal(sum.cacheRate, 0.25)

  assert.deepEqual(usageSummary([]), { total: 0, cacheRate: undefined })
  // A provider that never mentions the cache must not be shown as a 0% miss.
  assert.deepEqual(usageSummary([{ at: 1, sessionId: 's', input: 100, output: 3 }]), {
    total: 103,
    cacheRate: undefined
  })
  // A reported zero is a real answer and stays visible.
  assert.equal(
    usageSummary([{ at: 1, sessionId: 's', input: 100, cached: 0 }]).cacheRate,
    0
  )
  // Reported cache but no reported input still has no denominator.
  assert.equal(
    usageSummary([{ at: 1, sessionId: 's', output: 10, cached: 5 }]).cacheRate,
    undefined
  )
})

test('上下文标题沿用原来的 k 写法', () => {
  assert.equal(fmtContext(820), '820')
  assert.equal(fmtContext(16_123), '16.1k')
  assert.equal(fmtContext(1_048_576), '1048.6k')
  assert.equal(fmtContext(Number.NaN), '—')
})

test('速度取整，慢的时候保留一位小数', () => {
  assert.equal(fmtTps(226.4), '226')
  assert.equal(fmtTps(9.84), '9.8')
  assert.equal(fmtTps(0), '—')
  assert.equal(fmtTps(undefined), '—')
})
