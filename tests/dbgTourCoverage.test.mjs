import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PLACE_TABLE, LANDMARKS } from '../src/shared/debug.ts'
import {
  DRAG_HANDLES,
  LANDMARK_OVERLAYS,
  OVERLAY_ENTRY,
  PLACE_STATES,
  SELECTION_OVERLAYS,
  STATE_FAMILIES,
  cellId,
  dragEmptyRangeReason,
  dragUnreachableReason,
  enumerateCells,
  judgeSelection,
  overlayUnreachableReason,
  pageFact,
  percent,
  rowSeedFact,
  rowUnreachableReason,
  selectionMark,
  statesOf,
  summarizeCoverage
} from '../scripts/debug/matrix.mjs'

/**
 * The tour's grid and its coverage arithmetic (`docs/plan/debug-harness.md`:
 * 地方 × 宽度 × 主题 × 状态, and 「到不了的格子必须列出原因，不许悄悄跳过」).
 *
 * Two halves, both pure: `enumerateCells` lists every cell that should exist
 * before anything runs, and `summarizeCoverage` adds a run's results up against
 * that list. The reverse proof is the point of the second half — a result that is
 * missing, or an `unreachable` with an empty reason, must be named and must fail.
 */

/** One place of each kind, the way `tourPlaces` shapes them. */
const PLACES = [
  { shorthand: 'conversation:tour-long', label: 'conversation-tour-long', kind: 'conversation' },
  { shorthand: 'library', label: 'library', kind: 'library' },
  { shorthand: 'paper:a1b2c3', label: 'paper-a1b2c3', kind: 'paper' },
  { shorthand: 'manuscripts', label: 'manuscripts', kind: 'manuscripts' },
  { shorthand: 'manuscript:HSISR-方法', label: 'manuscript-HSISR-方法', kind: 'manuscript' },
  { shorthand: 'file:HSISR-阅读路线.md', label: 'file-HSISR-HSISR-阅读路线.md', kind: 'projectFile' },
  { shorthand: 'notes:session', label: 'notes-session', kind: 'notes' },
  { shorthand: 'settings:数据', label: 'settings-数据', kind: 'settings' }
]

const GRID = { widths: [900, 1600], themes: ['light', 'dark'], height: 800 }

/** The repository root, for the one test that reads a type out of the source. */
const ROOT = fileURLToPath(new URL('..', import.meta.url))

// --- the declaration is the whole list ------------------------------------

test('PLACE_STATES：docs/model.md §四 的每种地方都声明了状态，多一种少一种都红', () => {
  // The two lists cannot drift: a place kind added to the model without a state
  // declaration would silently fall out of the grid, which is exactly the
  // 「悄悄跳过」 the plan forbids.
  assert.deepEqual(Object.keys(PLACE_STATES).sort(), Object.keys(PLACE_TABLE).sort())
})

test('statesOf：静止、每类行悬停、每个浮层打开、选中文字、拖动中', () => {
  const conversation = statesOf('conversation').map((state) => state.key)
  assert.deepEqual(conversation, [
    'rest',
    'hover-rail-entry',
    'hover-rail-row',
    'hover-rail-project',
    'hover-msg-row',
    'select-text-col',
    'overlay-branchColumn',
    'drag-right-pane-grip'
  ])
  // 设置 is a full-window sheet: no rail, no rows, no right pane.
  assert.deepEqual(
    statesOf('settings').map((state) => state.key),
    ['rest']
  )
  // Every overlay of the manuscript is its own cell, and 引用 is one of them.
  const manuscript = statesOf('manuscript').map((state) => state.key)
  for (const overlay of [
    'exportMenu',
    'historyPanel',
    'outline',
    'referencePicker',
    'toolbarMore',
    'styleMenu',
    'quotePick'
  ])
    assert.ok(manuscript.includes(`overlay-${overlay}`), `缺 overlay-${overlay}`)
  assert.throws(() => statesOf('popover'), /不认识的地方类型 popover/)
})

/**
 * The `OverlayId` members, read out of the union in `src/shared/debug.ts`.
 *
 * The type is the list of overlays the app can be in; the grid is what the tour
 * walks. They are written in two files and nothing but this test keeps them the
 * same size — which is exactly how 大纲 landed with a landmark, a `goto` and no
 * cell, invisible to the tour and to the audit while every test stayed green.
 */
function declaredOverlays() {
  const source = readFileSync(join(ROOT, 'src/shared/debug.ts'), 'utf8')
  const union = /export type OverlayId =([\s\S]*?)\n\n/.exec(source)
  assert.ok(union, 'src/shared/debug.ts 里找不到 export type OverlayId 的定义')
  const members = [...union[1].matchAll(/'([A-Za-z]+)'/g)].map((match) => match[1])
  assert.ok(members.length >= 5, `从 OverlayId 只读出了 ${members.length} 个成员，正则可能失效了`)
  return members
}

/**
 * The overlays that are deliberately not a cell of any place, each with why.
 *
 * An empty table is the healthy state: every overlay the app has is reachable
 * from some place and the tour walks it. An entry is a promise that the gap was
 * decided, not forgotten — and the reason is what the next person reads.
 */
const NOT_IN_GRID = {
  // (none today)
}

test('完备性：OverlayId 的每个成员要么是某个地方的导览格，要么写明了为什么不是', () => {
  const declared = declaredOverlays()
  const inGrid = new Set()
  for (const kind of Object.keys(PLACE_STATES))
    for (const overlay of PLACE_STATES[kind].overlays) inGrid.add(overlay)
  const missing = declared.filter((overlay) => !inGrid.has(overlay) && !(overlay in NOT_IN_GRID))
  assert.deepEqual(
    missing,
    [],
    `这些浮层没有任何导览格，也没写理由（matrix.mjs → PLACE_STATES 或 NOT_IN_GRID）：${missing.join('、')}`
  )
  // The table rots the other way too: a name that is no longer an overlay, or one
  // that is now covered, is dead weight that hides the next real gap.
  for (const overlay of Object.keys(NOT_IN_GRID)) {
    assert.ok(declared.includes(overlay), `NOT_IN_GRID 里的 ${overlay} 不再是 OverlayId 的成员`)
    assert.ok(!inGrid.has(overlay), `NOT_IN_GRID 里的 ${overlay} 已经有导览格了，理由该删掉`)
    assert.ok(NOT_IN_GRID[overlay].trim() !== '', `NOT_IN_GRID 里的 ${overlay} 没有写理由`)
  }
  // Every overlay a place declares can also be named in a reason a person reads,
  // and every door the report can blame is aimed at a landmark-free control.
  for (const overlay of declared)
    assert.ok(typeof OVERLAY_ENTRY[overlay] === 'string' && OVERLAY_ENTRY[overlay] !== '', `OVERLAY_ENTRY 里没有 ${overlay} 的入口说明`)
  // And the overlays the snapshot names by landmark must be ones the grid walks.
  for (const overlay of Object.keys(LANDMARK_OVERLAYS))
    assert.ok(declared.includes(overlay), `LANDMARK_OVERLAYS 里的 ${overlay} 不是 OverlayId 的成员`)
})

test('enumerateCells：格子是 地方 × 宽度 × 主题 × 状态，主题在外、状态在内', () => {
  const cells = enumerateCells(PLACES, GRID)
  const states = PLACES.reduce((sum, place) => sum + statesOf(place.kind).length, 0)
  assert.equal(cells.length, states * GRID.widths.length * GRID.themes.length)

  // Order: theme outer, then width, then place, then state — a shard changes the
  // theme and the width as rarely as the order allows.
  assert.deepEqual(
    cells.slice(0, 3).map((cell) => [cell.theme, cell.width, cell.shorthand, cell.state.key]),
    [
      ['light', 900, 'conversation:tour-long', 'rest'],
      ['light', 900, 'conversation:tour-long', 'hover-rail-entry'],
      ['light', 900, 'conversation:tour-long', 'hover-rail-row']
    ]
  )
  const lastCell = cells.at(-1)
  assert.equal(lastCell.theme, 'dark')
  assert.equal(lastCell.width, 1600)

  // A cell carries its place, its geometry and its state; ids are unique.
  const ids = cells.map(cellId)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids[0], 'conversation:tour-long@900x800/light/rest')
  assert.ok(ids.includes('library@1600x800/dark/hover-library-row'))
  assert.ok(ids.includes('manuscript:HSISR-方法@900x800/light/overlay-exportMenu'))
})

test('enumerateCells：种子为空也照样枚举——到不了的格子留在网格里', () => {
  // The grid is declarations, not seed counts: a profile with no papers still
  // has the 「论文库有没有可悬停的行」 cells, and each one is unreachable with a
  // reason rather than absent.
  const empty = [{ shorthand: 'library', label: 'library', kind: 'library' }]
  const cells = enumerateCells(empty, GRID)
  assert.ok(cells.some((cell) => cell.state.key === 'hover-library-row'))
  assert.ok(cells.some((cell) => cell.state.key === 'overlay-rowMenu'))
  assert.equal(cells.length, statesOf('library').length * 2 * 2)
})

test('enumerateCells：地方自己的原因跟着它的每一格走，不会被枚举丢掉', () => {
  const reason = '「综述」项目没有自己的对话（种子里这个项目的普通对话是 0 段）：项目文件只能从它所属项目的对话打开'
  const cells = enumerateCells(
    [{ shorthand: 'file:reading-list.md', label: 'file-综述', kind: 'projectFile', unreachableReason: reason }],
    GRID
  )
  assert.ok(cells.length > 0)
  assert.ok(cells.every((cell) => cell.unreachableReason === reason))
})

// --- the reasons a cell cannot be reached ---------------------------------

test('原因说的是具体事实：行没有、浮层打不开、把手不在页面上', () => {
  const rowReason = rowUnreachableReason('论文库', 'library-row', { papers: 0 })
  assert.match(rowReason, /「论文库」页没有可悬停的 library-row/)
  assert.match(rowReason, /快照里 0 个/)
  assert.match(rowReason, /种子有 0 篇论文/)

  assert.equal(rowSeedFact('msg-row', { messages: 7 }), '这段对话种子里有 7 条消息')
  assert.equal(rowSeedFact('rail-project', { projects: 2 }), '种子有 2 个项目')

  const overlayReason = overlayUnreachableReason(
    '文稿列表',
    'rowMenu',
    'goto: 页面上没有可以打开 rowMenu 的控件（.manuscript-row .library-act[aria-label="更多"]）'
  )
  assert.match(overlayReason, /「文稿列表」页打不开浮层 rowMenu/)
  assert.match(overlayReason, /更多/)
  assert.match(OVERLAY_ENTRY.rowMenu, /更多/)

  // The page's own line is quoted, not paraphrased: a paper that will not draw
  // says why, and the cell's reason repeats it.
  assert.match(
    rowUnreachableReason('论文', 'pdf-page', { pageError: 'PDF 读不出来：文件可能已损坏' }),
    /页面上写着「PDF 读不出来：文件可能已损坏」/
  )
  assert.equal(pageFact({}), '')

  const absent = dragUnreachableReason('note-panel-head', false)
  assert.match(absent, /页面上没有 \.note-head/)
  assert.equal(dragUnreachableReason('没有这个把手', false), '不认识的拖动把手 没有这个把手')
})

test('可调范围为空：把手的 aria-valuemin = aria-valuemax，原因写实测值，不说拖动坏了', () => {
  // 900px with the rail open is the case that produced 16 failed cells: the
  // middle column and the right column add up to the window, so `clampWidth`
  // pins both ends to 330 and the handle cannot move either way.
  const empty = dragEmptyRangeReason('right-pane-grip', { min: 330, max: 330, windowWidth: 900 })
  assert.match(empty, /\.margin-grip/)
  assert.match(empty, /可调范围为空/)
  assert.match(empty, /aria-valuemin = aria-valuemax = 330/)
  assert.match(empty, /窗口 900 宽没有加宽的余地/)
  // The numbers are the element's own: a different width reads differently.
  assert.match(
    dragEmptyRangeReason('right-pane-grip', { min: 224, max: 224, windowWidth: 900 }),
    /aria-valuemin = aria-valuemax = 224/
  )
  // A round and a half-pixel layout both come out as pixels a person can check.
  assert.match(
    dragEmptyRangeReason('right-pane-grip', { min: 329.6, max: 329.6, windowWidth: 899 }),
    /aria-valuemin = aria-valuemax = 330/
  )
  // Without a width the reason still names the two ends; it never invents one.
  assert.match(dragEmptyRangeReason('right-pane-grip', { min: 330, max: 330 }), /可调范围为空/)
  assert.doesNotMatch(dragEmptyRangeReason('right-pane-grip', { min: 330, max: 330 }), /undefined|NaN/)
})

test('每个拖动把手都有地标：planAct 只能按地标取点', () => {
  // The handle itself is drawn by CSS; the drag addresses a landmark. A handle
  // without one is a cell that can never be sent, which is the gap this pins.
  for (const [id, handle] of Object.entries(DRAG_HANDLES)) {
    assert.ok(handle.landmark in LANDMARKS, `${id} 的 landmark ${handle.landmark} 不在 LANDMARKS 里`)
    assert.ok(handle.witness in LANDMARKS, `${id} 的 witness ${handle.witness} 不在 LANDMARKS 里`)
    assert.notEqual(handle.dx + handle.dy, 0, `${id} 的位移不能是 0：拖动必须真的移动什么`)
  }
  // Every place's 拖动中 state names a handle the table knows.
  for (const [kind, declaration] of Object.entries(PLACE_STATES)) {
    if (!declaration.drag) continue
    assert.ok(declaration.drag in DRAG_HANDLES, `${kind} 的拖动把手 ${declaration.drag} 不在 DRAG_HANDLES 里`)
    assert.ok(
      statesOf(kind).some((state) => state.kind === 'drag'),
      `${kind} 声明了拖动把手，却没有拖动格`
    )
  }
  // 论文库 and 文稿列表 have no handle at rest: the right column is closed and the
  // notebook is folded, so a 拖动中 cell there would be one no reader can make.
  assert.equal(statesOf('library').some((state) => state.kind === 'drag'), false)
  assert.equal(statesOf('manuscripts').some((state) => state.kind === 'drag'), false)
})

test('SELECTION_OVERLAYS：引用浮钮只能由选中文字打开', () => {
  assert.ok(SELECTION_OVERLAYS.has('quotePick'))
  assert.equal(SELECTION_OVERLAYS.has('exportMenu'), false)
})

// --- coverage -------------------------------------------------------------

/** A run in which every cell was photographed. */
const allShot = (cells) =>
  cells.map((cell) => ({
    place: cell.shorthand,
    state: cell.state.key,
    width: cell.width,
    height: cell.height,
    theme: cell.theme,
    status: 'shot',
    ms: 200
  }))

test('summarizeCoverage：全部拍到 → 覆盖率 100%，没有漏的格子', () => {
  const cells = enumerateCells(PLACES, GRID)
  const summary = summarizeCoverage(cells, allShot(cells))
  assert.equal(summary.total, cells.length)
  assert.equal(summary.shot, cells.length)
  assert.equal(summary.unreachable, 0)
  assert.equal(summary.error, 0)
  assert.deepEqual(summary.missing, [])
  assert.equal(summary.coverage, 1)
  assert.equal(summary.accounted, 1)
  assert.equal(percent(summary.coverage), '100.0%')
  // One row per family, each with its own total.
  assert.deepEqual(
    summary.byState.map((row) => row.family),
    STATE_FAMILIES
  )
  assert.equal(
    summary.byState.reduce((sum, row) => sum + row.total, 0),
    cells.length
  )
})

test('summarizeCoverage：到不了但给了原因，计入「有原因」，不算漏', () => {
  const cells = enumerateCells([{ shorthand: 'library', label: 'library', kind: 'library' }], GRID)
  const results = allShot(cells).map((result) =>
    result.state === 'hover-library-row'
      ? { ...result, status: 'unreachable', reason: '「论文库」页没有可悬停的 library-row：快照里 0 个，种子有 0 篇论文' }
      : result
  )
  const summary = summarizeCoverage(cells, results)
  assert.equal(summary.unreachable, 4) // one hover family × two widths × two themes
  assert.equal(summary.missing.length, 0)
  assert.equal(summary.shot, cells.length - 4)
  assert.equal(summary.coverage, summary.shot / cells.length)
  assert.equal(summary.accounted, 1)
})

test('反向自证：结果里漏掉一格，必须点名这一格', () => {
  const cells = enumerateCells([{ shorthand: 'library', label: 'library', kind: 'library' }], GRID)
  const results = allShot(cells)
  const dropped = results.splice(3, 1)[0]
  const summary = summarizeCoverage(cells, results)
  assert.equal(summary.missing.length, 1)
  assert.ok(summary.missing[0].id, '漏掉的格子要能报出 id')
  assert.equal(summary.total, cells.length)
  assert.equal(summary.shot, cells.length - 1)
  assert.notEqual(summary.accounted, 1)
  // The dropped cell's own identity, not 「某一格」.
  const expectedId = `${dropped.place}@${dropped.width}x${dropped.height}/${dropped.theme}/${dropped.state}`
  assert.equal(summary.missing[0].id, expectedId)
})

test('反向自证：原因为空的 unreachable，必须判失败并点名', () => {
  const cells = enumerateCells([{ shorthand: 'library', label: 'library', kind: 'library' }], GRID)
  const results = allShot(cells)
  const target = results.find((result) => result.state === 'hover-library-row')
  target.status = 'unreachable'
  target.reason = '   '
  const summary = summarizeCoverage(cells, results)
  assert.equal(summary.missing.length, 1)
  assert.match(summary.missing[0].id, /hover-library-row/)
  assert.match(summary.missing[0].why, /没有原因/)
})

test('反向自证：error 没有错误文字、状态不认识，也算漏', () => {
  const cells = enumerateCells([{ shorthand: 'settings:数据', label: 'settings-数据', kind: 'settings' }], GRID)
  const results = allShot(cells)
  results[0].status = 'error'
  results[0].reason = ''
  results[1].status = 'skipped-through'
  const summary = summarizeCoverage(cells, results)
  assert.equal(summary.missing.length, 2)
  assert.match(summary.missing[0].why, /没有错误文字/)
  assert.match(summary.missing[1].why, /不认识的状态 skipped-through/)
  assert.equal(summary.error, 1)
})

test('没有原因和有原因的区别就是导览的退出码：缺一格 accounted 就不再是 1', () => {
  const cells = enumerateCells(PLACES, GRID)
  const results = allShot(cells)
  results.pop()
  const summary = summarizeCoverage(cells, results)
  assert.ok(summary.missing.length > 0)
  assert.ok(summary.accounted < 1)
})

// --- what a press left, and when it is a fact -----------------------------

/**
 * One reading of the page after a press, the shape `tour.mjs` reads
 * (`SELECTION_PROBE_JS`): the chip's box, and the selection at that moment.
 */
const reading = ({ chip = null, text = '', left = 100, top = 200 } = {}) => ({
  chip,
  raw: text.length,
  trimmed: text.trim().length,
  text: text.trim().slice(0, 40),
  left,
  top
})

test('judgeSelection：一次读不算事实，浮钮要出现在最后一次读里', () => {
  // The chip is mounted a frame after the selection, so its absence in the first
  // reading is not 「there will be no chip」.
  assert.deepEqual(judgeSelection([reading({ text: '方法' })]), { verdict: 'pending' })
  // The same selection twice: that is the page's answer.
  const settled = [reading({ text: '方法' }), reading({ text: '方法' })]
  assert.deepEqual(judgeSelection(settled), { verdict: 'selected' })
  // 引用 is what a 浮层打开 cell is about: a selection that settled is not it.
  assert.deepEqual(judgeSelection(settled, { requireChip: true }), { verdict: 'pending' })
  assert.deepEqual(judgeSelection(settled, { requireChip: true, final: true }), { verdict: 'no-chip' })
  // The chip on screen ends the wait at once, whatever the deadline says.
  assert.deepEqual(judgeSelection([reading({ text: '方法', chip: { w: 44, h: 26 } })], { requireChip: true }), {
    verdict: 'chip'
  })
  // A chip that is there and then gone is not 「the chip is up」: the last reading
  // is the page.
  assert.deepEqual(
    judgeSelection([reading({ text: '方法', chip: { w: 44, h: 26 } }), reading({ text: '', chip: null })]),
    { verdict: 'collapsed' }
  )
  // Nothing read at all is not an answer either.
  assert.deepEqual(judgeSelection([]), { verdict: 'pending' })
})

test('judgeSelection：选区被编辑器收回去，不算「选中了这些字」', () => {
  // The case that made the same page come out as both 拍到 and 到不了: a press
  // selects the word for a moment and the editor writes its own caret over it a
  // frame later (a press it reads as part of a multi-click). Judging on that
  // first reading reported 「选中了『方法』但 .quote-pick 不在页面上」 while the
  // page had no selection at all.
  const transient = [reading({ text: '方法' }), reading({ text: '' })]
  assert.deepEqual(judgeSelection(transient, { requireChip: true }), { verdict: 'collapsed' })
  assert.deepEqual(judgeSelection(transient), { verdict: 'collapsed' })
  // Two empty readings are enough; the deadline is only for readings that move.
  assert.deepEqual(judgeSelection([reading({}), reading({})]), { verdict: 'collapsed' })
  assert.deepEqual(judgeSelection([reading({})], { final: true }), { verdict: 'collapsed' })
  // Whitespace is no passage: the page's own words for it, not 「empty」.
  assert.deepEqual(judgeSelection([reading({ text: ' ' }), reading({ text: ' ' })]), { verdict: 'blank' })
})

test('selectionMark：同一处同样的字才叫没变（位置也算）', () => {
  assert.equal(selectionMark(reading({ text: '方法' })), selectionMark(reading({ text: '方法' })))
  assert.notEqual(selectionMark(reading({ text: '方法' })), selectionMark(reading({ text: '方法', left: 101 })))
  assert.notEqual(selectionMark(reading({ text: '方法' })), selectionMark(reading({ text: '本文' })))
})

test('导览自己的滚动不能带动画：平滑滚动会在每一帧把浮钮收掉', () => {
  // The manuscript's pane is `scroll-behavior: smooth` (`editor.css`), and the app
  // hides the 引用 chip on every scroll frame (`selection.ts` → `onScroll`). A
  // tour that wrote `scrollTop` directly therefore scrolled to its candidate
  // position over half a second and pressed in the middle of that animation, and
  // the chip it had just made was taken away a frame later — the same page
  // photographed in one run and 到不了 in the next. Every write goes through the
  // `jump` helper, which stands aside from the animation the way the editor's own
  // `scrollSheetTo` does; this test is what keeps it that way.
  const source = readFileSync(join(fileURLToPath(import.meta.url), '..', '..', 'scripts', 'debug', 'tour.mjs'), 'utf8')
  const writes = source.split('\n').filter((line) => /\.scroll(Top|Left)\s*=/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line))
  assert.deepEqual(
    writes.map((line) => line.trim()),
    ['element.scrollTop = top', 'if (left !== undefined) element.scrollLeft = left'],
    '导览里只有一个地方能写 scrollTop/scrollLeft：INSTANT_SCROLL 的 jump 助手'
  )
  // And that one place does turn the animation off around the write.
  assert.match(source, /element\.style\.scrollBehavior = 'auto'/)
})
