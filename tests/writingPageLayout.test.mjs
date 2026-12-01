import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BODY_SIZE_PT,
  LINE_SPACING,
  MARGIN_CM,
  PAGE,
  TEXT_WIDTH_CM
} from '../src/main/writing/export/layout.ts'
import { SHEET, sheetStyle } from '../src/renderer/src/writing/pageLayout.ts'

/**
 * The editor draws an A4 sheet; the exporters print one. They are two files
 * (the renderer must not import the main process), so the numbers are mirrored —
 * and this is the guard that keeps a change on either side from making the
 * screen and the paper disagree.
 */

test('编辑器的纸面与导出版的 A4 是同一组数值', () => {
  assert.equal(SHEET.widthMm, PAGE.widthMm)
  assert.equal(SHEET.heightMm, PAGE.heightMm)
  assert.equal(SHEET.marginCm, MARGIN_CM)
  assert.equal(SHEET.bodySizePt, BODY_SIZE_PT)
  assert.equal(SHEET.lineSpacing, LINE_SPACING)
  // The text column is the page minus both margins; the editor's paper must
  // leave the same measure.
  assert.equal(SHEET.widthMm / 10 - SHEET.marginCm * 2, TEXT_WIDTH_CM)
})

test('sheetStyle：纸面的几何是这一组 CSS 变量', () => {
  const style = sheetStyle()
  assert.equal(style['--sheet-w'], '210mm')
  assert.equal(style['--sheet-margin'], '2.5cm')
  assert.equal(style['--sheet-ratio'], String(297 / 210))
  assert.equal(style['--sheet-body'], '12pt')
  assert.equal(style['--sheet-leading'], '1.5')
})
