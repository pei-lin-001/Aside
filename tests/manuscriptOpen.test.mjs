import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { conversationForProject, followProject } from '../src/renderer/src/manuscriptOpen.ts'

/**
 * 文稿 is a place of the middle column, so opening one cannot depend on the
 * conversation that happens to be open. These are the branches of
 * `openManuscript`'s project follow: the conversation already there, the
 * project's latest one, and a project that has none.
 */

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'src')

const meta = (id, projectId, updatedAt) => ({ id, projectId, updatedAt })

test('当前对话就在文稿的项目里：不动', () => {
  assert.deepEqual(
    conversationForProject({
      session: { projectId: 'p1' },
      projectId: 'p1',
      conversations: [meta('newer', 'p1', 9)]
    }),
    { kind: 'keep' }
  )
})

test('当前对话在别的项目：切到文稿项目最近的一个对话', () => {
  // The list is given out of order on purpose: recency is the rule, not the
  // order it arrived in.
  const conversations = [
    meta('a', 'p1', 9),
    meta('b-old', 'p2', 5),
    meta('b-new', 'p2', 7),
    meta('loose', undefined, 8)
  ]
  assert.deepEqual(
    conversationForProject({ session: { projectId: 'p1' }, projectId: 'p2', conversations }),
    { kind: 'open', id: 'b-new' }
  )
})

test('没有对话，或者对话不属于任何项目：一样跟随文稿的项目', () => {
  for (const session of [null, undefined, {}, { projectId: '' }]) {
    assert.deepEqual(
      conversationForProject({ session, projectId: 'p2', conversations: [meta('b', 'p2', 1)] }),
      { kind: 'open', id: 'b' }
    )
    assert.deepEqual(
      conversationForProject({ session, projectId: 'p2', conversations: [] }),
      { kind: 'new' }
    )
  }
})

test('项目里一个对话都没有：新建一个，不去开别的项目的', () => {
  assert.deepEqual(
    conversationForProject({
      session: { projectId: 'p1' },
      projectId: 'p2',
      conversations: [meta('a', 'p1', 3), meta('loose', undefined, 4)]
    }),
    { kind: 'new' }
  )
})

test('旧的文件会话按 session.doc 算它所在的项目', () => {
  const doc = { kind: 'file', projectId: 'p2', path: 'a.md' }
  assert.deepEqual(
    conversationForProject({ session: { doc }, projectId: 'p2', conversations: [] }),
    { kind: 'keep' }
  )
  // The doc is the project, so a session carrying another `projectId` still
  // belongs where its file is.
  assert.deepEqual(
    conversationForProject({
      session: { projectId: 'p1', doc },
      projectId: 'p1',
      conversations: []
    }),
    { kind: 'new' }
  )
})

test('followProject：能打开就打开，打不开就在项目里新开一个', async () => {
  const calls = []
  const actions = {
    open: async (id) => {
      calls.push(['open', id])
      return true
    },
    start: async (projectId) => {
      calls.push(['start', projectId])
    }
  }

  // Already there: neither action runs.
  assert.deepEqual(
    await followProject({ session: { projectId: 'p1' }, projectId: 'p1', conversations: [] }, actions),
    { kind: 'keep' }
  )
  assert.deepEqual(calls, [])

  // A conversation of the project exists: it is opened, nothing is created.
  assert.deepEqual(
    await followProject(
      { session: { projectId: 'p1' }, projectId: 'p2', conversations: [meta('b', 'p2', 1)] },
      actions
    ),
    { kind: 'open', id: 'b' }
  )
  assert.deepEqual(calls, [['open', 'b']])

  // The file is gone: a new conversation, so the manuscript is never read
  // beside another project's context.
  calls.length = 0
  const gone = {
    open: async (id) => {
      calls.push(['open', id])
      return false
    },
    start: async (projectId) => {
      calls.push(['start', projectId])
    }
  }
  assert.deepEqual(
    await followProject(
      { session: { projectId: 'p1' }, projectId: 'p2', conversations: [meta('b', 'p2', 1)] },
      gone
    ),
    { kind: 'new' }
  )
  assert.deepEqual(calls, [['open', 'b'], ['start', 'p2']])
})

// The defect this module exists for: a silent return in `openManuscript` made
// every row unclickable while the open conversation belonged elsewhere.
test('openManuscript 跟随项目，不再用项目守卫静默挡住', async () => {
  const source = await readFile(join(src, 'store', 'manuscripts.ts'), 'utf8')
  assert.match(source, /followProject\(/, 'openManuscript 没有跟随文稿的项目')
  assert.doesNotMatch(source, /canOpenProjectFile/, 'openManuscript 又用项目守卫挡住了自己')
})
