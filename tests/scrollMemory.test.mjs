import assert from 'node:assert/strict'
import test from 'node:test'

import {
  anchorTop,
  parseSpots,
  recallScroll,
  rememberScroll,
  resetScrollMemory,
  restoreTop,
  spotFrom,
  spotsToJSON
} from '../src/renderer/src/scrollMemory.ts'

/** Messages at content offsets, the way Thread measures them. */
const at = (...tops) => tops.map((top, index) => ({ id: `n${index + 1}`, top }))


test('记下的位置贴底 → 从尾部开始并跟着输出', () => {
  resetScrollMemory()
  rememberScroll('s1:t1', { top: 860, atBottom: true })
  // The pane grew since: a tail is a tail, not a pixel count.
  assert.deepEqual(restoreTop(recallScroll('s1:t1'), 2000), { top: 2000, stick: true })
})

test('记下的位置在中间 → 恢复原处且不跟随', () => {
  resetScrollMemory()
  rememberScroll('s1:t1', { top: 420, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('s1:t1'), 2000), { top: 420, stick: false })
})

test('超出范围的位置钳制到新的两端', () => {
  resetScrollMemory()
  rememberScroll('past-end', { top: 9000, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('past-end'), 2000), { top: 2000, stick: false })
  rememberScroll('before-start', { top: -40, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('before-start'), 2000), { top: 0, stick: false })
  rememberScroll('empty', { top: 300, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('empty'), 0), { top: 0, stick: false })
  rememberScroll('negative-max', { top: 10, atBottom: false })
  assert.deepEqual(restoreTop(recallScroll('negative-max'), -10), { top: 0, stick: false })
})

test('没有记录 → 没有可恢复的位置，调用方按原样打开', () => {
  resetScrollMemory()
  assert.equal(recallScroll('never-seen'), undefined)
})

test('每个键各记各的，后一次覆盖前一次', () => {
  resetScrollMemory()
  rememberScroll('a:1', { top: 100, atBottom: false })
  rememberScroll('a:2', { top: 200, atBottom: false })
  rememberScroll('a:1', { top: 300, atBottom: false })
  assert.deepEqual(recallScroll('a:1'), { top: 300, atBottom: false })
  assert.deepEqual(recallScroll('a:2'), { top: 200, atBottom: false })
  // An empty key is not a place.
  rememberScroll('', { top: 500, atBottom: false })
  assert.equal(recallScroll(''), undefined)
})

test('记下的是锚点：顶部那条消息和它在边缘上方多远', () => {
  const messages = at(0, 700, 1600, 2500)
  // Scrolled 940: the second message's own top sat 240 above the edge, so the
  // reader was reading the second one.
  assert.deepEqual(spotFrom(messages, 940, false), {
    top: 940,
    atBottom: false,
    anchor: { nodeId: 'n2', offset: 240 }
  })
  // Above everything: the first message anchors with a negative offset.
  assert.deepEqual(spotFrom(messages, 0, false).anchor, { nodeId: 'n1', offset: 0 })
  // A pane with no messages yet has no anchor, only the pixel fallback.
  assert.equal(spotFrom([], 120, false).anchor, undefined)
})

test('还原按锚点落回同一条消息，高度变了也对', () => {
  const before = at(0, 700, 1600, 2500)
  const spot = spotFrom(before, 940, false)
  // Typesetting a formula above grew every message by 120: the pixels moved,
  // the place (second message's top minus the same distance) did not.
  const after = at(0, 820, 1840, 2860)
  assert.equal(anchorTop(spot, after, 3000), 820 - 240)
  // The answer itself may now be past the new end: clamped, never negative and
  // never beyond the last pixel the pane can scroll to.
  assert.equal(anchorTop(spot, after, 500), 500)
  assert.equal(anchorTop({ ...spot, anchor: { nodeId: 'n1', offset: -900 } }, at(0, 820), 3000), 900)
  // The message is gone (deleted, retried): no anchor answer.
  const withoutSecond = [
    { id: 'n1', top: 0 },
    { id: 'n3', top: 1600 },
    { id: 'n4', top: 2500 }
  ]
  assert.equal(anchorTop(spot, withoutSecond, 3000), null)
  assert.equal(anchorTop({ ...spot, anchor: { nodeId: 'gone', offset: 10 } }, after, 3000), null)
  // An old record with no anchor keeps its pixels.
  assert.equal(anchorTop({ top: 10, atBottom: false }, before, 3000), null)
})

test('锚点存盘：结构不对的记录丢掉，好的读回来', () => {
  const spots = parseSpots({
    's:t': { top: 940, atBottom: false, anchor: { nodeId: 'n3', offset: 80 } },
    'no-anchor': { top: 20, atBottom: true },
    broken: { top: 'high', atBottom: false },
    'no-bottom': { top: 10 },
    nothing: null,
    'bad-anchor': { top: 5, atBottom: false, anchor: { nodeId: '', offset: 1 } }
  })
  assert.deepEqual(spots.get('s:t'), {
    top: 940,
    atBottom: false,
    anchor: { nodeId: 'n3', offset: 80 }
  })
  // A spot without an anchor is still a spot: it restores by pixels.
  assert.deepEqual(spots.get('no-anchor'), { top: 20, atBottom: true })
  assert.equal(spots.get('broken'), undefined)
  assert.equal(spots.get('no-bottom'), undefined)
  assert.equal(spots.get('nothing'), undefined)
  assert.deepEqual(spots.get('bad-anchor'), { top: 5, atBottom: false })
})

test('存盘的是窗口里最新的那些位置，读回来能直接还原', () => {
  resetScrollMemory()
  rememberScroll('k', { top: 30, atBottom: false, anchor: { nodeId: 'n9', offset: 12 } })
  const back = parseSpots(spotsToJSON())
  assert.deepEqual(back.get('k'), {
    top: 30,
    atBottom: false,
    anchor: { nodeId: 'n9', offset: 12 }
  })
})

test('缩放按文件记住：没缩放过的文件回到 fit', async () => {
  const { recallZoom, rememberZoom } = await import('../src/renderer/src/scrollMemory.ts')
  assert.equal(recallZoom('pdf:a'), 1)
  rememberZoom('pdf:a', 1.5)
  assert.equal(recallZoom('pdf:a'), 1.5)
  rememberZoom('pdf:b', 0.67)
  assert.equal(recallZoom('pdf:a'), 1.5)
  assert.equal(recallZoom('pdf:b'), 0.67)
  rememberZoom('pdf:a', 1)
  assert.equal(recallZoom('pdf:a'), 1)
})
