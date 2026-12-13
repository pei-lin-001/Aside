import assert from 'node:assert/strict'
import test from 'node:test'

import { stepSessionId, visibleSessionIds } from '../src/shared/railOrder.ts'

const meta = (id, projectId, updatedAt, pinnedAt) => ({
  id,
  title: id,
  createdAt: updatedAt,
  updatedAt,
  ...(projectId ? { projectId } : {}),
  ...(pinnedAt !== undefined ? { pinnedAt } : {})
})
const project = (id) => ({ id, name: id, root: `/tmp/${id}`, createdAt: 1 })

// Newest first, the order listSessions returns and the rail draws.
const sessions = [
  meta('loose-1', undefined, 9),
  meta('p2-1', 'p2', 8),
  meta('p1-1', 'p1', 7),
  meta('loose-2', undefined, 6),
  meta('p1-2', 'p1', 5),
  meta('gone-1', 'removed', 4),
  meta('p2-2', 'p2', 3)
]
const projects = [project('p1'), project('p2')]
const open = { projects: true, groups: [], days: [] }

test('可见顺序：项目在前，散的按日期分组在后，组内按时间', () => {
  // A conversation whose project is gone falls back to the loose list, as it
  // does in the rail.
  assert.deepEqual(visibleSessionIds({ sessions, projects, fold: open }), [
    'p1-1',
    'p1-2',
    'p2-1',
    'p2-2',
    'loose-1',
    'loose-2',
    'gone-1'
  ])
})

test('折叠：某一天整段、项目整段、单个项目组都跳过', () => {
  assert.deepEqual(
    visibleSessionIds({ sessions, projects, fold: { ...open, days: ['older'] } }),
    ['p1-1', 'p1-2', 'p2-1', 'p2-2']
  )
  assert.deepEqual(
    visibleSessionIds({ sessions, projects, fold: { ...open, projects: false } }),
    ['loose-1', 'loose-2', 'gone-1']
  )
  assert.deepEqual(
    visibleSessionIds({ sessions, projects, fold: { ...open, groups: ['p1'] } }),
    ['p2-1', 'p2-2', 'loose-1', 'loose-2', 'gone-1']
  )
  assert.deepEqual(
    visibleSessionIds({ sessions, projects, fold: { projects: false, groups: [], days: ['older'] } }),
    []
  )
})

test('上下切换走可见顺序，两端停下，不绕回', () => {
  const ids = visibleSessionIds({ sessions, projects, fold: open })
  // Across the project/loose boundary.
  assert.equal(stepSessionId(ids, 'p2-2', 1), 'loose-1')
  assert.equal(stepSessionId(ids, 'loose-1', -1), 'p2-2')
  // Across two project groups.
  assert.equal(stepSessionId(ids, 'p1-2', 1), 'p2-1')
  assert.equal(stepSessionId(ids, 'p2-1', -1), 'p1-2')
  // Ends: no wrap.
  assert.equal(stepSessionId(ids, 'p1-1', -1), null)
  assert.equal(stepSessionId(ids, 'gone-1', 1), null)
})

test('折叠组里的对话不在列表：从近端进入，当前未知时也一样', () => {
  const ids = visibleSessionIds({ sessions, projects, fold: { ...open, groups: ['p1'] } })
  assert.deepEqual(ids, ['p2-1', 'p2-2', 'loose-1', 'loose-2', 'gone-1'])
  // p1-1's group is folded, so it has no neighbour: next enters at the top.
  assert.equal(stepSessionId(ids, 'p1-1', 1), 'p2-1')
  assert.equal(stepSessionId(ids, 'p1-1', -1), 'gone-1')
  assert.equal(stepSessionId(ids, null, 1), 'p2-1')
  assert.equal(stepSessionId(ids, null, -1), 'gone-1')
  assert.equal(stepSessionId([], 'loose-1', 1), null)
})

test('置顶：项目组内置顶行在前；散的置顶单独成组，排在最前', () => {
  // Deliberately unsorted: `visibleSessionIds` owns the order, not the caller.
  const mixed = [
    meta('loose-new', undefined, 9),
    meta('p1-new', 'p1', 8),
    meta('loose-pin', undefined, 1, 50),
    meta('p2-new', 'p2', 7),
    meta('p1-pin', 'p1', 2, 60),
    meta('loose-old', undefined, 3),
    meta('p1-old', 'p1', 4)
  ]
  assert.deepEqual(
    visibleSessionIds({ sessions: mixed, projects: [project('p1'), project('p2')], fold: open }),
    [
      // 项目组各自置顶在前，不把 p1-pin 提到散的置顶层之上。
      'p1-pin',
      'p1-new',
      'p1-old',
      'p2-new',
      // 散的：置顶单独一组，然后其余按时间。
      'loose-pin',
      'loose-new',
      'loose-old'
    ]
  )
})
