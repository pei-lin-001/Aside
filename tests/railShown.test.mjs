import assert from 'node:assert/strict'
import test from 'node:test'

import { COLUMN_MIN, MIN_SHEET_PX, RAIL_PX, SHEET_SIDE_PX, railFits, railShownFor } from '../src/renderer/src/writing/pageLayout.ts'

/**
 * U23: the rail is the first thing a manuscript gives up.
 *
 * The shell is one row — rail, middle column, right column — and the page needs
 * `MIN_SHEET_PX` of paper plus `SHEET_SIDE_PX` on each side while the column
 * beside it keeps `COLUMN_MIN`. At 900px all of that at once is 984, so the
 * rail folds on its own there; it comes back when the reader asks for it, and
 * folds again once the window has been wide and narrow again.
 *
 * These are the four cases `useRailShown` feeds to this function, told apart
 * without a browser: the hook only supplies the live width and the store.
 */

test('窄窗的账：左栏 + 右栏下限 + 纸面与它两侧的留白', () => {
  const need = RAIL_PX + COLUMN_MIN + 2 * SHEET_SIDE_PX + MIN_SHEET_PX
  assert.equal(need, 984, '220 + 200 + 2×82 + 400')
  assert.equal(railFits(need, RAIL_PX), true, '刚好够时左栏还在')
  assert.equal(railFits(need - 1, RAIL_PX), false, '少 1px 就放不下')
  // The two widths this task is measured at.
  assert.equal(railFits(900, RAIL_PX), false)
  assert.equal(railFits(1280, RAIL_PX), true)
  // What folding buys: the paper, its margins and the column's floor fit in 764.
  assert.equal(railFits(900, 0), true, '收起左栏后 900 宽放得下纸面与右栏下限')
})

test('宽窗：读者展开就显示', () => {
  assert.equal(
    railShownFor({ railOpen: true, railForced: false, sheetPage: true, windowWidth: 1280 }),
    true
  )
  assert.equal(
    railShownFor({ railOpen: true, railForced: false, sheetPage: false, windowWidth: 1280 }),
    true
  )
})

test('窄窗自动收起：纸面页在 900 宽不显示左栏', () => {
  assert.equal(
    railShownFor({ railOpen: true, railForced: false, sheetPage: true, windowWidth: 900 }),
    false
  )
})

test('窄窗手动打开：railForced 压过窗口宽度', () => {
  assert.equal(
    railShownFor({ railOpen: true, railForced: true, sheetPage: true, windowWidth: 900 }),
    true
  )
})

test('非纸面页：窄窗也照常显示左栏', () => {
  assert.equal(
    railShownFor({ railOpen: true, railForced: false, sheetPage: false, windowWidth: 900 }),
    true
  )
})

test('读者的收起是第一位：哪里都不显示', () => {
  assert.equal(
    railShownFor({ railOpen: false, railForced: true, sheetPage: false, windowWidth: 1280 }),
    false
  )
})
