import assert from 'node:assert/strict'
import test from 'node:test'

import {
  recallScroll,
  recallZoom,
  rememberScroll,
  rememberZoom,
  restoreTop
} from '../src/renderer/src/scrollMemory.ts'

test('记下的位置贴底 → 从尾部开始并跟着输出', () => {
  rememberScroll('s1:t1', { top: 860, atBottom: true })
  // The pane grew since: a tail is a tail, not a pixel count.
  assert.deepEqual(restoreTop(recallScroll('s1:t1'), 2000), { top: 2000, stick: true })
})

test('记下的位置在中间 → 恢复原处且不跟随', () => {
  rememberScroll('s1:t1', { top: 420, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('s1:t1'), 2000), { top: 420, stick: false })
})

test('超出范围的位置钳制到新的两端', () => {
  rememberScroll('past-end', { top: 9000, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('past-end'), 2000), { top: 2000, stick: false })
  rememberScroll('before-start', { top: -40, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('before-start'), 2000), { top: 0, stick: false })
  // A pane that has no scrollable height at all is its own end.
  rememberScroll('empty', { top: 300, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('empty'), 0), { top: 0, stick: false })
  rememberScroll('negative-max', { top: 10, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('negative-max'), -10), { top: 0, stick: false })
})

test('没有记录 → 没有可恢复的位置，调用方按原样打开', () => {
  assert.equal(recallScroll('never-seen'), undefined)
})

test('每个键各记各的，后一次覆盖前一次', () => {
  rememberScroll('a:1', { top: 100, atBottom: false })
  rememberScroll('a:2', { top: 200, atBottom: false })
  rememberScroll('a:1', { top: 300, atBottom: false })
  assert.deepEqual(recallScroll('a:1'), { top: 300, atBottom: false })
  assert.deepEqual(recallScroll('a:2'), { top: 200, atBottom: false })
  // An empty key is not a place.
  rememberScroll('', { top: 500, atBottom: false })
  assert.equal(recallScroll(''), undefined)
})

test('缩放按文件记住：没缩放过的文件回到 fit', () => {
  assert.equal(recallZoom('pdf:a'), 1)
  rememberZoom('pdf:a', 1.5)
  assert.equal(recallZoom('pdf:a'), 1.5)
  rememberZoom('pdf:b', 0.67)
  assert.equal(recallZoom('pdf:a'), 1.5)
  assert.equal(recallZoom('pdf:b'), 0.67)
  rememberZoom('pdf:a', 1)
  assert.equal(recallZoom('pdf:a'), 1)
})
