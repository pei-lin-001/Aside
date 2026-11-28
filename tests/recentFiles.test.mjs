import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RECENT_KEY,
  RECENT_MAX,
  recentOf,
  rememberFile
} from '../src/renderer/src/recentFiles.ts'

/** The module only needs getItem/setItem; a Map is the whole storage. */
function memory() {
  const values = new Map()
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => void values.set(key, String(value))
  }
}

test('最近：新的在前、去重、按项目分开，没记录给空数组', () => {
  const store = memory()
  assert.deepEqual(recentOf(store, 'p1'), [])

  rememberFile(store, 'p1', 'src/a.ts')
  rememberFile(store, 'p1', 'README.md')
  assert.deepEqual(recentOf(store, 'p1'), ['README.md', 'src/a.ts'])

  // Opening a file again moves it to the front instead of adding a row.
  rememberFile(store, 'p1', 'src/a.ts')
  assert.deepEqual(recentOf(store, 'p1'), ['src/a.ts', 'README.md'])

  rememberFile(store, 'p2', 'notes/today.md')
  assert.deepEqual(recentOf(store, 'p1'), ['src/a.ts', 'README.md'])
  assert.deepEqual(recentOf(store, 'p2'), ['notes/today.md'])
})

test('最近：每个项目最多留 RECENT_MAX 条，最旧的落下去', () => {
  const store = memory()
  for (let index = 0; index < RECENT_MAX + 3; index += 1)
    rememberFile(store, 'p1', `f${index}.md`)
  const recent = recentOf(store, 'p1')
  assert.equal(recent.length, RECENT_MAX)
  assert.equal(recent[0], `f${RECENT_MAX + 2}.md`)
  assert.equal(recent.at(-1), 'f3.md')
})

test('最近：坏掉或形状不对的存储当成没有，下一次写入仍然可用', () => {
  const store = memory()
  store.setItem(RECENT_KEY, '{not json')
  assert.deepEqual(recentOf(store, 'p1'), [])
  rememberFile(store, 'p1', 'a.md')
  assert.deepEqual(recentOf(store, 'p1'), ['a.md'])

  store.setItem(RECENT_KEY, JSON.stringify({ p1: ['a.md', 3, '', null, 'b.md'] }))
  assert.deepEqual(recentOf(store, 'p1'), ['a.md', 'b.md'])

  store.setItem(RECENT_KEY, JSON.stringify(['a.md']))
  assert.deepEqual(recentOf(store, 'p1'), [])
})

test('最近：空的项目或路径不写', () => {
  const store = memory()
  rememberFile(store, '', 'a.md')
  rememberFile(store, 'p1', '')
  assert.deepEqual([...store.values.keys()], [])
})
