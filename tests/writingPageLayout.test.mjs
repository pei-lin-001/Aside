import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BODY_SIZE_PT,
  LINE_SPACING,
  MARGIN_CM,
  PAGE,
  TEXT_WIDTH_CM
} from '../src/main/writing/export/layout.ts'
import {
  MIN_SIDE_MARGIN_PX,
  SHEET,
  sheetStyle,
  sideMarginPx
} from '../src/renderer/src/writing/pageLayout.ts'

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
  assert.equal(style['--sheet-text'], '16cm')
  assert.match(style['--sheet-pad'] ?? '', /clamp\(24px, .*var\(--sheet-text\).*var\(--sheet-margin\)/)
})

test('窄栏先缩页边距：16cm 行宽保住，直到页边距降到 24px', () => {
  const a4 = (SHEET.widthMm / 10) * (96 / 2.54)
  assert.ok(Math.abs(sideMarginPx(a4) - SHEET.marginCm * (96 / 2.54)) < 0.01, '整张 A4 上是 2.5cm')
  const text = TEXT_WIDTH_CM * (96 / 2.54)
  // At exactly the measure plus two floors the margin is still 24px…
  assert.equal(sideMarginPx(text + MIN_SIDE_MARGIN_PX * 2), MIN_SIDE_MARGIN_PX)
  // …and a narrower paper keeps the 24px floor while the column gives way.
  assert.equal(sideMarginPx(text + 20), MIN_SIDE_MARGIN_PX)
  // Between the two the measure is unchanged and the margin takes the slack.
  const between = text + 2 * 60
  assert.ok(Math.abs(sideMarginPx(between) - 60) < 0.01)
})
