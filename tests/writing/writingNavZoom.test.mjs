/**
 * The manuscript's zoom, without a DOM: the channel the page head and the
 * editor share, the stops it moves through, and the one thing that decides
 * whether it follows the pane.
 *
 * The arithmetic that paints the page and keeps a point under the reader's eye
 * is the file reader's (`zoom.ts`, tested by `tests/zoom.test.mjs`); what this
 * file adds is one preference per manuscript — `auto`, or a number — the same
 * stops as a PDF, and the memory that makes a re-opened manuscript come back at
 * its scale. The e2e presses the real keys and measures the painted page; this
 * pins the rules behind them.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fitZoom,
  manuscriptZoom,
  manuscriptZoomKey,
  resetManuscriptZoom,
  resetManuscriptZoomMemory
} from '../../src/renderer/src/writing/editor/nav/zoom.ts'

test('缩放键：每篇文稿一个 key，与文件阅读器的视图偏好放在一起', () => {
  assert.equal(manuscriptZoomKey({ projectId: 'p1', folder: '开题报告' }), 'manuscript:p1:开题报告')
  assert.notEqual(
    manuscriptZoomKey({ projectId: 'p1', folder: '甲' }),
    manuscriptZoomKey({ projectId: 'p1', folder: '乙' })
  )
})

test('适应宽度：整列放进窗格，永不大于 1，量不出数时不缩放', () => {
  // The column is the paper plus the desk beside it; at a 900px pane the
  // scroller hands it 700, so A4 at 96dpi comes to 0.85.
  assert.equal(Number(fitZoom(700, 858).toFixed(4)), 0.8159)
  assert.equal(fitZoom(1400, 858), 1, '窗格比纸宽时不该放大')
  assert.equal(fitZoom(400, 858), 0.75, '适宽不低于 75%：再窄就让纸横向滚动')
  assert.equal(fitZoom(0, 858), 1, '量不到窗格时不该缩到 0')
  assert.equal(fitZoom(700, 0), 1, '量不到纸时不该缩到 0')
})

test('缩放：默认是适应宽度，⌘= 之后才是一个数', () => {
  resetManuscriptZoomMemory()
  const zoom = manuscriptZoom('manuscript:p1:模式')
  assert.equal(zoom.auto, true, '没动过的文稿不是适应宽度')
  // No sheet has measured anything yet, so the fit cannot be known: the head
  // prints 100% for a frame and the editor corrects it (see the e2e).
  assert.equal(zoom.value, 1)
  zoom.step(1)
  assert.equal(zoom.auto, false, '按过放大之后还在跟着窗格')
  assert.equal(zoom.value, 1.25)
  zoom.fit()
  assert.equal(zoom.auto, true, '⌘0 没有回到适应宽度')
})

test('缩放：档位与 PDF 相同，从当前值往上走一格', () => {
  resetManuscriptZoom()
  resetManuscriptZoomMemory()
  const zoom = manuscriptZoom('manuscript:p1:档位')
  zoom.step(1)
  assert.equal(zoom.value, 1.25)
  zoom.step(1)
  assert.equal(zoom.value, 1.5)
  zoom.fit()
  // From `auto` the next stop is counted from what is on screen, not from 1:
  // a page fitted at 80% goes to 100%, a page fitted at 68% to 80%.
  assert.equal(zoom.auto, true)
  zoom.step(-1)
  assert.equal(zoom.value, 0.8)
  zoom.step(-1)
  assert.equal(zoom.value, 0.67)
})

test('缩放：连续捏合夹在两端的档位之间，提交时仍被 clamp', () => {
  resetManuscriptZoom()
  resetManuscriptZoomMemory()
  const zoom = manuscriptZoom('manuscript:p1:捏合')
  zoom.set(1.37)
  assert.equal(zoom.value, 1.37, '连续值应当原样保留')
  assert.equal(zoom.auto, false, '捏合之后还在跟着窗格')
  zoom.set(99)
  assert.equal(zoom.value, 4)
  zoom.set(-1)
  assert.equal(zoom.value, 0.5)
})

test('缩放：每篇文稿记自己的值，换一篇互不影响，重开读到同一档', () => {
  resetManuscriptZoomMemory()
  const a = manuscriptZoom('manuscript:p1:记忆甲')
  const b = manuscriptZoom('manuscript:p1:记忆乙')
  a.step(1)
  a.step(1)
  assert.equal(a.value, 1.5)
  assert.equal(b.value, 1, '另一篇文稿被这一篇的缩放带走了')
  assert.equal(b.auto, true, '另一篇文稿被这一篇改成了具体档位')
  // The editor is torn down and built again (a restore, or closing and opening
  // the manuscript): the channel is the same one, and so is the memory.
  resetManuscriptZoom()
  const reopened = manuscriptZoom('manuscript:p1:记忆甲')
  assert.equal(reopened.value, 1.5, '重开之后没有记住缩放')
  assert.equal(reopened.auto, false, '重开的文稿又跟着窗格走了')
  assert.equal(manuscriptZoom('manuscript:p1:记忆乙').auto, true)
  // 适应宽度 is not a number to remember: a manuscript the reader left fitted
  // follows the pane the next time it is opened, at whatever width it is.
  a.fit()
  resetManuscriptZoom()
  assert.equal(manuscriptZoom('manuscript:p1:记忆甲').auto, true, '适应宽度被记成了一个数')
})

test('缩放：订阅者只在状态真的变了时被通知一次，且与引擎无关', () => {
  resetManuscriptZoomMemory()
  const zoom = manuscriptZoom('manuscript:p1:通知')
  const seen = []
  const off = zoom.subscribe((state) => seen.push([state.value, state.auto]))
  zoom.set(1.25)
  zoom.set(1.25, { x: 10, y: 20 })
  zoom.step(1)
  assert.deepEqual(seen, [[1.25, false], [1.5, false]], '同一个值提交两次，或者通知多了')
  off()
  zoom.fit()
  assert.deepEqual(seen, [[1.25, false], [1.5, false]], '退订之后还在通知')
  assert.equal(zoom.value, 1)
  assert.equal(zoom.auto, true)
})
