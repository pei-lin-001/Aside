import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  BODY_SIZE_PT,
  LINE_SPACING,
  MARGIN_CM,
  PAGE,
  TEXT_WIDTH_CM
} from '../src/main/writing/export/layout.ts'
import {
  COLUMN_MIN,
  CONTROL_PX,
  MIN_SHEET_PX,
  MIN_SIDE_MARGIN_PX,
  RAIL_PX,
  SHEET,
  SHEET_SIDE_PX,
  sheetStyle,
  sideMarginPx
} from '../src/renderer/src/writing/pageLayout.ts'

const ROOT = new URL('..', import.meta.url).pathname
const CSS = await readFile(join(ROOT, 'src/renderer/src/styles.css'), 'utf8')

/**
 * A token's px value, read out of the stylesheet: the two mirrored numbers
 * (`--note-slot` and `--rail-w`) are computed there from smaller tokens, so the
 * test rebuilds them from the same source rather than trusting a second copy.
 */
function tokenPx(name) {
  const match = new RegExp(`--${name}\\s*:\\s*(\\d+)px`).exec(CSS)
  assert.ok(match, `styles.css 里找不到 --${name}`)
  return Number(match[1])
}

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

// ---------------------------------------------------------------------------
// What the pane keeps beside the paper, and what the rail needs to be shown
// ---------------------------------------------------------------------------

test('纸面左右的留白是 --note-slot：42 + (--ctl + 2) + 8', () => {
  const inset = tokenPx('note-dock-inset')
  const ctl = tokenPx('ctl')
  const slot = inset + (ctl + 2) + 8
  // `--note-dock-size` is written as `calc(var(--ctl) + 2px)`; if that ever
  // stops being a literal +2, this is the line that says so.
  assert.match(CSS, /--note-dock-size:\s*calc\(var\(--ctl\) \+ 2px\)/, '--note-dock-size 不再是 --ctl + 2')
  assert.match(
    CSS,
    /--note-slot:\s*calc\(var\(--note-dock-inset\) \+ var\(--note-dock-size\) \+ 8px\)/,
    '--note-slot 不再是 inset + size + 8'
  )
  assert.equal(slot, SHEET_SIDE_PX, `--note-slot 算出来是 ${slot}，SHEET_SIDE_PX 是 ${SHEET_SIDE_PX}`)
  assert.equal(ctl, CONTROL_PX, `--ctl 是 ${ctl}，CONTROL_PX 是 ${CONTROL_PX}`)
  // The page's own padding narrows with the window; its ceiling has to fit
  // inside the slot, or the reserve would be short exactly where it matters.
  const padCeiling = Number(/--page-pad:\s*clamp\([^,]+,[^,]+,\s*(\d+)px\)/.exec(CSS)?.[1])
  assert.ok(Number.isFinite(padCeiling), 'styles.css 里 --page-pad 不再是 clamp(…, …px)')
  assert.ok(padCeiling <= SHEET_SIDE_PX, `--page-pad 的上限 ${padCeiling} 超过 SHEET_SIDE_PX`)
})

test('纸面下限、右栏下限与左栏宽度是设计定下的数', () => {
  assert.equal(MIN_SHEET_PX, 400)
  assert.equal(COLUMN_MIN, 200)
  assert.equal(tokenPx('rail-w'), RAIL_PX)
})
