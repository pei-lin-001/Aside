import assert from 'node:assert/strict'
import test from 'node:test'
import { PLACE_TABLE, LANDMARKS } from '../src/shared/debug.ts'
import {
  DRAG_HANDLES,
  OVERLAY_ENTRY,
  PLACE_STATES,
  SELECTION_OVERLAYS,
  STATE_FAMILIES,
  cellId,
  dragEmptyRangeReason,
  dragUnreachableReason,
  enumerateCells,
  overlayUnreachableReason,
  pageFact,
  percent,
  rowSeedFact,
  rowUnreachableReason,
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
  for (const overlay of ['exportMenu', 'historyPanel', 'referencePicker', 'toolbarMore', 'styleMenu', 'quotePick'])
    assert.ok(manuscript.includes(`overlay-${overlay}`), `缺 overlay-${overlay}`)
  assert.throws(() => statesOf('popover'), /不认识的地方类型 popover/)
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
