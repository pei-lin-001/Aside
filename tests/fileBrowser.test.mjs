import assert from 'node:assert/strict'
import test from 'node:test'

import {
  crumbsOf,
  filterEntries,
  joinPath,
  nameOf,
  parentOf,
  rankFiles
} from '../src/renderer/src/fileBrowser.ts'

test('filterEntries：大小写不敏感，空词全给，目录与文件各自保持原顺序', () => {
  const entries = [
    { name: 'src', kind: 'dir' },
    { name: 'Readme.md', kind: 'file' },
    { name: 'main.ts', kind: 'file' }
  ]
  assert.deepEqual(filterEntries(entries, ''), entries)
  assert.deepEqual(filterEntries(entries, '  '), entries)
  assert.deepEqual(filterEntries(entries, 'MAIN'), [{ name: 'main.ts', kind: 'file' }])
  // `r` hits both a directory and a file; the listing's order is kept.
  assert.deepEqual(filterEntries(entries, 'r'), [entries[0], entries[1]])
  assert.deepEqual(filterEntries(entries, 'nope'), [])
})

test('joinPath / parentOf / nameOf / crumbsOf：根是空串，层级用 /', () => {
  assert.equal(joinPath('', 'a.md'), 'a.md')
  assert.equal(joinPath('src', 'a.md'), 'src/a.md')
  assert.equal(joinPath('src/', 'a.md'), 'src/a.md')

  assert.equal(parentOf('src/main/turn.ts'), 'src/main')
  assert.equal(parentOf('src'), '')
  assert.equal(parentOf(''), '')
  assert.equal(nameOf('src/main/turn.ts'), 'turn.ts')
  assert.equal(nameOf('src'), 'src')

  assert.deepEqual(crumbsOf(''), [])
  assert.deepEqual(crumbsOf('src'), [{ name: 'src', path: 'src' }])
  assert.deepEqual(crumbsOf('src/main'), [
    { name: 'src', path: 'src' },
    { name: 'main', path: 'src/main' }
  ])
})

test('rankFiles：子序列匹配，连续与路径分隔加分，大小写不敏感', () => {
  const files = ['src/main/turn.ts', 'src/main/store.ts', 'README.md']
  assert.deepEqual(rankFiles(files, 'turn'), ['src/main/turn.ts'])
  assert.deepEqual(rankFiles(files, 'smt'), ['src/main/turn.ts', 'src/main/store.ts'])
  assert.deepEqual(rankFiles(files, 'readme'), ['README.md'])
  assert.deepEqual(rankFiles(files, 'zzz'), [])

  // A run of letters beats the same letters scattered across segments.
  assert.deepEqual(rankFiles(['src/a-b-c.ts', 'src/xabc.ts'], 'abc'), [
    'src/xabc.ts',
    'src/a-b-c.ts'
  ])
})

test('rankFiles：平分保持索引顺序，limit 生效，空词没有结果', () => {
  const files = ['a/x.ts', 'b/x.ts', 'c/x.ts']
  assert.deepEqual(rankFiles(files, 'x'), files)
  assert.deepEqual(rankFiles(files, 'x', 2), files.slice(0, 2))
  assert.deepEqual(rankFiles(files, '', 2), [])
  assert.deepEqual(rankFiles(files, 'x', 0), [])
})
