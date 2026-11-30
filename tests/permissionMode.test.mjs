import assert from 'node:assert/strict'
import test from 'node:test'

import { permissionFor, permissionSource } from '../src/renderer/src/permission.ts'
import { appendNode, createSession, forkThread, setSessionPermission, setThreadPermission } from '../src/renderer/src/session.ts'

const node = (id, role, content) => ({ id, role, content, createdAt: 1 })

function conversation() {
  let session = createSession('p1')
  const main = session.mainThreadId
  session = appendNode(session, main, node('u1', 'user', '主问题'))
  session = appendNode(session, main, node('a1', 'assistant', '主回答'))
  const fork = forkThread(session, main, 'a1', 'quick')
  session = fork.session
  return { session, main, branch: fork.threadId }
}

test('没选过时用设置里的默认值，默认是工作区可改', () => {
  const { session, main, branch } = conversation()
  assert.equal(permissionFor({ source: permissionSource(session, main) }), 'workspace')
  assert.equal(permissionFor({ source: permissionSource(session, branch) }), 'workspace')
  assert.equal(
    permissionFor({ source: permissionSource(session, main), settings: {} }),
    'workspace'
  )
  assert.equal(
    permissionFor({
      source: permissionSource(session, main),
      settings: { preferences: { permission: 'ask' } }
    }),
    'ask'
  )
  // A hand-edited profile with junk reads as the default, never as a crash.
  assert.equal(
    permissionFor({
      source: permissionSource(session, main),
      settings: { preferences: { permission: 'nope' } }
    }),
    'workspace'
  )
})

test('对话的档位被主对话与每个分支共用', () => {
  const { session, main, branch } = conversation()
  const changed = setSessionPermission(session, 'read')
  assert.equal(permissionFor({ source: permissionSource(changed, main) }), 'read')
  // A branch that never set its own follows the conversation it lives in.
  assert.equal(permissionFor({ source: permissionSource(changed, branch) }), 'read')
})

test('分支自己的档位优先，改了不影响主对话', () => {
  const { session, main, branch } = conversation()
  const changed = setThreadPermission(setSessionPermission(session, 'workspace'), branch, 'read')
  assert.equal(permissionFor({ source: permissionSource(changed, branch) }), 'read')
  assert.equal(permissionFor({ source: permissionSource(changed, main) }), 'workspace')
})

test('切换档位写的是对话，不是正在看的那条线程', () => {
  const { session, main } = conversation()
  // The picker calls setSessionPermission; both columns then read the new value.
  const changed = setSessionPermission(session, 'full')
  assert.equal(permissionFor({ source: permissionSource(changed, main) }), 'full')
})
