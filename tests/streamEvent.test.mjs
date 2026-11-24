import assert from 'node:assert/strict'
import test from 'node:test'

import { belongsToActiveStream } from '../src/shared/streamEvent.ts'

test('旧请求的尾部事件不能进入停止后新开的流', () => {
  const replacement = { requestId: 'new-request' }

  assert.equal(belongsToActiveStream(replacement, { requestId: 'old-request' }), false)
  assert.equal(belongsToActiveStream(replacement, { requestId: 'new-request' }), true)
  assert.equal(belongsToActiveStream(null, { requestId: 'new-request' }), false)
})
