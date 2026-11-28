import assert from 'node:assert/strict'
import test from 'node:test'

import { viewFor } from '../src/renderer/src/view.ts'

test('没有正文的会话打开的是对话', () => {
  assert.deepEqual(viewFor({ id: 's1' }), { kind: 'conversation' })
})

test('挂了正文的会话打开的是那份正文', () => {
  const doc = { kind: 'file', projectId: 'p1', path: 'notes/一章.md' }
  assert.deepEqual(viewFor({ id: 's1', doc }), { kind: 'document', doc })
})
