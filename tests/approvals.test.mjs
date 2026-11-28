import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test from 'node:test'

import { Approvals } from '../src/main/approvals.ts'

const listeners = (signal) => getEventListeners(signal, 'abort').length

test('允许后审批返回 true，且不会在信号上留下监听器', async () => {
  const approvals = new Approvals()
  const controller = new AbortController()
  const pending = approvals.wait('r1:c1', controller.signal)
  assert.equal(listeners(controller.signal), 1)

  approvals.answer('r1:c1', true)
  assert.equal(await pending, true)
  // A second click for the same row has nothing left to answer.
  approvals.answer('r1:c1', false)
  assert.equal(await pending, true)
  assert.equal(listeners(controller.signal), 0)
})

test('停止让等待中的审批返回 false，别的请求的审批不受影响', async () => {
  const approvals = new Approvals()
  const first = new AbortController()
  const second = new AbortController()
  const one = approvals.wait('r1:c1', first.signal)
  const two = approvals.wait('r2:c1', second.signal)

  approvals.abortRequest('r1')
  assert.equal(await one, false)
  assert.equal(listeners(first.signal), 0)
  assert.equal(listeners(second.signal), 1)

  // A click on the stopped request is ignored; the other one still works.
  approvals.answer('r1:c1', true)
  assert.equal(await one, false)
  approvals.answer('r2:c1', false)
  assert.equal(await two, false)
  assert.equal(listeners(second.signal), 0)
})

test('早已停止的请求不再挂起，也不会登记监听器', async () => {
  const approvals = new Approvals()
  const controller = new AbortController()
  controller.abort()

  const pending = approvals.wait('r1:c1', controller.signal)
  assert.equal(await pending, false)
  assert.equal(listeners(controller.signal), 0)
  // Nothing was registered, so a late click cannot flip the result.
  approvals.answer('r1:c1', true)
  assert.equal(await pending, false)
})

test('审批键按请求隔离，未知的键什么也不做', async () => {
  const approvals = new Approvals()
  const controller = new AbortController()
  const pending = approvals.wait('r1:c1', controller.signal)

  approvals.answer('r1:c2', true)
  approvals.answer('r2:c1', true)
  approvals.abortRequest('r2')
  assert.equal(listeners(controller.signal), 1)

  approvals.abortRequest('r1')
  assert.equal(await pending, false)
  assert.equal(listeners(controller.signal), 0)
})
