import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_PERMISSION_MODE,
  PERMISSION_LABELS,
  PERMISSION_MODES,
  allowsWrites,
  isInsidePath,
  isProtectedPath,
  normalizePermissionMode,
  refusalFor,
  runsWithoutAsking
} from '../src/shared/permissions.ts'

test('四个档位，默认工作区可改', () => {
  assert.deepEqual([...PERMISSION_MODES], ['read', 'ask', 'workspace', 'full'])
  assert.deepEqual(
    PERMISSION_MODES.map((mode) => PERMISSION_LABELS[mode]),
    ['只读', '询问', '工作区可改', '完全权限']
  )
  assert.equal(DEFAULT_PERMISSION_MODE, 'workspace')
  assert.equal(normalizePermissionMode(undefined), 'workspace')
  assert.equal(normalizePermissionMode('nope'), 'workspace')
  assert.equal(normalizePermissionMode('read'), 'read')
})

test('工作区可改与完全权限不问读者，询问和只读不直接写', () => {
  assert.equal(runsWithoutAsking('workspace'), true)
  assert.equal(runsWithoutAsking('full'), true)
  assert.equal(runsWithoutAsking('ask'), false)
  assert.equal(runsWithoutAsking('read'), false)
  assert.equal(allowsWrites('read'), false)
  assert.equal(allowsWrites('ask'), true)
})

test('只读拒绝每一次写入，读不受影响', () => {
  const refusal = refusalFor({ mode: 'read', mutates: true, root: '/p', target: '/p/a.md' })
  assert.match(refusal, /只读/)
  assert.equal(refusalFor({ mode: 'read', mutates: false, root: '/p', target: '/p/a.md' }), undefined)
})

test('询问与工作区可改都限定在项目目录里', () => {
  for (const mode of ['ask', 'workspace']) {
    assert.equal(refusalFor({ mode, mutates: true, root: '/p', target: '/p/src/a.ts' }), undefined)
    assert.match(refusalFor({ mode, mutates: true, root: '/p', target: '/p2/a.ts' }), /项目/)
  }
  // A write outside the project is refused in these modes, even when nothing
  // asks the reader first.
  assert.match(
    refusalFor({ mode: 'workspace', mutates: true, root: '/p', target: '/etc/passwd' }),
    /项目/
  )
})

test('没有项目目录时写入被拒绝（文件工具也就没有根目录）', () => {
  assert.match(refusalFor({ mode: 'workspace', mutates: true }), /项目目录/)
  assert.match(refusalFor({ mode: 'ask', mutates: true }), /项目目录/)
})

test('完全权限可以写项目外，但禁写清单照旧', () => {
  const options = { userData: '/Users/me/Library/Application Support/study-chat', home: '/Users/me' }
  assert.equal(
    refusalFor({ mode: 'full', mutates: true, root: '/p', target: '/tmp/x/a.txt', options }),
    undefined
  )
  for (const target of [
    '/Users/me/Library/Application Support/study-chat/sessions/a.json',
    '/Users/me/.ssh/id_ed25519',
    '/Users/me/Library/Keychains/login.keychain-db',
    '/Users/me/.aws/credentials'
  ])
    assert.match(refusalFor({ mode: 'full', mutates: true, root: '/p', target, options }), /不允许/, target)
})

test('禁写清单按真实路径判断，短名字相同不算', () => {
  const options = { home: '/Users/me' }
  assert.equal(isProtectedPath('/Users/me/.ssh2/key', options), false)
  // Any .ssh inside the home is the reader's key folder, wherever it sits.
  assert.equal(isProtectedPath('/Users/me/work/.ssh', options), false)
  assert.equal(isProtectedPath('/Users/me/.ssh', options), true)
  // A path that merely contains the name is not the folder itself.
  assert.equal(isProtectedPath('/Users/me/Library/Keychains-backup/x', options), false)
})

test('isInsidePath 按目录边界比较', () => {
  assert.equal(isInsidePath('/a/b', '/a/b'), true)
  assert.equal(isInsidePath('/a/b', '/a/b/c'), true)
  assert.equal(isInsidePath('/a/b', '/a/bc'), false)
  assert.equal(isInsidePath('/a/b/', '/a/b/c'), true)
})
