import assert from 'node:assert/strict'
import test from 'node:test'

import {
  canGoBack,
  canGoForward,
  EMPTY_TRAIL,
  entryFor,
  stepBack,
  stepForward,
  trailOf,
  trailOwner,
  TRAIL_MAX,
  visit,
  withTrail
} from '../src/renderer/src/fileTrail.ts'

const file = (path, projectId = 'p1') => ({ kind: 'file', projectId, path })
const key = (path) => `file:p1:${path}`

/** A trail built by visiting files in order, with the one on screen last. */
function visited(paths) {
  let trail = EMPTY_TRAIL
  let current = null
  for (const path of paths) {
    const next = entryFor(file(path))
    trail = visit(trail, next, current)
    current = next
  }
  return { trail, current }
}

test('文件历史：一个项目一条轨迹，没有项目的对话各用各的', () => {
  assert.equal(trailOwner(file('a.md'), 's1'), 'project:p1')
  assert.equal(trailOwner(file('a.md', 'p2'), 's1'), 'project:p2')
  assert.equal(trailOwner({ kind: 'paper', paperId: 'x' }, 's1'), 'session:s1')
  assert.equal(trailOwner({ kind: 'paper', paperId: 'x' }, null), 'session:')

  const trails = withTrail({}, 'project:p1', EMPTY_TRAIL)
  assert.deepEqual(trails, {}, '空轨迹不占位置')
  assert.deepEqual(trailOf(trails, 'project:p1'), EMPTY_TRAIL)
})

test('文件历史：打开文件 A 再打开 B，退回 A，再前进回 B', () => {
  const first = visited(['a.md'])
  const trail = visit(first.trail, entryFor(file('b.md')), first.current)
  assert.deepEqual(trail.back.map((entry) => entry.key), [key('a.md')])
  assert.deepEqual(trail.forward, [])
  assert.equal(canGoBack(trail), true)
  assert.equal(canGoForward(trail), false)

  const back = stepBack(trail, entryFor(file('b.md')))
  assert.ok(back)
  assert.equal(back.target.key, key('a.md'))
  assert.deepEqual(back.trail.back, [])
  assert.deepEqual(back.trail.forward.map((entry) => entry.key), [key('b.md')])

  const ahead = stepForward(back.trail, back.target)
  assert.ok(ahead)
  assert.equal(ahead.target.key, key('b.md'))
  assert.deepEqual(ahead.trail.back.map((entry) => entry.key), [key('a.md')])
  assert.deepEqual(ahead.trail.forward, [])
})

test('文件历史：没有可退的就什么也不做', () => {
  assert.equal(stepBack(EMPTY_TRAIL, entryFor(file('a.md'))), null)
  assert.equal(stepForward(EMPTY_TRAIL, entryFor(file('a.md'))), null)
  assert.equal(stepBack({ back: [], forward: [] }, null), null)
})

test('文件历史：新去处清掉前进栈，同一份文件不算新去处', () => {
  const { trail, current } = visited(['a.md', 'b.md'])
  const back = stepBack(trail, current)
  const branched = visit(back.trail, entryFor(file('c.md')), back.target)
  assert.deepEqual(branched.back.map((entry) => entry.key), [key('a.md')])
  assert.deepEqual(branched.forward, [])

  // Clicking the file already on screen changes nothing at all.
  assert.equal(visit(branched, entryFor(file('c.md')), entryFor(file('c.md'))), branched)
})

test('文件历史：路径的写法不影响键，轨迹不会记两份', () => {
  const first = visited(['./a.md'])
  const trail = visit(first.trail, entryFor(file('b.md')), first.current)
  const back = stepBack(trail, entryFor(file('b.md')))
  assert.equal(back.target.doc.path, 'a.md')
  assert.equal(back.target.key, key('a.md'))
})

test('文件历史：轨迹有上限，最旧的先掉出去', () => {
  const paths = Array.from({ length: TRAIL_MAX + 8 }, (_, index) => `f${index}.md`)
  const { trail, current } = visited(paths)
  assert.equal(trail.back.length, TRAIL_MAX)
  // The oldest visits fall off the far end; the newest is always the nearest.
  assert.equal(trail.back[trail.back.length - 1].key, key(`f${paths.length - 2}.md`))
  assert.equal(trail.back[0].key, key(`f${paths.length - 1 - TRAIL_MAX}.md`))
  assert.equal(current.key, key(`f${paths.length - 1}.md`))
})
