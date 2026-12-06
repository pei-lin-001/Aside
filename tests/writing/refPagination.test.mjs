import assert from 'node:assert/strict'
import test from 'node:test'

import { computeBreaks } from '../../src/renderer/src/writing/editor/pagination/breaks.ts'

/**
 * The boundaries a mature Word-like layout engine has been bitten by, run
 * against our break arithmetic.
 *
 * Each case names the reference test it was translated from
 * (`~/Dev/aside-refs/chitwitgit_docx-editor/packages/core/src/...`, Apache-2.0).
 * The reference works on fragments and a paginator cursor; ours works on
 * measured block boxes, so a case is restated in our terms: a page is
 * `contentHeight` tall, a block is `top`/`height`/`lines`, and the answer is the
 * list of page ends. Where a reference case cannot be expressed in our model
 * (footnotes, columns, sections) the test says so and carries `{ todo }`.
 *
 * `docs/references.md` §14 lists the same files.
 */

const PAGE = 1000
const LINE = 20

/** A text block of `count` lines of `LINE`, starting at `top`. */
function textAt(top, count, extra = {}) {
  const lines = []
  for (let index = 0; index < count; index += 1) {
    lines.push({ top: top + index * LINE, bottom: top + (index + 1) * LINE })
  }
  return { pos: 1, top, height: count * LINE, lines, splittable: true, ...extra }
}

/** A heading: one block, its lines never split, and it keeps its follower. */
function headingAt(pos, top, count = 2) {
  return textAt(top, count, { pos, splittable: false, keepWithNext: true })
}

/** A block with no lines: a figure, an equation, a page-break rule. */
function atomAt(pos, top, height, extra = {}) {
  return { pos, top, height, lines: [], ...extra }
}

/** A page break node: what follows starts a new page. */
function breakAt(pos, top) {
  return atomAt(pos, top, LINE, { breakAfter: true })
}

/** A table: `rows` rows of `rowHeight`, `header` leading rows repeated, at `top`. */
function tableAt(pos, top, rows, rowHeight = 40, header = 0) {
  const boxes = []
  for (let index = 0; index < rows; index += 1) {
    boxes.push({ top: top + index * rowHeight, bottom: top + (index + 1) * rowHeight, pos: pos + index })
  }
  return {
    pos,
    top,
    boxTop: top,
    height: rows * rowHeight,
    lines: [],
    splittable: rows > 1,
    rows: boxes,
    headerRows: header
  }
}

const at = (breaks) => breaks.map((item) => ({ block: item.block, line: item.line, row: item.row ?? null }))

// ---------------------------------------------------------------------------
// Oversized fragments — paginator.test.ts `Paginator oversized fragment handling`
// ---------------------------------------------------------------------------

test('paginator: 比整页还高的块在空页上就地放置，不无限开新页（places oversized fragment on current empty page）', () => {
  const breaks = computeBreaks([atomAt(1, 0, 2500)], PAGE)
  assert.deepEqual(breaks, [], '超大块被推到第 2 页，或开了空页')
})

test('paginator: 页上已有内容时，超页高的块整块到下一页（moves oversized fragment to next page when current page already has content）', () => {
  const breaks = computeBreaks([textAt(0, 10), atomAt(2, 200, 2500), atomAt(6, 2700, 100)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 1, line: -1, row: null }], '超大块没有单独占一页，或断点不止一个')
  assert.equal(breaks[0].top, 200)
})

// ---------------------------------------------------------------------------
// Forced breaks — force-page-break-empty.test.ts `paginator forcePageBreak idempotency`
// ---------------------------------------------------------------------------

test('paginator: 空页上连按两次分页，不多出空页（two consecutive forcePageBreak on an empty page produce one page）', () => {
  // The reference collapses a forced break on an empty page, so two breaks in a
  // row are one page. Our `page_break` is a drawn block of its own height, and
  // Word writes two `<w:br w:type="page"/>` for this document — so the blank
  // page between them is what Word shows and what we export. Collapsing it on
  // screen would make the sheet count disagree with the file.
  // { todo: '两连分页符是否折叠成一张空白页：参考实现折叠（零高的分页块），我们的分页块有高度且导出 Word 就是两张，折叠会让屏幕与导出不一致 —— 取舍归负责人' }
  const breaks = computeBreaks([textAt(0, 10), breakAt(2, 200), breakAt(3, 220), textAt(240, 2)], PAGE)
  assert.deepEqual(at(breaks), [
    { block: 1, line: -1, row: null },
    { block: 2, line: -1, row: null }
  ])
  // Whatever the answer, two rules must never stack two widgets on one position.
  assert.equal(new Set(breaks.map((item) => item.top)).size, breaks.length)
})

test('paginator: 内容之后再连按两次分页，页数正确（forcePageBreak after some content + forcePageBreak again）', () => {
  const breaks = computeBreaks([textAt(0, 10), breakAt(2, 200), breakAt(3, 220), textAt(240, 2)], PAGE)
  assert.equal(breaks.length, 2, '有内容之后的两次分页少了一次')
})

test('section-breaks: 分页符之后的内容从新页开始（nextPage section break forces new page）', () => {
  const breaks = computeBreaks([textAt(0, 3), breakAt(2, 60), textAt(80, 2)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 1, line: -1, row: null }])
  assert.equal(breaks[0].after, true)
  assert.equal(breaks[0].top, 80, '断点落在分页符之后那个块的位置上')
})

test('section-breaks: 没有分页符就不分页（continuous section break does not force new page）', () => {
  assert.deepEqual(computeBreaks([textAt(0, 3), atomAt(2, 60, 40), textAt(100, 2)], PAGE), [])
})

test('section-breaks: 文档末尾的分页符不再多出一页（a break at the end has nothing to break to）', () => {
  // Word shows a blank page here only because the paragraph mark after the
  // break lands on it; our document ends at the break, so there is no content
  // for a second page to hold. A break widget with no page under it would be a
  // sheet the reader can never fill.
  assert.deepEqual(computeBreaks([textAt(0, 10), breakAt(2, 200)], PAGE), [])
})

test('section-breaks: 文档开头的分页符留一张空页（a break before the first block）', () => {
  // The caret has to have somewhere to start the new page: dropping this break
  // would silently delete the user's first press.
  const breaks = computeBreaks([breakAt(1, 0), textAt(2, 20)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 0, line: -1, row: null }])
  assert.equal(breaks[0].after, true)
})

// ---------------------------------------------------------------------------
// keepNext chains — keep-together.ts (`computeKeepNextChains`,
// `calculateChainHeight`) and layout-engine/index.ts's chain guard
// ---------------------------------------------------------------------------

test('keep-together: 整条链连锚段落的首行一起换页（the chain stays with the anchor’s first line）', () => {
  // Two headings at the foot of the page whose paragraph can only put its
  // first line below them: the whole run moves.
  const breaks = computeBreaks([textAt(0, 47), headingAt(2, 960), textAt(1000, 10)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 1, line: -1, row: null }])
  assert.equal(breaks[0].top, 960)
})

test('keep-together: 链比一整页还高时放弃保持，不把每个标题都单独推一页（chainHeight <= pageContentHeight guard）', () => {
  // Five 300px headings (1500px, taller than a page) then its paragraph. If the
  // chain is kept no matter what, page 1 holds only the first heading, page 2
  // only the second, and so on: every heading alone at the foot of its own
  // page, 700px of each page empty. The reference gives up keeping when the
  // chain cannot hold on a blank page; so must we.
  const blocks = [
    headingAt(1, 0, 15),
    headingAt(2, 300, 15),
    headingAt(3, 600, 15),
    headingAt(4, 900, 15),
    headingAt(5, 1200, 15),
    textAt(1500, 20)
  ]
  const breaks = computeBreaks(blocks, PAGE)
  assert.deepEqual(at(breaks), [{ block: 3, line: -1, row: null }], '标题被一个个单独推到页底')
  assert.equal(breaks[0].top, 900, '第一页没有装到 3 个标题')
})

test('keep-together: 链从页顶开始时不动，只把放不下的部分推到下一页（chain taller than a page, starting at the page top）', () => {
  const blocks = [headingAt(1, 0, 40), headingAt(2, 800, 40), textAt(1600, 20)]
  const breaks = computeBreaks(blocks, PAGE)
  assert.deepEqual(at(breaks), [
    { block: 1, line: -1, row: null },
    { block: 2, line: 10, row: null }
  ])
  assert.equal(breaks[0].top, 800, '页顶的标题被推回去了')
})

test('keep-together: 分页符终止链，标题不被拖到下一页（Breaks terminate the chain）', () => {
  // The break already separates the heading from what follows, so the heading
  // must stay where it is instead of being pulled over with the next block.
  const blocks = [textAt(0, 46), headingAt(2, 920), breakAt(3, 960), textAt(980, 2)]
  const breaks = computeBreaks(blocks, PAGE)
  assert.deepEqual(at(breaks), [{ block: 2, line: -1, row: null }], '标题被分页符拖着换了页')
  assert.equal(breaks[0].top, 980)
})

test('keep-together: 最后一块带 keepNext 时不产生断点（no follower, nothing to keep）', () => {
  assert.deepEqual(computeBreaks([textAt(0, 46), headingAt(2, 920)], PAGE), [])
})

test('keep-together: 标题自己不被拆成半行（a heading never splits, it moves whole）', () => {
  // The heading starts with 60px left on the page: its first line would fit, but
  // half a heading at the foot of a page reads as a mistake.
  const breaks = computeBreaks([textAt(0, 47), headingAt(2, 940, 4), textAt(1020, 10)], PAGE)
  assert.deepEqual(at(breaks)[0], { block: 1, line: -1, row: null })
  assert.equal(breaks[0].top, 940)
})

// ---------------------------------------------------------------------------
// Table rows — tableRowBreak.ts, integration/table-row-break.test.ts
// ---------------------------------------------------------------------------

test('tableRowBreak: 放不下的整行移到下一页，不切开行（keeps a w:cantSplit row whole）', () => {
  // Row 2 starts at 980 and is 400px: it does not fit the 20px left, so the page
  // ends before row 1 instead of inside row 2.
  const table = tableAt(10, 900, 3, 40)
  table.rows[2] = { top: 980, bottom: 1380, pos: 12 }
  table.height = 40 + 40 + 400
  const breaks = computeBreaks([textAt(0, 45), table], PAGE)
  assert.deepEqual(at(breaks), [{ block: 1, line: -1, row: 2 }])
  assert.equal(breaks[0].top, 980)
})

test('tableRowBreak: 表头下至少留一行正文，不留光表和表题（a head with no row under it）', () => {
  // Two header rows; the page ends before row 1 of the body, never right under
  // the head, because the caption above the table would be stranded there.
  const breaks = computeBreaks([tableAt(10, 0, 40, 40, 2)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 0, line: -1, row: 25 }])
  assert.equal(breaks[0].top, 1000)
})

test('tableRowBreak: 表头加一行正文都放不下时整张表换页（the head is never left alone）', () => {
  const breaks = computeBreaks([textAt(0, 48), tableAt(50, 960, 6, 40, 1)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 1, line: -1, row: null }])
  assert.equal(breaks[0].top, 960, '表题没有跟表格一起走')
})

test('tableRowBreak: 单行比一页还高时整行溢出，页格往下走（a row taller than a page is not cut）', () => {
  const table = tableAt(10, 0, 3, 40)
  table.rows[1] = { top: 40, bottom: 1540, pos: 11 }
  table.height = 40 + 1500 + 40
  const breaks = computeBreaks([table, textAt(1580, 10)], PAGE)
  assert.deepEqual(at(breaks), [{ block: 0, line: -1, row: 1 }], '单行被切开，或它后面的内容又被推了一页')
})

test('tableRowBreak: 装得下的表不拆（does not split a table that fits）', () => {
  assert.deepEqual(computeBreaks([textAt(0, 20), tableAt(30, 400, 5, 40, 1)], PAGE), [])
})

test('tableRowBreak: 只有一行、又比一页高的表不死循环（single row table overflows instead of looping）', () => {
  const breaks = computeBreaks([tableAt(10, 0, 1, 2500)], PAGE)
  assert.deepEqual(breaks, [], '单行表被断成多页，或循环开新页')
})

// ---------------------------------------------------------------------------
// What our model does not have yet
// ---------------------------------------------------------------------------

test('footnoteLayout: 脚注区占掉本页高度后，正文被挤到下一页（adds the separator height to each page reservation）', () => {
  // The reference reserves, per page, the height of that page's footnotes plus
  // the separator, so a page whose notes grew holds fewer lines. Our
  // `computeBreaks` takes one `contentHeight` for the whole document: there is
  // no per-page content area to shrink, because the manuscript has no footnotes
  // yet.
  // { todo: '每页脚注区预留高度：computeBreaks 只有文档级的 contentHeight，没有按页减扣的入口；需要脚注功能本身（schema/测量/导出）先在模型里存在' }
  const blocks = [textAt(0, 60), textAt(1200, 20)]
  assert.deepEqual(
    computeBreaks(blocks, PAGE).map((item) => item.line),
    [50]
  )
})

test('keep-together: 段落断页不留一行孤行、页底不留一行寡行（Word default orphan/widow control）', () => {
  // Word keeps at least two lines at the foot of a page and two at the top of
  // the next. We break at whatever line overshoots: here the last paragraph puts
  // three lines at the page foot and one line alone on the next page.
  // { todo: '孤行/寡行控制（Word 默认 ≥2 行）：breaks.ts 现在只认 keepNext/不可拆，改它会整体挪动所有文稿的断点，属于产品取舍（默认开还是可关、是否随设置）' }
  const breaks = computeBreaks([textAt(0, 47), textAt(940, 4)], PAGE)
  assert.deepEqual(breaks.map((item) => item.line), [3], '一行孤行被留在了下一页')
})

// ---------------------------------------------------------------------------
// The invariants every break set must hold, whatever the rule above
// ---------------------------------------------------------------------------

test('paginator: 断点位置严格递增且不重复（two rules must never stack two widgets on one position）', () => {
  const blocks = [textAt(0, 150), breakAt(500, 3000), tableAt(600, 3020, 60, 40, 1), textAt(5420, 60)]
  const breaks = computeBreaks(blocks, PAGE)
  assert.ok(breaks.length > 3)
  for (let index = 1; index < breaks.length; index += 1) {
    assert.ok(breaks[index].top > breaks[index - 1].top, `第 ${index} 个断点没有落在上一个断点之后`)
  }
})

test('页面刚好装满：不多断一页（a block that ends exactly at the page bottom stays）', () => {
  assert.deepEqual(computeBreaks([textAt(0, 50), textAt(1000, 3)], PAGE).map((item) => item.block), [1])
  // And a fraction of a pixel past the bottom still counts as fitting.
  assert.deepEqual(computeBreaks([textAt(0, 50), textAt(1000.4, 3)], PAGE).map((item) => item.block), [1])
})
