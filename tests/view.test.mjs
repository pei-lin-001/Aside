import assert from 'node:assert/strict'
import test from 'node:test'

import { popView, pushView, viewFor, VIEW_STACK_MAX } from '../src/renderer/src/view.ts'

test('没有正文的会话打开的是对话', () => {
  assert.deepEqual(viewFor({ id: 's1' }), { kind: 'conversation' })
})

test('挂了正文的会话打开的是那份正文', () => {
  const doc = { kind: 'file', projectId: 'p1', path: 'notes/一章.md' }
  assert.deepEqual(viewFor({ id: 's1', doc }), { kind: 'document', doc })
})

test('viewStack：压栈保留最近 20 条，弹栈给出上一步', () => {
  const step = (path) => ({ view: { kind: 'project', projectId: 'p1', path } })
  let stack = []
  for (let index = 0; index < VIEW_STACK_MAX + 5; index += 1) stack = pushView(stack, step(`d${index}`))
  assert.equal(stack.length, VIEW_STACK_MAX)
  // The oldest steps fall off the bottom; the newest is still last.
  assert.equal(stack[0].view.path, 'd5')
  assert.equal(stack.at(-1).view.path, `d${VIEW_STACK_MAX + 4}`)

  const popped = popView(stack)
  assert.deepEqual(popped.entry, step(`d${VIEW_STACK_MAX + 4}`))
  assert.equal(popped.stack.length, VIEW_STACK_MAX - 1)
  // Neither call rewrites the array it was given.
  assert.equal(stack.length, VIEW_STACK_MAX)

  // A conversation step carries the session back(); a project step does not.
  const conversation = { view: { kind: 'conversation' }, sessionId: 's1' }
  assert.deepEqual(pushView([], conversation), [conversation])
  assert.deepEqual(popView([conversation]).entry, conversation)

  assert.deepEqual(popView([]), { entry: undefined, stack: [] })
})
