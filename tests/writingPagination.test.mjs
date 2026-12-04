import assert from 'node:assert/strict'
import test from 'node:test'

import { breakHeights, computeBreaks } from '../src/renderer/src/writing/editor/pagination/breaks.ts'
import { geometrySignature } from '../src/renderer/src/writing/editor/pagination/geometry.ts'
import { sheetBoxes, sheetTail } from '../src/renderer/src/writing/editor/pagination/sheets.ts'
import { SHEET, sheetStyle } from '../src/renderer/src/writing/pageLayout.ts'

/**
 * Where a page ends, from measured line boxes.
 *
 * Everything here is arithmetic on numbers a browser produced: the rules that
 * the reader sees (a heading is never left alone at the foot of a page, a
 * figure moves whole, a page break forces a new page, a block taller than the
 * page overflows) can then be checked without a browser. The DOM half of
 * pagination (measuring line boxes, resolving a line to a document position) is
 * checked end to end in `e2e/writing-pagination.e2e.mjs`.
 */

const PAGE = 1000

/** A text block whose lines are `count` lines of `lineHeight`, starting at `top`. */
function textAt(top, count, lineHeight = 20, extra = {}) {
  const lines = []
  for (let index = 0; index < count; index += 1) {
    lines.push({ top: top + index * lineHeight, bottom: top + (index + 1) * lineHeight })
  }
  return { pos: 1, top, height: count * lineHeight, lines, splittable: true, ...extra }
}

/** An unsplittable block (a figure, a table, a display equation). */
function atomAt(pos, top, height, extra = {}) {
  return { pos, top, height, lines: [], ...extra }
}

test('一页装得下：没有断点', () => {
  const blocks = [textAt(0, 20), atomAt(500, 400, 300), textAt(700, 14)]
  assert.deepEqual(computeBreaks(blocks, PAGE), [])
})

test('段落跨页：断在装不下的那一行之前，而不是页底', () => {
  // 60 lines of 20px on a 1000px page: line 50 starts at 1000, line 49 ends at
  // 1000 — so the page holds lines 0..49 and the break goes before line 50.
  const blocks = [textAt(0, 60)]
  const breaks = computeBreaks(blocks, PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].block, 0)
  assert.equal(breaks[0].line, 50)
  assert.equal(breaks[0].top, 1000)
})

test('断点落在行首：页底不足一行时提前一行断开', () => {
  // The block starts 5px down, so the page's content ends 8px into line 50
  // (which spans 1005..1025). The break goes *above* that line, at its own top:
  // a page never ends halfway through a line.
  const breaks = computeBreaks([textAt(5, 60)], 1008)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].line, 50)
  assert.equal(breaks[0].top, 1005)
  // …and when the last line ends exactly at the page's bottom it stays.
  const exact = computeBreaks([textAt(5, 60)], 1020)
  assert.equal(exact[0].line, 51)
  assert.equal(exact[0].top, 1025)
})

test('孤儿标题：标题跟着下一段走，不留在一页的末尾', () => {
  // A heading at 940..980 fits, but the paragraph after it starts at 980 and
  // holds nothing on this page.
  const heading = textAt(960, 2, 20, { pos: 1, keepWithNext: true, splittable: false })
  const paragraph = textAt(1000, 6)
  const breaks = computeBreaks([textAt(0, 48), heading, paragraph], PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].block, 1, '断点从标题开始')
  assert.equal(breaks[0].line, -1)
  assert.equal(breaks[0].top, 960)
})

test('连续两个标题：一起推到下一页', () => {
  const first = textAt(910, 2, 20, { pos: 1, keepWithNext: true, splittable: false })
  const second = textAt(950, 2, 20, { pos: 2, keepWithNext: true, splittable: false })
  const paragraph = textAt(990, 6)
  const breaks = computeBreaks([textAt(0, 45), first, second, paragraph], PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].block, 1, '两个标题一起推到下一页')
  assert.equal(breaks[0].top, 910)
})

/** A table: `rows` rows of `rowHeight`, a head of `header` rows, starting at `top`. */
function tableAt(pos, top, rows, rowHeight = 40, header = 0) {
  const boxes = []
  for (let index = 0; index < rows; index += 1) {
    boxes.push({ top: top + index * rowHeight, bottom: top + (index + 1) * rowHeight, pos: pos + index })
  }
  return {
    pos,
    top,
    height: rows * rowHeight,
    lines: [],
    splittable: true,
    rows: boxes,
    headerRows: header
  }
}

test('表格比一页高：在行间断开，不在行内', () => {
  // 40 rows of 40px on a 1000px page: rows 0..24 fit (row 24 ends exactly at the
  // page bottom), so the break goes before row 25.
  const breaks = computeBreaks([tableAt(1, 0, 40)], PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].row, 25)
  assert.equal(breaks[0].line, -1)
  assert.equal(breaks[0].top, 1000)
})

test('表格断页：表头下的第一行不单独过页，表头也不落在一页末尾', () => {
  // The head (one row) plus at least one body row has to stay on the page it
  // ends: a page that ends right under the head strands the caption above it and
  // shows a head with nothing under it.
  const breaks = computeBreaks([tableAt(1, 0, 40, 40, 1)], PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].row, 25, '断开位置没有给页面下方留一行正文')

  // Only the head and one body row fit before the page ends: the whole table
  // moves to the next page instead of leaving the head alone.
  const tight = computeBreaks([textAt(0, 48), tableAt(50, 960, 6, 40, 1)], PAGE)
  assert.deepEqual(
    tight.map((item) => ({ block: item.block, row: item.row ?? null })),
    [{ block: 1, row: null }],
    '表头被单独留在上一页'
  )
  assert.equal(tight[0].top, 960, '表题没有跟表格一起走')
})

test('单行比一页还高：不断行，溢出并让页格往下走', () => {
  const tall = tableAt(1, 0, 3, 40)
  // The second row is 1500px: taller than the page and never cut.
  tall.rows[1] = { top: 40, bottom: 1540, pos: 2 }
  tall.height = 40 + 1500 + 40
  const breaks = computeBreaks([tall, textAt(1580, 10)], PAGE)
  // The page ends before the tall row (row 0 stays on page one), and nowhere
  // inside it: the row itself is never cut. The grid then moves past the pages
  // the row covered, and what follows it is not pushed again.
  assert.deepEqual(
    breaks.map((item) => item.row ?? null),
    [1],
    '单行被切开，或它后面的内容又被推了一页'
  )
  assert.equal(breaks[0].top, 40)
})

test('表格装得下：整块留在本页，没有行断点', () => {
  const breaks = computeBreaks([textAt(0, 20), tableAt(30, 400, 5, 40, 1)], PAGE)
  assert.deepEqual(breaks, [])
})

test('图与图题、表与表题：整块推页，不拆开', () => {
  // The figure is one block: the image and its caption are measured together,
  // so "the caption stays with the picture" is the same rule as "the figure
  // moves whole".
  const figure = atomAt(3, 850, 300)
  const caption = atomAt(3.5, 1150, 40)
  void caption
  const breaks = computeBreaks([textAt(0, 42), figure], PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].block, 1)
  assert.equal(breaks[0].line, -1)
  assert.equal(breaks[0].top, 850)
})

test('分页符：后面的块从新页开始，即使本页还有空', () => {
  const breakNode = atomAt(5, 300, 40, { breakAfter: true })
  const next = textAt(340, 10)
  const breaks = computeBreaks([textAt(0, 10), breakNode, next], PAGE)
  assert.equal(breaks.length, 1)
  assert.equal(breaks[0].block, 1)
  assert.equal(breaks[0].after, true)
  assert.equal(breaks[0].top, 340)
})

test('单块超页高：能拆就拆，拆不开就溢出，不丢内容', () => {
  const tall = textAt(0, 150)
  const breaks = computeBreaks([tall], PAGE)
  assert.deepEqual(
    breaks.map((item) => item.line),
    [50, 100],
    '每页断在行首'
  )
  // A figure taller than a page has no line to break at: the page grows.
  const huge = atomAt(7, 0, 2500)
  assert.deepEqual(computeBreaks([huge, textAt(2500, 2)], PAGE), [])
})

test('页面起点不是块顶：第一页从块自己的位置算起', () => {
  const blocks = [textAt(100, 60)]
  const breaks = computeBreaks(blocks, PAGE)
  assert.equal(breaks[0].top, 1100)
})

test('geometrySignature：纸宽与缩放都不进签名', () => {
  // The paper is the printed 210mm at every window width, and the page is laid
  // out in layout pixels, so neither a resize nor a zoom changes the measure —
  // and neither may re-break the pages.
  const page = {
    scale: 1,
    marginTop: 94.5,
    marginBottom: 94.5,
    contentHeight: 933.5,
    pageHeight: 1122.5,
    gapHeight: 221,
    seam: 32
  }
  assert.equal(geometrySignature(page), geometrySignature({ ...page }))
  assert.equal(
    geometrySignature({ ...page, scale: 0.67 }),
    geometrySignature(page),
    '缩放进里了签名，缩放一次就会重排一次'
  )
  // What the page holds is what the signature is about.
  assert.notEqual(geometrySignature({ ...page, contentHeight: 900 }), geometrySignature(page))
})

test('breakHeights：页顶落在整页加缝隙的格子上，断点越靠上 widget 越高', () => {
  const blocks = [textAt(0, 60)]
  for (const content of [1000, 997, 1003]) {
    const breaks = computeBreaks(blocks, content)
    const heights = breakHeights(breaks, 0, content, 36)
    // Each break carries the rest of its content area plus the seam, so the
    // page below starts exactly one page and one seam from the page above.
    const pageBelow = breaks[0].top + heights[0]
    assert.equal(pageBelow, content + 36)
  }
})

test('breakHeights：连续两次分页，页距恒定', () => {
  const breaks = computeBreaks([textAt(0, 150)], PAGE)
  const heights = breakHeights(breaks, 0, PAGE, 36)
  let shifted = 0
  breaks.forEach((item, index) => {
    const pageTop = item.top + shifted + heights[index]
    assert.equal(pageTop, (index + 1) * (PAGE + 36))
    shifted += heights[index]
  })
})

// ---------------------------------------------------------------------------
// The paper: where each page's sheet goes, from where the breaks are
// ---------------------------------------------------------------------------

/** A page of `PAGE` of text, a 94.5px printed margin and a 32px seam. */
const PAGE_SHEET = { pageHeight: PAGE + 2 * 94.5, marginTop: 94.5, marginBottom: 94.5, seam: 32 }

/** The grid: page `k`'s content starts `k` pages and `k` seams below the first. */
function gridTops(pages, { content = PAGE, gap = PAGE_SHEET.marginTop + PAGE_SHEET.seam + PAGE_SHEET.marginBottom } = {}) {
  return Array.from({ length: pages }, (_, index) => PAGE_SHEET.marginTop + index * (content + gap))
}

/** A widget's bottom edge is the content start of the page below it. */
function gridBottoms(pages, grid = {}) {
  return gridTops(pages, grid).slice(1)
}

test('每页一张纸：页与页之间正好一道缝，纸的高度就是一个整页', () => {
  const boxes = sheetBoxes({ ...PAGE_SHEET, breakBottoms: gridBottoms(3), flowBottom: 2442 + 94.5 + 300 })
  assert.equal(boxes.length, 3)
  assert.deepEqual(
    boxes.map((box) => [box.top, box.bottom]),
    [
      [0, 1189],
      [1221, 2410],
      [2442, 3631]
    ]
  )
  // No two sheets touch and none overlaps: what separates them is the seam.
  for (let index = 1; index < boxes.length; index += 1) {
    assert.equal(boxes[index].top - boxes[index - 1].bottom, PAGE_SHEET.seam)
  }
  for (const box of boxes) assert.equal(box.bottom - box.top, PAGE_SHEET.pageHeight)
})

test('最后一页是整张纸：文字早结束，纸也到页底', () => {
  // Three pages of grid, but the text stops a third of the way down the last one.
  const flowBottom = 2442 + 94.5 + 200
  const boxes = sheetBoxes({ ...PAGE_SHEET, breakBottoms: gridBottoms(3), flowBottom })
  const last = boxes[boxes.length - 1]
  assert.equal(last.bottom, last.top + PAGE_SHEET.pageHeight)
  // And the column grows by exactly what the last sheet still needs.
  assert.equal(sheetTail(boxes, flowBottom), last.bottom - flowBottom)
})

test('一块比一整页还高的图：最后一张纸跟着长，不把内容切在纸外', () => {
  const flowBottom = 2442 + 94.5 + PAGE_SHEET.pageHeight * 1.5
  const boxes = sheetBoxes({ ...PAGE_SHEET, breakBottoms: gridBottoms(3), flowBottom })
  const last = boxes[boxes.length - 1]
  assert.equal(last.bottom, flowBottom + PAGE_SHEET.marginBottom)
  assert.ok(last.bottom - last.top > PAGE_SHEET.pageHeight)
  assert.equal(sheetTail(boxes, flowBottom), PAGE_SHEET.marginBottom)
})

test('一页文稿：一张纸从栏顶到页底，栏不长', () => {
  const boxes = sheetBoxes({ ...PAGE_SHEET, breakBottoms: [], flowBottom: 94.5 + 300 })
  assert.deepEqual(boxes, [{ top: 0, bottom: PAGE_SHEET.pageHeight }])
  assert.equal(sheetTail(boxes, 94.5 + 300), PAGE_SHEET.pageHeight - 394.5)
})

test('纸的高度是页面给 CSS 的那个数：窄窗只改变行宽，不改变页高', () => {
  // `pagination/geometry.ts` reads the page's own height back off the sheet
  // (`min-height: var(--sheet-h)`), so the token and A4 have to be one number.
  assert.equal(sheetStyle()['--sheet-h'], `${SHEET.heightMm}mm`)
})

test('第一行比版心顶低几像素，第一张纸仍和第二张一样高', () => {
  // The widest widget grid is anchored on the first *line*; the paper grid is
  // anchored on the page's own top edge. One constant lower for every break must
  // not make the first sheet taller than the others.
  const flat = sheetBoxes({ ...PAGE_SHEET, breakBottoms: gridBottoms(3), flowBottom: 2000 })
  const ascent = sheetBoxes({
    ...PAGE_SHEET,
    breakBottoms: gridBottoms(3).map((bottom) => bottom + 3.8),
    flowBottom: 2000
  })
  assert.deepEqual(ascent, flat)
  assert.equal(ascent[0].bottom - ascent[0].top, PAGE_SHEET.pageHeight)
})
