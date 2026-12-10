import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RETRY_AFTER_CAP_MS,
  RETRY_MAX,
  parseRetryAfter,
  retryDelay,
  retryPlan,
  retryableStatus
} from '../src/shared/retry.ts'

const base = { message: 'Provider 503: unavailable', delivered: false, retries: 0 }

test('可重试的状态码只有限流、网关错误和过载', () => {
  for (const status of [429, 500, 502, 503, 504, 529])
    assert.equal(retryableStatus(status), true, String(status))
  for (const status of [400, 401, 403, 404, 409, 422])
    assert.equal(retryableStatus(status), false, String(status))
})

test('只在还没收到任何内容时重试，401/403 和额度、上下文、内容策略不重试', () => {
  assert.equal(retryPlan({ ...base, status: 503 })?.attempt, 1)
  assert.equal(retryPlan({ ...base, status: 503, delivered: true }), null)
  assert.equal(retryPlan({ ...base, status: 401 }), null)
  assert.equal(retryPlan({ ...base, status: 403 }), null)
  assert.equal(
    retryPlan({ ...base, status: 429, message: 'insufficient_quota: 余额不足' }),
    null
  )
  // A plain rate limit often tells the reader to look at billing; that advice
  // is not an exhausted quota and must not stop the retry.
  assert.ok(
    retryPlan({ ...base, status: 429, message: 'Rate limit exceeded; check billing details' })
  )
  assert.equal(
    retryPlan({ ...base, status: 400, message: 'context_length_exceeded' }),
    null
  )
  assert.equal(
    retryPlan({ ...base, status: 500, message: 'blocked by content policy' }),
    null
  )
  assert.equal(retryPlan({ ...base, message: 'The operation was aborted' }), null)
})

test('断网和超时在没收到内容时重试，别的不认识的错误不重试', () => {
  for (const message of [
    'fetch failed',
    'socket hang up ECONNRESET',
    'connect ETIMEDOUT 1.2.3.4:443',
    'UND_ERR_HEADERS_TIMEOUT',
    '请求超时'
  ])
    assert.ok(retryPlan({ ...base, message }), message)
  assert.equal(retryPlan({ ...base, message: '响应不是有效的 JSON' }), null)
  assert.equal(retryPlan({ ...base, message: '失败' }), null)
})

test('最多 2 次，间隔 1 s、3 s，第 3 次不再重试', () => {
  assert.equal(RETRY_MAX, 2)
  assert.deepEqual(
    [0, 1].map((retries) => retryPlan({ ...base, status: 503, retries })?.delayMs),
    [1000, 3000]
  )
  assert.equal(retryPlan({ ...base, status: 503, retries: 2 }), null)
  assert.equal(retryDelay(0), 1000)
  assert.equal(retryDelay(1), 3000)
})

test('Retry-After 读秒数或 HTTP 日期，封顶 10 秒', () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0)
  assert.equal(parseRetryAfter('2', now), 2000)
  assert.equal(parseRetryAfter('0', now), 0)
  assert.equal(parseRetryAfter('120', now), RETRY_AFTER_CAP_MS)
  assert.equal(parseRetryAfter(new Date(now + 5000).toUTCString(), now), 5000)
  assert.equal(parseRetryAfter(new Date(now - 5000).toUTCString(), now), 0)
  assert.equal(parseRetryAfter(new Date(now + 60_000).toUTCString(), now), RETRY_AFTER_CAP_MS)
  assert.equal(parseRetryAfter('not a date', now), undefined)
  assert.equal(parseRetryAfter('', now), undefined)

  // The server's own pause replaces the backoff for that attempt, still capped.
  assert.equal(retryPlan({ ...base, status: 429, retryAfter: '2' })?.delayMs, 2000)
  assert.equal(retryPlan({ ...base, status: 429, retryAfter: '120' })?.delayMs, 10_000)
  assert.equal(retryPlan({ ...base, status: 429, retryAfter: 'junk' })?.delayMs, 1000)
})
