/**
 * What a matrix is, as data: the cells to visit, the commands each cell runs,
 * and how several cells' answers become one table.
 *
 * Pure on purpose (no socket, no Electron, no filesystem): the order of a
 * matrix, the geometry table `--md` prints for it, and how identical violations
 * across cells collapse into one line are the things a person reads and a unit
 * test can pin. `cli.mjs` only sends the commands and prints the result.
 *
 * The shape a cell has, and `runMatrix` produces:
 *
 *   { cell, width, height, theme, viewport: { w, h, theme }, ok, error?, data, ms, overBudget }
 *
 * The tour's grid (地方 × 宽度 × 主题 × 状态) and its coverage arithmetic live
 * here too, and for the same reason: `docs/plan/debug-harness.md` asks that
 * every cell which could not be reached be listed with a reason, and 「不许悄悄
 * 跳过」 is only checkable if the full grid is enumerated before anything runs
 * and the run's results are added up against it afterwards.
 */

// ---------------------------------------------------------------------------
// Cells and plans
// ---------------------------------------------------------------------------

/**
 * One cell's commands: a resize, the theme, then the commands that do the work.
 *
 * `remembered` is the place the session last went to. A cell without a `goto` of
 * its own walks that place again *inside* the cell — the reload a theme change
 * costs lands in a plain conversation (§四 rule 7), so without this the second
 * and later cells of a `snapshot`/`audit` matrix would measure a conversation
 * instead of the place the matrix is about.
 */
export function planCell(entry, commands, remembered = null) {
  const plan = [
    { cmd: 'size', w: entry.width, h: entry.height },
    { cmd: 'theme', theme: entry.theme }
  ]
  const hasGoto = commands.some((command) => command.cmd === 'goto')
  if (!hasGoto && remembered) {
    plan.push({
      cmd: 'goto',
      place: remembered.place,
      ...(remembered.state ? { state: remembered.state } : {})
    })
  }
  plan.push(...commands)
  return plan
}

/**
 * The size and theme a cell was really measured at.
 *
 * The bridge's own answers carry it (`snapshot().viewport`, audit's `viewport`),
 * so a cell says what its numbers belong to. Falling back to what the cell was
 * asked for keeps a cell that failed before measuring anything honest: its own
 * plan set the size and the theme before the failing command ran.
 */
export function viewportOfReplies(replies, entry) {
  for (const { command, reply } of [...replies].reverse()) {
    if (!reply?.ok) continue
    if (command.cmd === 'snapshot' && reply.data?.viewport) return reply.data.viewport
    if (command.cmd === 'audit' && reply.data?.viewport) return reply.data.viewport
  }
  return { w: entry.width, h: entry.height, theme: entry.theme }
}

// ---------------------------------------------------------------------------
// geometry
// ---------------------------------------------------------------------------

/**
 * The landmarks a matrix's geometry table shows, and which of `x`, `y`, `w` it
 * asks for.
 *
 * `x / w` answers 「does the column start here and is it this wide」, which is the
 * question a width change asks. The two floating controls also get `y`: a note
 * button or a toolbar that moved down by 8px is exactly the regression a
 * screenshot at one width shows and nothing else does.
 */
export const GEOMETRY_ROWS = [
  { id: 'sheet', axes: ['x', 'w'] },
  { id: 'page-head', axes: ['x', 'w'] },
  { id: 'page-title', axes: ['x', 'w'] },
  { id: 'text-col', axes: ['x', 'w'] },
  { id: 'sheet-text', axes: ['x', 'w'] },
  { id: 'toolbar', axes: ['x', 'y', 'w'] },
  { id: 'composer', axes: ['x', 'w'] },
  { id: 'rail', axes: ['x', 'w'] },
  { id: 'right-pane', axes: ['x', 'w'] },
  { id: 'jump-rail', axes: ['x', 'w'] },
  { id: 'note-button', axes: ['x', 'y'] }
]

/** `landmark[index]`, the row's key in a geometry table. */
export const landmarkKey = (id, index = 0) => (index > 0 ? `${id}[${index}]` : id)

/** One snapshot's border boxes, as `landmarkKey → rect`. */
export function geometryOf(snapshot) {
  const boxes = new Map()
  for (const box of snapshot?.landmarks ?? []) boxes.set(landmarkKey(box.id, box.index ?? 0), box.border ?? box)
  return boxes
}

/** `12 / 840` for one row's axes; a missing box is `—`. */
function cellGeometry(rect, axes) {
  if (!rect) return '—'
  return axes.map((axis) => Math.round(rect[axis] ?? 0)).join(' / ')
}

/**
 * Row order: the order `GEOMETRY_ROWS` declares — the paper and its columns
 * first, the rail and the floating controls after — then `rail`, `rail[1]`,
 * `rail[10]` with the index read as a number, then anything the list did not
 * name, alphabetically.
 *
 * The declaration order is part of the report: a table sorted by name puts
 * `note-button` above `sheet`, which reads as noise. A landmark nobody listed is
 * still shown, last, because dropping it would hide half a snapshot.
 */
function rowOrder(a, b) {
  const parse = (text) => {
    const match = /^(.*?)(?:\[(\d+)\])?$/.exec(text)
    return { id: match?.[1] ?? text, index: Number(match?.[2] ?? 0) }
  }
  const rank = new Map(GEOMETRY_ROWS.map((spec, index) => [spec.id, index]))
  const left = parse(a)
  const right = parse(b)
  const leftRank = rank.get(left.id) ?? Number.MAX_SAFE_INTEGER
  const rightRank = rank.get(right.id) ?? Number.MAX_SAFE_INTEGER
  if (leftRank !== rightRank) return leftRank - rightRank
  if (left.id !== right.id) return left.id.localeCompare(right.id)
  return left.index - right.index
}

/**
 * One landmark geometry table for a goto/snapshot matrix: a row per
 * `landmark[index]`, a column per cell, `x / w` in each (and `y` for the toolbar
 * and the note button). A cell where the row is missing says `—`, which is
 * itself a finding: the place has no such landmark at that width.
 *
 * Returns null when no cell carries a snapshot, so the caller can fall back to
 * the summary table instead of printing an empty grid.
 */
export function geometryTable(cells) {
  const snapshots = cells.map((entry) => snapshotOf(entry))
  if (!snapshots.some(Boolean)) return null
  const present = new Set()
  for (const snapshot of snapshots) for (const key of geometryOf(snapshot).keys()) present.add(key)
  const rows = []
  const axesOf = new Map(GEOMETRY_ROWS.map((spec) => [spec.id, spec.axes]))
  for (const key of [...present].filter((name) => axesOf.has(name)).sort(rowOrder)) {
    const axes = axesOf.get(key)
    rows.push({
      landmark: key,
      axes,
      values: snapshots.map((snapshot) => cellGeometry(snapshot ? geometryOf(snapshot).get(key) : null, axes))
    })
  }
  // A landmark the list above has no row for (a place's own, a second sheet) is
  // still shown: a matrix that silently dropped half a snapshot would look
  // complete.
  for (const key of [...present].filter((name) => !axesOf.has(name)).sort(rowOrder)) {
    rows.push({
      landmark: key,
      axes: ['x', 'w'],
      values: snapshots.map((snapshot) => cellGeometry(snapshot ? geometryOf(snapshot).get(key) : null, ['x', 'w']))
    })
  }
  return { columns: cells.map((entry) => entry.cell), rows }
}

/** The snapshot a cell's answer carries, whichever shape the command had. */
export function snapshotOf(entry) {
  if (!entry || entry.ok === false) return null
  const data = entry.data
  const candidates = Array.isArray(data) ? data : [data]
  for (const candidate of candidates) {
    if (candidate && Array.isArray(candidate.landmarks) && candidate.place) return candidate
  }
  return null
}

/** The violations a cell's answer carries, wherever the command put them. */
export function violationsOf(entry) {
  if (!entry || entry.ok === false) return []
  const data = entry.data
  if (Array.isArray(data)) return data.filter((item) => item && typeof item.check === 'string')
  if (data && Array.isArray(data.violations)) return data.violations
  return []
}

/**
 * Every violation of an audit, single or matrix, with identical ones across
 * cells collapsed into one line that lists the cells.
 *
 * Identity is check + target + measured + expected: the same problem measured
 * the same way at three widths is one problem that happens three times, and a
 * table that repeats it three times is how a report stops being read.
 */
export function violationsTable(entries) {
  const groups = new Map()
  const order = []
  for (const entry of entries) {
    const cells = entry.cells ?? [entry.cell ?? '—']
    for (const violation of violationsOf(entry)) {
      const key = JSON.stringify([violation.check, violation.target, violation.measured, violation.expected])
      let group = groups.get(key)
      if (!group) {
        group = {
          check: violation.check,
          place: violation.place,
          target: violation.target,
          measured: violation.measured,
          expected: violation.expected,
          cells: []
        }
        groups.set(key, group)
        order.push(key)
      }
      for (const cell of cells) if (!group.cells.includes(cell)) group.cells.push(cell)
    }
  }
  return order.map((key) => groups.get(key))
}

/** The failures a matrix's cells reported. */
export function failedCells(cells) {
  return (cells ?? []).filter((entry) => entry.ok === false)
}

/** The matrix reply the CLI prints: `{ cells }`, with the cells' time as its own. */
export function matrixReply(cells) {
  return {
    ok: true,
    data: { cells },
    ms: cells.reduce((sum, entry) => sum + (entry.ms ?? 0), 0),
    overBudget: cells.some((entry) => entry.overBudget)
  }
}

// ---------------------------------------------------------------------------
// The tour's grid: 地方 × 宽度 × 主题 × 状态, and its coverage
// ---------------------------------------------------------------------------

/**
 * The plan's five state families, in the order the report reads.
 *
 * `rest` is 「静止」, `hover` is 「每类行悬停」 (one cell per row class the place
 * has), `overlay` is 「每个浮层打开」, `selectText` is 「选中文字」, `drag` is
 * 「拖动中」.
 */
export const STATE_FAMILIES = ['rest', 'hover', 'overlay', 'selectText', 'drag']

/**
 * The rail's own row classes: every place that shows the rail shows all three
 * (`src/shared/debug.ts` → LANDMARKS: `rail-entry` 论文库/文稿, `rail-row` 对话,
 * `rail-project` 项目).
 */
const RAIL_ROWS = ['rail-entry', 'rail-row', 'rail-project']

/**
 * What each place kind should be able to show, from `docs/model.md` §四 and the
 * components that draw it.
 *
 * `rows` are landmark ids declared `kind: 'row'`; `overlays` are the `OverlayId`s
 * whose opener that place has (`goto.ts` → `OPENERS`); `selectText` is the
 * landmark whose middle carries selectable prose; `drag` is the handle the place
 * shows at rest.
 *
 * 设置 is a full-window sheet: no rail, no rows, no right pane — 静止 is the only
 * state it has. A place kind missing from this table is an error, not a smaller
 * tour: the grid is the list of what should exist, so a page nobody declared
 * would otherwise fall out of coverage without a word.
 */
export const PLACE_STATES = {
  conversation: {
    rows: [...RAIL_ROWS, 'msg-row'],
    overlays: ['branchColumn'],
    selectText: 'text-col',
    drag: 'right-pane-grip'
  },
  projectFile: {
    rows: [...RAIL_ROWS],
    overlays: ['quotePick'],
    selectText: 'sheet',
    drag: 'right-pane-grip'
  },
  library: {
    rows: [...RAIL_ROWS, 'library-row'],
    overlays: ['rowMenu'],
    selectText: null,
    // 论文库 at rest has no handle: the right column is closed and the notebook
    // is folded, so a 拖动中 cell here would be a cell no reader can make (the
    // same reason 设置 has none).
    drag: null
  },
  paper: {
    rows: [...RAIL_ROWS, 'pdf-page'],
    overlays: [],
    // A PDF page is a canvas (`PdfView` → PageCanvas, `role="img"`), so the
    // cell is enumerated and the run checks whether any text node exists inside
    // it: with none, 选中文字 there is unreachable with that fact, not skipped.
    selectText: 'pdf-page',
    drag: 'right-pane-grip'
  },
  manuscripts: {
    rows: [...RAIL_ROWS, 'manuscript-row'],
    overlays: ['rowMenu'],
    selectText: null,
    // Same as 论文库: nothing is draggable on the list at rest.
    drag: null
  },
  manuscript: {
    rows: [...RAIL_ROWS],
    overlays: [
      'exportMenu',
      'historyPanel',
      'outline',
      'referencePicker',
      'toolbarMore',
      'styleMenu',
      'quotePick'
    ],
    // The editor's own paper (`writing/editor/index.ts` marks `sheet` and its
    // doc host `sheet-text`), not `middle`: the middle column's centre lands on
    // the table of contents, where a double click selects nothing.
    selectText: 'sheet-text',
    drag: 'right-pane-grip'
  },
  notes: {
    rows: [...RAIL_ROWS],
    overlays: ['noteSearch'],
    selectText: null,
    drag: 'note-panel-head'
  },
  settings: {
    rows: [],
    overlays: [],
    selectText: null,
    drag: null
  }
}

/** `docs/model.md` §四's name for a place kind, for reasons a person reads. */
export const PLACE_NOUN = {
  conversation: '对话',
  projectFile: '项目文件',
  library: '论文库',
  paper: '论文',
  manuscripts: '文稿列表',
  manuscript: '文稿',
  notes: '笔记',
  settings: '设置'
}

/**
 * The overlays the reader reaches by selecting text rather than by pressing a
 * button (`goto.ts` refuses to open `quotePick` without a selection). Their cell
 * is driven as 选中文字 followed by the chip's own check.
 */
export const SELECTION_OVERLAYS = new Set(['quotePick'])

/**
 * The overlays the snapshot names by a landmark instead of by `overlays[]`.
 *
 * 大纲 is one element with two forms (`nav/outlinePanel.ts`): pinned beside the
 * paper when the desk has room, floating over it when it does not. The pinned
 * form is on screen at rest, so listing it in `snapshot.overlays` would make every
 * wide manuscript snapshot claim a layer the reader never opened — and `closeLayers`
 * in `tour.mjs` would then press Escape, which also leaves the manuscript view.
 * Its cell is therefore checked against the landmark the snapshot already lists,
 * which is the stronger witness anyway: it is the tree itself, not a flag about it.
 */
export const LANDMARK_OVERLAYS = { outline: 'we-outline' }

/**
 * What each overlay's door is, for the reason a missing opener earns.
 *
 * Read off `src/renderer/src/debug/goto.ts` → `OPENERS`; if an opener is not on
 * screen where the place's component lives, that is the fact the report says.
 */
export const OVERLAY_ENTRY = {
  branchColumn: '页头的「分支栏」按钮（.branch-bar-toggle）',
  exportMenu: '页头的「导出」按钮（.manuscript-export）',
  historyPanel: '页头的「历史」按钮（.manuscript-history）',
  outline: '页头的「大纲」按钮（.manuscript-outline）：宽窗切换纸面左侧的常驻，窄窗打开浮在纸上的同一棵树',
  referencePicker: '工具条「插入」菜单的「引用文献」行（[data-insert="cite"]，折进「更多」时是那里的同名一行）',
  toolbarMore: '工具条的「更多」按钮（.we-bar-more button）',
  styleMenu: '工具条的样式按钮（.we-bar-style-button）',
  rowMenu: '论文库行上的「所属项目」按钮（.library-row .library-act[aria-label="所属项目"]），或文稿列表行上的「更多」按钮（.manuscript-row .library-act[aria-label="更多"]）',
  noteSearch: '笔记面板范围栏最后一项（.note-scope button:last-child）',
  quotePick: '选中文字后出现的「引用」浮钮（.quote-pick）'
}

/**
 * The handles 拖动中 uses, and where each one is on the page.
 *
 * `css` is the element the reader sees, `landmark` is its `data-landmark`
 * (`src/shared/debug.ts` → LANDMARKS: `planAct` can only aim at a landmark),
 * and `witness` is the landmark whose box must move when the handle is dragged —
 * the evidence a `shot` cell was a real drag rather than a press in place.
 */
export const DRAG_HANDLES = {
  'right-pane-grip': {
    css: '.margin-grip',
    landmark: 'right-pane-grip',
    witness: 'right-pane',
    note: '右栏的分隔条',
    dx: -40,
    dy: 0
  },
  'note-panel-head': {
    css: '.note-head',
    landmark: 'note-panel-head',
    witness: 'note-panel',
    note: '笔记卡片的标题栏',
    dx: -40,
    dy: -24
  }
}

/** `12` → `12`, `0` → `0`: a count the reason can read out loud. */
const count = (value) => (Number.isFinite(value) ? String(value) : '0')

/**
 * A selection reading's own description: what has to be unchanged twice in a row
 * for the page to have settled on a selection.
 */
export const selectionMark = (reading) =>
  `${reading?.raw ?? 0}:${reading?.text ?? ''}@${reading?.left ?? 0},${reading?.top ?? 0}`

/**
 * What a press left on the page, from the readings taken after it.
 *
 * A press is one `selectText`; what it leaves is not one fact but three, and they
 * arrive at different times:
 *
 * - the chip is mounted a frame after the selection (a drag's many
 *   `selectionchange` events are coalesced), so its absence in the first
 *   reading means nothing;
 * - the selection itself can be taken back right after the press — the editor
 *   writes its own caret over it (`prosemirror-view`'s `mousedown` ladder makes
 *   two clicks within 500 ms and 10 px a double click and the next one a triple
 *   click), and a press on a passage the reader already dismissed shows no chip
 *   (`pickGate`);
 * - so a reading can say 「选中了这几个字，还没有浮钮」 for a moment and
 *   「选区没了」 a frame later.
 *
 * `chip` is the chip on screen. `selected` is a selection that is still there
 * and unchanged between two readings: that is the page's answer for this press.
 * `collapsed` is a press that left no selection — read twice, or read once after
 * a reading that had one, because a selection the editor takes back is the
 * page's answer either way. `blank` is a selection of whitespace, which is no
 * passage either. `no-chip` is a selection that settled without a chip appearing
 * before the deadline — a fact about the page, and the only one of the five that
 * a 「浮层打开」 cell may report as a reason.
 *
 * `final` is the deadline passing: readings that never settled are judged on
 * the last one instead of waiting forever.
 */
export function judgeSelection(readings, { requireChip = false, final = false } = {}) {
  const last = readings?.at(-1)
  if (!last) return { verdict: 'pending' }
  if (last.chip && last.chip.w > 0) return { verdict: 'chip' }
  const settled = (readings?.length ?? 0) > 1 && selectionMark(readings.at(-2)) === selectionMark(last)
  if (last.raw === 0)
    return (readings?.length ?? 0) > 1 || final ? { verdict: 'collapsed' } : { verdict: 'pending' }
  if (!last.trimmed) return settled || final ? { verdict: 'blank' } : { verdict: 'pending' }
  if (!settled && !final) return { verdict: 'pending' }
  if (!requireChip) return { verdict: 'selected' }
  return final ? { verdict: 'no-chip' } : { verdict: 'pending' }
}

/**
 * The seed fact a missing row class is explained by.
 *
 * A cell is unreachable because the thing is not there; the report has to say
 * why it is not there, and the answer is the seed's own count.
 */
export function rowSeedFact(landmark, facts = {}) {
  switch (landmark) {
    case 'library-row':
      return `种子有 ${count(facts.papers)} 篇论文`
    case 'manuscript-row':
      return `种子有 ${count(facts.manuscripts)} 份文稿`
    case 'rail-row':
      return `种子有 ${count(facts.conversations)} 段普通对话`
    case 'rail-project':
      return `种子有 ${count(facts.projects)} 个项目`
    case 'rail-entry':
      return '左栏的入口只有论文库与文稿两项'
    case 'msg-row':
      return `这段对话种子里有 ${count(facts.messages)} 条消息`
    case 'pdf-page':
      // The page count is the snapshot's own (`快照里 0 个`), not a seed fact: a
      // PDF's pages appear only once it has rendered, and inventing a number here
      // would be a second, wrong answer.
      return ''
    default:
      return ''
  }
}

/** The reason a hover cell could not be reached: the landmark is not on screen. */
export function rowUnreachableReason(placeLabel, landmark, facts) {
  const parts = [rowSeedFact(landmark, facts), pageFact(facts)].filter(Boolean)
  return `「${placeLabel}」页没有可悬停的 ${landmark}：快照里 0 个${parts.length ? `，${parts.join('，')}` : ''}`
}

/** The reason a drag cell could not be reached: the handle is not on the page. */
export function dragUnreachableReason(handle, onScreen) {
  const spec = DRAG_HANDLES[handle]
  if (!spec) return `不认识的拖动把手 ${handle}`
  if (!onScreen)
    return `这一格没有可拖的把手：页面上没有 ${spec.css}（${spec.note}），快照里也没有 ${spec.landmark} 地标`
  return `拖动把手 ${spec.css}（${spec.note}）在页面上，却没有可拖的点：planAct 说它没有可见的部分`
}

/**
 * The reason a drag cell reached nothing because the handle has no room.
 *
 * A separator says the range it can be moved through (`aria-valuemin` /
 * `aria-valuemax`, written by `Margin.tsx`), and a range whose ends are equal is
 * a handle that cannot move — not a handle whose drag failed. At 900px with the
 * rail open the middle column and the right column add up to the window, so the
 * right column's range collapses to its own floor: the cell is unreachable, and
 * the numbers in the reason are the ones the element reported.
 *
 * A handle without the range attributes (the notebook's title bar) answers
 * `null` for both ends and never comes here: for those, a drag that did not move
 * anything is still a failure.
 */
export function dragEmptyRangeReason(handle, { min, max, windowWidth } = {}) {
  const spec = DRAG_HANDLES[handle]
  const name = spec ? `${spec.css}（${spec.note}）` : handle
  const why = Number.isFinite(windowWidth)
    ? `窗口 ${Math.round(windowWidth)} 宽没有加宽的余地`
    : '窗口没有加宽的余地'
  return `${name}的可调范围为空：aria-valuemin = aria-valuemax = ${Math.round(min)}（${why}）`
}

/**
 * What the page itself says when the landmark a cell needs is missing.
 *
 * The paper view says 「PDF 读不出来：文件可能已损坏」 in its own words, and a
 * cell that reports 「快照里 0 个 pdf-page」 while that line is on screen has not
 * said why. `facts.pageError` is that line, read from `.file-error`.
 */
export function pageFact(facts = {}) {
  return facts.pageError ? `页面上写着「${facts.pageError}」` : ''
}

/** The reason an overlay cell could not be reached: its opener is not on screen. */
export function overlayUnreachableReason(placeLabel, overlay, message) {
  const entry = OVERLAY_ENTRY[overlay] ?? overlay
  return `「${placeLabel}」页打不开浮层 ${overlay}：${message}（打开器是${entry}）`
}

/**
 * Every state a place should have, from its kind's declaration.
 *
 * Order matters as much as content, because a cell leaves the page changed:
 *
 * - `rest` and the row hovers first: they are the page as it opens.
 * - 「引用」(`quotePick`) next, because it is opened by 选中文字 and the app does
 *   not offer the chip for the selection the reader just dismissed — a
 *   `selectText` cell before it would select the same words and the chip would
 *   not come (`selection.ts`). It must also come before any panel: a panel that
 *   is still open eats the double click that would dismiss it.
 * - then 选中文字 itself, then the panels (each opens from the page's own
 *   controls), then 拖动中.
 */
export function statesOf(kind) {
  const declaration = PLACE_STATES[kind]
  if (!declaration) throw new Error(`不认识的地方类型 ${kind}：matrix.mjs 的 PLACE_STATES 里没有它`)
  const states = [{ kind: 'rest', key: 'rest' }]
  for (const landmark of declaration.rows)
    states.push({ kind: 'hover', landmark, index: 0, key: `hover-${landmark}` })
  for (const overlay of declaration.overlays.filter((id) => SELECTION_OVERLAYS.has(id)))
    states.push({ kind: 'overlay', overlay, key: `overlay-${overlay}` })
  if (declaration.selectText)
    states.push({ kind: 'selectText', landmark: declaration.selectText, key: `select-${declaration.selectText}` })
  for (const overlay of declaration.overlays.filter((id) => !SELECTION_OVERLAYS.has(id)))
    states.push({ kind: 'overlay', overlay, key: `overlay-${overlay}` })
  if (declaration.drag) states.push({ kind: 'drag', handle: declaration.drag, key: `drag-${declaration.drag}` })
  return states
}

/**
 * The tour's full grid: 地方 × 宽度 × 主题 × 状态.
 *
 * Themes outer, then widths, then places, then states: one shard walking the
 * list changes the theme and the width as rarely as the order allows, and each
 * place's states stay together (same place, same pointer).
 */
export function enumerateCells(places, { widths, themes, height }) {
  const cells = []
  for (const theme of themes) {
    for (const width of widths) {
      for (const place of places) {
        for (const state of statesOf(place.kind)) {
          cells.push({
            shorthand: place.shorthand,
            label: place.label,
            kind: place.kind,
            width,
            height,
            theme,
            state,
            // A place the seed makes impossible carries its own reason into every
            // one of its cells: the grid still lists them, and none is silently
            // dropped because a goto could not reach it.
            ...(place.unreachableReason ? { unreachableReason: place.unreachableReason } : {})
          })
        }
      }
    }
  }
  return cells
}

/** `place@1280x800/light/hover-msg-row`: one cell, one identity. */
export function cellId(cell) {
  const state = cell.state?.key ?? cell.state ?? 'rest'
  return `${cell.place ?? cell.shorthand}@${cell.width}x${cell.height}/${cell.theme}/${state}`
}

/** A cell's own state family, for the per-family table. */
export function familyOf(cell) {
  const kind = cell.state?.kind ?? 'rest'
  return STATE_FAMILIES.includes(kind) ? kind : 'rest'
}

/** A result explains itself if it says why it is not a screenshot. */
export function hasReason(result) {
  return typeof result?.reason === 'string' && result.reason.trim() !== ''
}

/**
 * The run's results against the enumerated grid.
 *
 * A cell is covered when it was photographed (`shot`) or when the run said why
 * it could not be (`unreachable` + a reason). Everything else is `missing`: the
 * result is absent, an `unreachable` with no reason, or a status nobody defines.
 * `missing` is what the tour refuses to finish quietly with.
 */
export function summarizeCoverage(expected, results = []) {
  const byId = new Map()
  for (const result of results) byId.set(cellId(result), result)
  const missing = []
  const byState = new Map(
    STATE_FAMILIES.map((family) => [family, { family, total: 0, shot: 0, unreachable: 0, error: 0 }])
  )
  let shot = 0
  let unreachable = 0
  let error = 0

  for (const cell of expected) {
    const id = cellId(cell)
    const result = byId.get(id)
    const family = familyOf(cell)
    const row = byState.get(family) ?? { family, total: 0, shot: 0, unreachable: 0, error: 0 }
    byState.set(family, row)
    row.total += 1

    if (!result) {
      missing.push({ id, why: '结果里没有这一格' })
      continue
    }
    if (result.status === 'shot') {
      shot += 1
      row.shot += 1
      continue
    }
    if (result.status === 'error') {
      error += 1
      row.error += 1
      if (!hasReason(result)) missing.push({ id, why: '状态是 error，却没有错误文字' })
      continue
    }
    if (result.status === 'unreachable') {
      unreachable += 1
      row.unreachable += 1
      if (!hasReason(result)) missing.push({ id, why: '状态是 unreachable，却没有原因' })
      continue
    }
    missing.push({ id, why: `不认识的状态 ${result.status ?? '（没有状态）'}` })
  }

  const total = expected.length
  return {
    total,
    shot,
    unreachable,
    error,
    missing,
    /** Photographed cells over the enumerated grid. */
    coverage: total ? shot / total : 0,
    /** Photographed or explained: 1 means no cell was skipped in silence. */
    accounted: total ? (shot + unreachable) / total : 0,
    byState: [...byState.values()].filter((row) => row.total > 0)
  }
}

/** `93.2%`, the way the report prints a ratio. */
export const percent = (ratio) => `${(ratio * 100).toFixed(1)}%`
