/**
 * `pnpm dbg tour`: every place at every width and theme, in every state the plan
 * names, in one command.
 *
 * This is the acceptance run (S3): instead of 112 screenshots looked at one by
 * one, a report of what changed — the audit's violations, the geometry that
 * moved since the baseline, and the screenshots whose pixels differ.
 *
 * A cell is 地方 × 宽度 × 主题 × 状态 (`docs/plan/debug-harness.md`: 静止、每类行
 * 悬停、每个浮层打开、选中文字、拖动中). The grid is enumerated from
 * declarations in `matrix.mjs` *before* anything runs, and each cell reports
 * `shot` (photographed), `unreachable` (with the fact that makes it impossible)
 * or `error`. A cell with neither a screenshot nor a reason fails the run: that
 * is what 「到不了的格子必须列出原因，不许悄悄跳过」 costs.
 *
 * It shards across several sessions on purpose. One Electron walking the grid
 * spends its time waiting on a page; four of them finish inside the budget in
 * `BUDGET_MS.tour`. Each shard gets a contiguous slice of the cell list, so it
 * changes width and theme as rarely as the ordering allows (themes outer, then
 * widths, then places, then states).
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { BUDGET_MS, THEMES, WIDTHS, VIEWPORT_HEIGHT } from '../../src/shared/debug.ts'
import { call } from './client.mjs'
import {
  DRAG_HANDLES,
  LANDMARK_OVERLAYS,
  PLACE_NOUN,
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
  rowUnreachableReason,
  summarizeCoverage,
  violationsTable
} from './matrix.mjs'
import { readSeedData, resolvePlace } from './places.mjs'
import { parsePlace } from './args.mjs'
import { ensureBuild, startSession, stopSession } from './session.mjs'
import { diffMethod, diffScreenshots } from './screenshotDiff.mjs'

const DEFAULT_OUT = '/tmp/aside-dbg/tour'
/** Four sessions: the grid is ~6× the rest cells, and the budget is 3 minutes. */
const SHARD_LIMIT = 4
/** Papers and files per project are sampled: the tour is about layouts, not rows. */
const PAPERS = 2
const FILES_PER_PROJECT = 2

/**
 * A file-name-safe label that keeps Chinese: `\w` would turn every CJK name
 * into `_`, which made six settings tabs and two manuscripts one file.
 */
const label = (value) => String(value).replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 60)

/** Two places with one label would write one screenshot; make each name unique. */
function uniqueLabels(places) {
  const used = new Map()
  for (const place of places) {
    const base = label(place.label)
    const count = (used.get(base) ?? 0) + 1
    used.set(base, count)
    place.label = count === 1 ? base : `${base}-${count}`
  }
  return places
}

/** The markdown files a project opens in the file view. */
async function projectFiles(project) {
  try {
    const entries = await readdir(project.root, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .slice(0, FILES_PER_PROJECT)
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

/**
 * Every place the model names (`docs/model.md` §四), as a shorthand `goto`
 * understands plus a stable label for the report and the file names.
 */
export async function tourPlaces(data) {
  const places = []
  const ordinary = data.sessions.filter((session) => !session.manuscript)
  for (const session of ordinary.slice(0, 4))
    places.push({ shorthand: `conversation:${session.id}`, label: `conversation-${session.id}`, kind: 'conversation' })
  places.push({ shorthand: 'library', label: 'library', kind: 'library' })
  for (const paper of data.papers.slice(0, PAPERS))
    places.push({ shorthand: `paper:${paper.id}`, label: `paper-${paper.id}`, kind: 'paper' })
  places.push({ shorthand: 'manuscripts', label: 'manuscripts', kind: 'manuscripts' })
  for (const manuscript of data.manuscripts)
    places.push({
      shorthand: `manuscript:${manuscript.folder}`,
      label: `manuscript-${manuscript.folder}`,
      kind: 'manuscript'
    })
  for (const project of data.projects) {
    // A project file opens from a conversation of that project (`docs/model.md`
    // §四: the right column is the conversation the file was opened from, and it
    // must belong to the file's project). A project with no conversation of its
    // own cannot open one: `resolvePlace` falls back to someone else's
    // conversation and the app then never shows the file. Its cells are
    // enumerated anyway, with the fact that makes them impossible — and without
    // walking into a 15s wait per cell to learn it.
    const own = data.sessions.filter((session) => !session.manuscript && session.projectId === project.id)
    const unreachableReason = own.length
      ? null
      : `「${project.name}」项目没有自己的对话（种子里这个项目的普通对话是 0 段）：项目文件只能从它所属项目的对话打开，places.mjs 退到别的项目的对话上，文件就不会出现`
    for (const file of await projectFiles(project))
      places.push({
        shorthand: `file:${file}`,
        label: `file-${project.name}-${file}`,
        kind: 'projectFile',
        ...(unreachableReason ? { unreachableReason } : {})
      })
  }
  places.push({ shorthand: 'notes:session', label: 'notes-session', kind: 'notes' })
  places.push({ shorthand: 'notes:all', label: 'notes-all', kind: 'notes' })
  for (const tab of ['模型预设', '供应商', '指令', '阅读', '用量', '数据'])
    places.push({ shorthand: `settings:${tab}`, label: `settings-${tab}`, kind: 'settings' })
  return uniqueLabels(places)
}

/** Contiguous slices of the cell list, so a shard seldom resizes or re-themes. */
export function shardCells(cells, shards) {
  const count = Math.max(1, Math.min(shards, cells.length))
  const size = Math.ceil(cells.length / count)
  const slices = []
  for (let index = 0; index < cells.length; index += size) slices.push(cells.slice(index, index + size))
  return slices
}

/**
 * The seed's counts, per row class: the fact a missing row earns as its reason.
 *
 * A conversation's own message count belongs to that place, not to the seed, so
 * it is added per cell (`factsFor`) from the session the place names.
 */
function seedFacts(data) {
  return {
    papers: data.papers.length,
    manuscripts: data.manuscripts.length,
    projects: data.projects.length,
    conversations: data.sessions.filter((session) => !session.manuscript).length
  }
}

/**
 * A conversation's message count, from the seed's own session file.
 *
 * The reason a missing `msg-row` earns needs the number the seed wrote, and a
 * profile's session id is the place's own shorthand. One read per session, then
 * cached: nothing a tour does changes it.
 */
const messageCache = new Map()
async function messagesOf(userData, sessionId) {
  const key = join(userData, 'sessions', `${sessionId}.json`)
  if (!messageCache.has(key)) {
    let count = 0
    try {
      const session = JSON.parse(await readFile(key, 'utf8'))
      const nodes = session.threads?.[session.mainThreadId]?.nodeIds
      count = Array.isArray(nodes) ? nodes.length : 0
    } catch {
      count = 0
    }
    messageCache.set(key, count)
  }
  return messageCache.get(key)
}

/** The facts one place's reason may read: the seed's counts plus its own rows. */
async function factsFor(entry, meta, facts) {
  if (entry.kind !== 'conversation') return facts
  const sessionId = entry.shorthand.slice('conversation:'.length)
  return { ...facts, messages: await messagesOf(meta.userData, sessionId) }
}

/**
 * Whether a failure means 「there is nothing there」 rather than 「it is broken」.
 *
 * The bridge's own words for a control or landmark it could not find (`goto.ts`:
 * `is not on screen`, `has no button`; `act.ts`: `页面上没有`). Such a cell is
 * unreachable and gets a reason; anything else (a panel that never opened, an
 * input the driver could not send) is an error, because the thing exists.
 */
const isMissingTarget = (message) => /is not on screen|has no button|页面上没有/.test(String(message))

/**
 * The range a separator handle says it can move in, read off the element.
 *
 * `aria-valuemin` / `aria-valuemax` are the element's own answer to 「how far can
 * this go」 (`Margin.tsx` writes them from the same clamp the drag applies), so a
 * cell that could not move the handle asks the handle instead of guessing. A
 * handle without them (the notebook's title bar, a pane with no range) answers
 * `null`: no attributes is not an empty range, and the failure stands.
 */
async function readHandleRange(meta, record, css) {
  const read = await step(meta, record, {
    cmd: 'eval',
    js: `(() => {
      const handle = document.querySelector(${JSON.stringify(css)})
      if (!handle) return null
      const read = (name) => {
        const value = Number(handle.getAttribute(name))
        return handle.hasAttribute(name) && Number.isFinite(value) ? value : null
      }
      const min = read('aria-valuemin')
      const max = read('aria-valuemax')
      if (min === null || max === null) return null
      return { min, max, windowWidth: window.innerWidth }
    })()`
  })
  if (!read.ok) throw new Error(read.error)
  return read.data ?? null
}

/**
 * What one press left on the page: the 引用 chip's box, and the selection.
 *
 * Read repeatedly after a press, not once. The chip is mounted a frame after the
 * selection (`selection.ts` coalesces a drag's many `selectionchange` events),
 * and the selection itself can be taken back a frame later: ProseMirror writes
 * its own caret over it when it reads the press as part of a multi-click (two
 * clicks within 500ms and 10px of each other are a double click to it, the next
 * one a triple click), and a press on a passage the reader already dismissed
 * gets no chip at all (`pickGate`). One read cannot tell 「the chip has not
 * appeared yet」 from 「there will be no chip」, and judging on one is how the same
 * page came out as both photographed and 到不了 in the same report series.
 */
const SELECTION_PROBE_JS = `(() => {
  const chip = document.querySelector('.quote-pick')
  const box = chip ? chip.getBoundingClientRect() : null
  const selection = window.getSelection()
  const text = selection ? selection.toString() : ''
  const rect = selection && selection.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
  return {
    chip: box && box.width > 0 ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
    raw: text.length,
    trimmed: text.trim().length,
    text: text.trim().slice(0, 40),
    left: rect ? Math.round(rect.left) : 0,
    top: rect ? Math.round(rect.top) : 0
  }
})()`

/**
 * The selection cleared, before a press: setup, like the size and the theme.
 *
 * It has to happen before *every* press, not once per cell. Measured on the
 * manuscript body: once the chip is up, the next double click at the same point
 * comes back with an empty selection and no chip, every time — the editor is
 * counting presses at that point (see `PRESS_TRIES`), and `selection.ts` →
 * `pickGate` also refuses the passage the reader just dismissed. Clearing first
 * is what makes the second, third and tenth press of a cell the same test as the
 * first.
 */
const CLEAR_SELECTION_JS = `(() => {
  const had = (window.getSelection()?.toString() ?? '').length
  window.getSelection()?.removeAllRanges()
  return had
})()`

/** The overlay ids a snapshot says are open, for the record and the reason. */
const snapOverlays = (snapshot) => (snapshot?.overlays ?? []).join('、')

/**
 * How much text a landmark actually holds: elements with their own text node,
 * inside every instance of the landmark. A PDF page is a canvas, so this is 0
 * there and the cell is unreachable rather than broken.
 */
const textNodesJs = (landmark) => `(() => {
  const selector = ${JSON.stringify(`[data-landmark="${landmark}"]`)}
  const roots = [...document.querySelectorAll(selector)]
  let textNodes = 0
  for (const root of roots) {
    for (const element of root.querySelectorAll('*'))
      for (const node of element.childNodes)
        if (node.nodeType === 3 && node.textContent.trim()) textNodes += 1
  }
  return { textNodes, roots: roots.length, canvases: document.querySelectorAll(selector + ' canvas').length }
})()`

/**
 * `scrollTop = top` that does not animate, for every scroll the tour writes.
 *
 * The manuscript's pane is `scroll-behavior: smooth` (`writing/editor/editor.css`),
 * so a plain `scrollTop` assignment starts a half-second animation — and the app
 * hides the 引用 chip on every scroll frame (`selection.ts` → `onScroll`). A tour
 * that scrolled to a candidate position and pressed while that animation was
 * still running had the chip it had just made taken away a frame later, which is
 * exactly the instability the same page showed across runs; the editor's own
 * `scrollSheetTo` stands aside from the same animation for the same reason (「a
 * jump is a destination, and an animation would make every correction read a
 * position that has not arrived yet」). Every write below goes through this.
 */
const INSTANT_SCROLL = `const jump = (element, top, left) => {
    if (!element) return 0
    const behavior = element.style.scrollBehavior
    element.style.scrollBehavior = 'auto'
    element.scrollTop = top
    if (left !== undefined) element.scrollLeft = left
    element.style.scrollBehavior = behavior
    return Math.round(element.scrollTop)
  }`

/** Every scroller back to its top: the place's own starting point. */
const RESET_SCROLLS_JS = `(() => {
  ${INSTANT_SCROLL}
  let moved = 0
  for (const element of document.querySelectorAll('*')) {
    // Only elements that are actually scrolled are touched; writing scrollTop on
    // a box that cannot scroll is a no-op, and reading it costs nothing.
    if (!element.scrollTop && !element.scrollLeft) continue
    jump(element, 0, 0)
    moved += 1
  }
  const doc = document.scrollingElement
  if (doc && (doc.scrollTop || doc.scrollLeft)) {
    jump(doc, 0, 0)
    moved += 1
  }
  return moved
})()`

/** The file view's own error line: what the page says when a paper will not draw. */
const FILE_ERROR_JS = `(() => {
  const line = document.querySelector('.file-error')
  return line ? line.textContent.trim() : ''
})()`

/**
 * The scroll positions where the point the bridge will press has text under it.
 *
 * `act` aims at the centre of the landmark's visible part, and the centre of a
 * long document's first screenful can be a table of contents entry, a figure or
 * the gap between two paragraphs, where a double click selects nothing. Scrolling
 * is the reader's own way to bring other text there, so this walks a few scroll
 * positions and keeps the ones where `caretRangeFromPoint` at exactly the point
 * the press will get lands on non-whitespace text inside the landmark. It leaves
 * the scroll where it found it.
 *
 * `visiblePart` mirrors `src/renderer/src/debug/controls.ts` (the same clipping by
 * scrollers and viewport), so the point measured here is the point the press gets.
 * A caret probe still cannot say whether a double click will select (a ToC entry
 * has text and is not selectable), which is why the candidates are tried — and why
 * the ones whose text sits in read-only chrome (`contentEditable = false`, the
 * table of contents) sort last.
 */
const aimJs = (landmark) => `(() => {
  ${INSTANT_SCROLL}
  const root = document.querySelector(${JSON.stringify(`[data-landmark="${landmark}"]`)})
  if (!root) return null
  const style = (element) => getComputedStyle(element)
  const visiblePart = (element) => {
    const rect = element.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return null
    let left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom
    for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const current = style(node)
      if (current.overflowX === 'visible' && current.overflowY === 'visible') continue
      const box = node.getBoundingClientRect()
      left = Math.max(left, box.left + node.clientLeft)
      top = Math.max(top, box.top + node.clientTop)
      right = Math.min(right, box.left + node.clientLeft + node.clientWidth)
      bottom = Math.min(bottom, box.top + node.clientTop + node.clientHeight)
    }
    left = Math.max(left, 0); top = Math.max(top, 0)
    right = Math.min(right, window.innerWidth); bottom = Math.min(bottom, window.innerHeight)
    if (right - left < 1 || bottom - top < 1) return null
    return { left, top, right, bottom }
  }
  const point = () => {
    const box = visiblePart(root)
    return box ? { x: Math.round((box.left + box.right) / 2), y: Math.round((box.top + box.bottom) / 2) } : null
  }
  const probe = (at) => {
    const range = document.caretRangeFromPoint ? document.caretRangeFromPoint(at.x, at.y) : null
    const node = range && range.startContainer
    const text = node && node.nodeType === 3 ? node.textContent.trim() : ''
    const element = document.elementFromPoint(at.x, at.y)
    const inside = Boolean(element && (element === root || root.contains(element)))
    // Text inside the document's read-only chrome is not a passage: the table of
    // contents is a node view with contentEditable = false
    // (writing/editor/decorations.ts -> tocNodeView), so a double click on it
    // selects the words for a moment and the editor writes its caret back over
    // them. A candidate there is a press that leaves nothing, and sorting it
    // first spends the cell's presses on the one place the state cannot be
    // reached.
    const selectable = (node) => {
      for (let current = node && (node.nodeType === 3 ? node.parentElement : node); current; current = current.parentElement) {
        if (current === root) return true
        if (current.contentEditable === 'false') return false
      }
      return true
    }
    return { inside, ok: inside && text !== '' && selectable(node), text: text.slice(0, 24) }
  }
  let scroller = root
  while (scroller) {
    const current = style(scroller)
    if (/(auto|scroll)/.test(current.overflowY) && scroller.scrollHeight > scroller.clientHeight + 20) break
    scroller = scroller.parentElement
  }
  const start = scroller ? Math.round(scroller.scrollTop) : 0
  const step = scroller ? Math.max(80, Math.round(scroller.clientHeight * 0.3)) : 0
  const offsets = scroller ? [0, step, -step, step * 2, -step * 2, step * 3, -step * 3] : [0]
  const candidates = []
  for (const delta of offsets) {
    if (scroller) jump(scroller, start + delta)
    const at = point()
    if (!at) continue
    const check = probe(at)
    if (!check.inside) continue
    candidates.push({ scrollTop: scroller ? Math.round(scroller.scrollTop) : 0, at, text: check.text, hasText: check.ok })
  }
  // Text under the point first: a caret probe cannot promise that a double click
  // selects there, but it makes a better first guess than a figure or a gap, and
  // far better than the read-only table of contents.
  candidates.sort((a, b) => Number(b.hasText) - Number(a.hasText))
  if (scroller) jump(scroller, start)
  return {
    scroller: scroller ? String(scroller.className || scroller.tagName).split(' ')[0] : null,
    start,
    step,
    tried: offsets.length,
    candidates
  }
})()`

/** Scroll the landmark's own scroller to `top`; answers where it landed. */
const scrollToJs = (landmark, top) => `(() => {
  ${INSTANT_SCROLL}
  const root = document.querySelector(${JSON.stringify(`[data-landmark="${landmark}"]`)})
  if (!root) return null
  let scroller = root
  while (scroller) {
    const current = getComputedStyle(scroller)
    if (/(auto|scroll)/.test(current.overflowY) && scroller.scrollHeight > scroller.clientHeight + 20) break
    scroller = scroller.parentElement
  }
  if (!scroller) return null
  jump(scroller, ${Math.round(top)})
  return { top: Math.round(scroller.scrollTop) }
})()`

/** How long one press may take to leave its answer, and how often it is read. */
const SELECTION_POLL_MS = 12
const SELECTION_DEADLINE_MS = 400
/** The candidates `aimJs` found that the cell presses, at most this many. */
const MAX_CANDIDATES = 5
/**
 * Presses per candidate: the press cycle is three long, so three of them include
 * one the page keeps.
 *
 * Two clicks within 500ms and 10px of each other are a double click to
 * ProseMirror, and the next one a *triple* click (`prosemirror-view` →
 * `handlers.mousedown`): it counts presses itself, so a run of presses at one
 * point is answered select, select, *caret* — measured over twelve presses in a
 * row at one point of the manuscript body (chip, 选区消失, chip, chip, 选区消失,
 * chip…). One press therefore cannot be judged on its own, and two would be a
 * coin toss; three covers the cycle whatever phase it starts in. A press that
 * takes longer than the 500ms window starts the cycle over, which is also a
 * press that takes.
 */
const PRESS_TRIES = 3

/**
 * The gap between two readings of one press.
 *
 * Not a wait for a fixed duration: `waitForSelection` stops on the page's own
 * answer, and this is only how often it asks. Reads are cheap and the answer is
 * a few milliseconds away when it comes at all.
 */
const pollGap = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Reads the page until the press's answer is a settled fact.
 *
 * A fact is `chip` (the chip is on screen), `collapsed` (the press left no
 * selection), `blank` (whitespace only), `no-chip` (a selection that settled and
 * stayed, with no chip before the deadline) or `selected` (for 选中文字, where the
 * selection is the state the cell is about). See `judgeSelection` for why one
 * reading is not enough and why `no-chip` needs the deadline.
 */
async function waitForSelection(meta, record, { requireChip }) {
  const readings = []
  const deadline = Date.now() + SELECTION_DEADLINE_MS
  for (;;) {
    const read = await step(meta, record, { cmd: 'eval', js: SELECTION_PROBE_JS })
    if (!read.ok) throw new Error(read.error)
    readings.push(read.data)
    const final = Date.now() >= deadline
    const judged = judgeSelection(readings, { requireChip, final })
    if (judged.verdict !== 'pending') return { verdict: judged.verdict, readings }
    await pollGap(SELECTION_POLL_MS)
  }
}

/**
 * One press at the landmark, then what it left on the page.
 *
 * `skipped` is the bridge's own hit check saying something else would take the
 * press; that is a fact about the page (reported as unreachable, with what
 * covers the point), not an error of the tour's.
 */
async function selectOnce(meta, record, landmark, { requireChip }) {
  const cleared = await step(meta, record, { cmd: 'eval', js: CLEAR_SELECTION_JS })
  if (!cleared.ok) throw new Error(cleared.error)
  const acted = await step(meta, record, { cmd: 'act', act: { kind: 'selectText', landmark } })
  if (!acted.ok) {
    if (isMissingTarget(acted.error)) return { missing: acted.error }
    throw new Error(acted.error)
  }
  if (acted.data?.skipped) return { acted, skipped: acted.data.violation?.measured ?? '（计划点被挡，没有说明）' }
  const settled = await waitForSelection(meta, record, { requireChip })
  return { acted, verdict: settled.verdict, readings: settled.readings }
}

/**
 * 选中文字 at a landmark, pressing every scroll position that has text under the
 * point until one press leaves a selection the page keeps.
 *
 * Bounded by the candidates `aimJs` found (at most five) and by `PRESS_TRIES`
 * presses on each: a state that needs luck to land is reached with a real
 * gesture, not waited on. Repeating a press is the reader's own second try, and
 * it is what makes the cell reproducible — whether one press selects depends on
 * how many presses the editor has already counted at that point, which depends on
 * the cell before it.
 */
async function selectAtLandmark(meta, record, landmark, { requireChip = false } = {}) {
  const aimed = await step(meta, record, { cmd: 'eval', js: aimJs(landmark) })
  if (!aimed.ok) throw new Error(aimed.error)
  const plan = aimed.data
  if (!plan) return { missing: '页面上没有这个地标' }
  record.aim = { scroller: plan.scroller, start: plan.start, step: plan.step, tried: plan.tried, candidates: plan.candidates }
  if (!plan.candidates.length) return { noText: true, tried: plan.tried, scroller: plan.scroller }

  const attempts = []
  record.attempts = attempts
  for (const candidate of plan.candidates.slice(0, MAX_CANDIDATES)) {
    const moved = await step(meta, record, { cmd: 'eval', js: scrollToJs(landmark, candidate.scrollTop) })
    if (!moved.ok) throw new Error(moved.error)
    if (moved.data && moved.data.top !== plan.start) record.scrollMoved = true
    for (let press = 1; press <= PRESS_TRIES; press += 1) {
      const attempt = await selectOnce(meta, record, landmark, { requireChip })
      if (attempt.missing) return { missing: attempt.missing, attempts }
      if (attempt.skipped) return { skipped: attempt.skipped, attempts }
      const last = attempt.readings.at(-1)
      const entry = {
        at: attempt.acted?.data?.at ?? candidate.at,
        text: candidate.text,
        press,
        verdict: attempt.verdict,
        reads: attempt.readings.length,
        selection: last ? { raw: last.raw, trimmed: last.trimmed, text: last.text } : null,
        chip: last?.chip ?? null
      }
      attempts.push(entry)
      if (attempt.verdict === 'chip') return { attempt: entry, attempts, chip: last.chip }
      if (attempt.verdict === 'selected') return { attempt: entry, attempts }
    }
  }
  return { attempts }
}

/** One command's time, counted in the cell it was sent for. */
async function step(meta, record, command) {
  const reply = await call(meta, command)
  record.ms += reply.ms ?? 0
  return reply
}

/** One cell's verdict: photographed, impossible (with the fact why), or broken. */
function finish(record, status, extra = {}) {
  record.status = status
  record.ok = status === 'shot'
  Object.assign(record, extra)
  return record
}

/**
 * One cell: set up, reach the state, say what happened, photograph it.
 *
 * The state is reached the reader's way — the same store actions `goto` calls and
 * real pointer input for hover and selection (`docs/plan/debug-harness.md`,
 * 「操作走读者的路」). A state that cannot be reached because the thing is not
 * there is `unreachable` with the count or selector that proves it; a state that
 * should have been reachable but was not is `error` with the bridge's own words.
 */
async function runCell(meta, entry, { audit, shotsDir, facts }) {
  const started = Date.now()
  const state = entry.state
  const noun = PLACE_NOUN[entry.kind] ?? entry.kind
  const record = {
    place: entry.shorthand,
    placeKind: entry.kind,
    label: label(entry.label),
    state: state.key,
    width: entry.width,
    height: entry.height,
    theme: entry.theme,
    ms: 0,
    status: 'error'
  }
  try {
    // A place the seed itself makes impossible: no session is started for it, so
    // the reason is written down instead of waiting for a goto that cannot work.
    if (entry.unreachableReason) return finish(record, 'unreachable', { reason: entry.unreachableReason })
    await call(meta, { cmd: 'size', w: entry.width, h: entry.height })
    await call(meta, { cmd: 'theme', theme: entry.theme })
    const place = await resolvePlaceFor(meta, entry.shorthand)
    let cellFacts = await factsFor(entry, meta, facts)
    // `quotePick` has no button of its own: it appears when the reader selects
    // text, so its cell is driven as 选中文字 followed by the chip's own check.
    const bySelection = state.kind === 'overlay' && SELECTION_OVERLAYS.has(state.overlay)
    const goto = await step(meta, record, {
      cmd: 'goto',
      place,
      ...(state.kind === 'overlay' && !bySelection ? { state: { kind: 'overlay', overlay: state.overlay } } : {})
    })
    if (!goto.ok) {
      if (state.kind === 'overlay' && !bySelection && isMissingTarget(goto.error))
        return finish(record, 'unreachable', {
          reason: overlayUnreachableReason(noun, state.overlay, goto.error)
        })
      throw new Error(goto.error)
    }
    // A cell starts from the place's own top. The cell before it may have
    // scrolled to find text, and a landmark scrolled out of view is not in the
    // snapshot at all — the next cell would then report a place without its
    // paper. One read per element, and only the ones that moved are written.
    const reset = await step(meta, record, { cmd: 'eval', js: RESET_SCROLLS_JS })
    if (!reset.ok) throw new Error(reset.error)
    if (reset.data) record.scrollReset = reset.data
    const snapshot = await step(meta, record, { cmd: 'snapshot' })
    if (!snapshot.ok) throw new Error(snapshot.error)
    // No Escape here on purpose: Esc closes the *file and manuscript views* as
    // well as popovers, so a cell that pressed it to tidy up would leave the
    // place it was sent to. Inside a place the states are ordered around each
    // other (`statesOf`), and the layers a place leaves open are closed when the
    // tour leaves that place (`closeLayers`).
    record.snapshot = snapshot.data
    if ((record.snapshot.overlays ?? []).length) record.overlaysBeforeCell = snapOverlays(record.snapshot)
    // A place that draws a file can say in its own words why it drew nothing
    // (「PDF 读不出来：文件可能已损坏」), and that line is the reason a cell needs
    // when the landmark it asks for is missing because of it.
    if (entry.kind === 'paper' || entry.kind === 'projectFile') {
      const line = await step(meta, record, { cmd: 'eval', js: FILE_ERROR_JS })
      if (!line.ok) throw new Error(line.error)
      if (line.data) cellFacts = { ...cellFacts, pageError: line.data }
    }

    // Read through `record.snapshot` rather than a captured list: a cell that
    // re-reads the snapshot must not keep answering from the old page.
    const boxesOf = (id) => (record.snapshot?.landmarks ?? []).filter((box) => box.id === id)

    // An overlay is on screen only if the snapshot agrees: either it is one of the
    // floating layers, or — for a panel that is also pinned beside the paper at
    // rest — the landmark it draws (`matrix.mjs` → `LANDMARK_OVERLAYS`).
    if (state.kind === 'overlay' && !bySelection) {
      const asLandmark = LANDMARK_OVERLAYS[state.overlay]
      const shown = asLandmark
        ? boxesOf(asLandmark).length > 0
        : (record.snapshot.overlays ?? []).includes(state.overlay)
      if (!shown)
        throw new Error(
          asLandmark
            ? `goto 报告打开了 ${state.overlay}，快照里的地标 ${asLandmark} 却是 0 个`
            : `goto 报告打开了 ${state.overlay}，快照里的浮层却是 [${(record.snapshot.overlays ?? []).join('、') || '空'}]`
        )
    }

    if (state.kind === 'hover') {
      if (boxesOf(state.landmark).length <= (state.index ?? 0))
        return finish(record, 'unreachable', { reason: rowUnreachableReason(noun, state.landmark, cellFacts) })
      const acted = await step(meta, record, {
        cmd: 'act',
        act: { kind: 'hover', landmark: state.landmark, index: state.index ?? 0 }
      })
      if (!acted.ok) {
        if (isMissingTarget(acted.error))
          return finish(record, 'unreachable', { reason: rowUnreachableReason(noun, state.landmark, cellFacts) })
        throw new Error(acted.error)
      }
      if (acted.data?.skipped)
        return finish(record, 'unreachable', {
          reason: `「${noun}」页的 ${state.landmark} 悬停不到：${acted.data.violation?.measured ?? '计划点被挡，没有说明'}`
        })
      record.at = acted.data?.at ?? null
    }

    if (state.kind === 'selectText' || bySelection) {
      const landmark = bySelection ? PLACE_STATES[entry.kind].selectText : state.landmark
      if (!landmark) return finish(record, 'unreachable', { reason: `「${noun}」页没有声明可选文字的正文地标` })
      if (!boxesOf(landmark).length)
        return finish(record, 'unreachable', {
          reason: `「${noun}」页没有可选中文字的 ${landmark} 地标：快照里 0 个${
            pageFact(cellFacts) ? `，${pageFact(cellFacts)}` : ''
          }`
        })

      // The cell before this one may have left a selection and its 「引用」chip
      // right where this cell has to double click; a press on top of them
      // selects nothing. Clearing here is setup, the same way the size and the
      // theme are, and each press clears again (`selectOnce`): the state itself
      // is reached by real pointer input.
      const cleared = await step(meta, record, { cmd: 'eval', js: CLEAR_SELECTION_JS })
      if (!cleared.ok) throw new Error(cleared.error)
      record.selectionBeforeCell = cleared.data

      // A landmark with no text node at all (a PDF page is a canvas) cannot hold
      // 选中文字: say so before pressing anything.
      const text = await step(meta, record, { cmd: 'eval', js: textNodesJs(landmark) })
      if (!text.ok) throw new Error(text.error)
      record.textNodes = text.data
      if (text.data?.textNodes === 0)
        return finish(record, 'unreachable', {
          reason: `「${noun}」页的 ${landmark} 里没有可被选中的文字节点：${text.data.roots} 个 ${landmark}，${text.data.canvases} 个 canvas，0 段文字`
        })

      const outcome = await selectAtLandmark(meta, record, landmark, { requireChip: bySelection })
      if (outcome.missing)
        return finish(record, 'unreachable', { reason: `「${noun}」页没有可选中文字的 ${landmark}：${outcome.missing}` })
      if (outcome.skipped) return finish(record, 'unreachable', { reason: `选字没有送到 ${landmark}：${outcome.skipped}` })
      if (!outcome.attempt) {
        const selected = outcome.attempts?.find((attempt) => attempt.selection?.trimmed > 0)
        if (selected)
          return finish(record, 'unreachable', {
            reason: `「${noun}」页选中了「${selected.selection.text}」（${selected.selection.trimmed} 个字），但 .quote-pick 没上屏：按了 ${outcome.attempts.length} 次，每次都等到 ${SELECTION_DEADLINE_MS}ms 也没有浮钮（选区一直在）`
          })
        const last = outcome.attempts?.at(-1)
        if (!outcome.attempts?.length)
          return finish(record, 'unreachable', {
            reason: `「${noun}」页的 ${landmark} 中心没有文字：试了 ${outcome.tried} 个滚动位置（${outcome.scroller ?? '页面本身'}），可见中心都落在没有文字的地方`
          })
        if (last?.selection?.raw > 0)
          return finish(record, 'unreachable', {
            reason: `「${noun}」页的 ${landmark} 中心双击只选中了 ${last.selection.raw} 个空白字符（去掉空白后 0 个字）：试了 ${outcome.attempts.length} 次，act 只能按地标取点`
          })
        // The press left nothing: the editor took the selection back and wrote a
        // caret instead — what it does with a press it reads as part of a
        // multi-click, and with a passage the reader dismissed. Not a broken
        // page (the words are there and selectable), so the cell says so with
        // the count instead of pretending it failed.
        return finish(record, 'unreachable', {
          reason: `「${noun}」页的 ${landmark} 双击之后选区没留在页面上（${outcome.attempts.length} 次，最后一次计划点 (${last?.at?.x ?? '?'}, ${last?.at?.y ?? '?'})，那里的文字是「${last?.text ?? '（无）'}」）：每次都是先清空选区再双击`
        })
      }

      record.selection = outcome.attempt.selection
      if (bySelection) record.chip = outcome.chip ?? null
    }

    if (state.kind === 'drag') {
      const handle = DRAG_HANDLES[state.handle]
      if (!handle) throw new Error(`不认识的拖动把手 ${state.handle}`)
      // A handle is only draggable from a page at rest: a panel an earlier cell of
      // this place opened (the reference sheet is a scrim over the window) takes
      // the press that was meant for the grip. Closing is setup, the same way the
      // size and the theme are — the state itself is still the reader's gesture.
      const closed = await closeLayers(meta)
      if (closed) {
        record.layersBeforeDrag = closed
        // Escape is also the app's way out of the file and manuscript views, so
        // the place is walked again after the layer is gone: the cell must
        // measure the place it was sent to, not a conversation.
        const back = await step(meta, record, { cmd: 'goto', place })
        if (!back.ok) throw new Error(back.error)
        const again = await step(meta, record, { cmd: 'snapshot' })
        if (!again.ok) throw new Error(again.error)
        record.snapshot = again.data
      }
      // The handle is a landmark now (`src/shared/debug.ts` → LANDMARKS), so a
      // drag has an address: the cell sends the same pointer gesture a reader
      // does and then proves something moved.
      if (!boxesOf(handle.landmark).length) {
        const present = await step(meta, record, {
          cmd: 'eval',
          js: `Boolean(document.querySelector(${JSON.stringify(handle.css)}))`
        })
        if (!present.ok) throw new Error(present.error)
        record.handleOnScreen = present.data === true
        return finish(record, 'unreachable', {
          reason: dragUnreachableReason(state.handle, record.handleOnScreen)
        })
      }
      const witnessBox = (snap) => (snap?.landmarks ?? []).find((box) => box.id === handle.witness)?.border ?? null
      const before = witnessBox(record.snapshot)
      // A pane already at its largest leaves no room to grow: a drag that way is
      // a press in place, so the handle is pulled the other way too before the
      // cell says the drag reached nothing.
      const deltas = [
        [handle.dx, handle.dy],
        [-handle.dx, -handle.dy]
      ]
      let moved = null
      for (const [dx, dy] of deltas) {
        const acted = await step(meta, record, {
          cmd: 'act',
          act: { kind: 'drag', landmark: handle.landmark, dx, dy }
        })
        if (!acted.ok) {
          if (isMissingTarget(acted.error))
            return finish(record, 'unreachable', { reason: dragUnreachableReason(state.handle, false) })
          throw new Error(acted.error)
        }
        if (acted.data?.skipped) {
          record.dragSkipped = acted.data.violation?.measured ?? null
          continue
        }
        record.at = acted.data?.at ?? null
        // The handle is dragged back after the shot (`record.dragRestore`) so the
        // next cell measures the layout the reader did not change.
        record.dragRestore = { landmark: handle.landmark, dx: -dx, dy: -dy }
        const dragged = await step(meta, record, { cmd: 'snapshot' })
        if (!dragged.ok) throw new Error(dragged.error)
        record.snapshot = dragged.data
        const after = witnessBox(record.snapshot)
        record.drag = { handle: state.handle, dx, dy, from: before, to: after }
        moved =
          before &&
          after &&
          (Math.abs(after.x - before.x) >= 2 ||
            Math.abs(after.y - before.y) >= 2 ||
            Math.abs(after.w - before.w) >= 2 ||
            Math.abs(after.h - before.h) >= 2)
        if (moved) break
      }
      if (!moved) record.dragRestore = null
      if (!moved && !record.drag)
        return finish(record, 'unreachable', {
          reason: `拖动没有送到 ${handle.css}：${record.dragSkipped ?? '计划点被挡，没有说明'}`
        })
      if (!moved) {
        // Nothing moved either way. Before calling that a failure, read the
        // handle's own range: a separator whose `aria-valuemin` equals its
        // `aria-valuemax` has no room to move in, which is a fact about the
        // window rather than a broken drag. A handle without the attributes (the
        // notebook's title bar) answers null here and keeps the failure below.
        const range = await readHandleRange(meta, record, handle.css)
        if (range) record.handleRange = range
        if (range && range.min === range.max)
          return finish(record, 'unreachable', { reason: dragEmptyRangeReason(state.handle, range) })
        return finish(record, 'error', {
          reason: `把 ${handle.css} 拖了 (${record.drag.dx}, ${record.drag.dy})，${handle.witness} 的盒子没有动：${JSON.stringify({ from: record.drag.from, to: record.drag.to })}${range ? `；把手的 aria-valuemin / aria-valuemax 是 ${range.min} / ${range.max}` : ''}`
        })
      }
    }

    // The audit's rules are 「no visible control is covered / misnamed / out of
    // line」, and an open menu or a selection chip is *supposed* to cover what is
    // under it: auditing a panel state reports the panel. 静止 and the row hovers
    // are where those rules hold, and the hovers are where the controls that only
    // appear on hover are judged at all.
    if (audit && (state.kind === 'rest' || state.kind === 'hover')) {
      const audited = await step(meta, record, { cmd: 'audit' })
      if (!audited.ok) throw new Error(audited.error)
      // The audit answers `{ place, viewport, violations }`; the report needs
      // the list, and the place it says is where the cell really was (a
      // reload that lost the place would otherwise be reported under the
      // place it was asked for).
      record.violations = audited.data?.violations ?? audited.data
      record.auditPlace = audited.data?.place ?? null
      record.auditMs = audited.ms
      record.auditOverBudget = audited.ms > BUDGET_MS.audit
    }

    const name = `${record.label}-${state.key}-${entry.width}x${entry.height}-${entry.theme}.png`
    const shot = await step(meta, record, { cmd: 'shot', path: join(shotsDir, name) })
    if (!shot.ok) throw new Error(shot.error)
    record.shot = name
    return finish(record, 'shot')
  } catch (error) {
    record.status = 'error'
    record.ok = false
    record.reason = error?.message ?? String(error)
    return record
  } finally {
    // A drag cell leaves the layout where the gesture put it. Putting the handle
    // back is not part of the measurement (its time is not charged to the cell),
    // and without it every later cell would measure a page the reader never
    // moved.
    if (record.dragRestore) {
      await call(meta, { cmd: 'act', act: { kind: 'drag', ...record.dragRestore } }).catch(() => undefined)
    }
    record.overBudget = record.status === 'shot' && record.ms > BUDGET_MS.cell
    record.wallMs = Date.now() - started
  }
}

/**
 * Close the layers a place left open, when the tour is about to leave it.
 *
 * A panel is opened by a cell and stays open — and the reference sheet is a scrim
 * over the whole window, so the next place's rail hover would press the sheet
 * instead of the rail. Escape first (the app's own way out of a menu), then the
 * layer's own 关闭 control when it is still up. Nothing here is sent inside a
 * place: those cells are ordered around each other (`statesOf`).
 */
async function closeLayers(meta) {
  const before = await call(meta, { cmd: 'snapshot' })
  if (!before.ok || !(before.data.overlays ?? []).length) return null
  const closed = { before: before.data.overlays, after: null }
  const escaped = await call(meta, { cmd: 'act', act: { kind: 'key', keys: 'Escape' } })
  if (!escaped.ok) return { ...closed, error: escaped.error }
  let after = await call(meta, { cmd: 'snapshot' })
  if (after.ok && (after.data.overlays ?? []).length) {
    const click = await call(meta, {
      cmd: 'act',
      act: { kind: 'click', landmark: 'popover', index: 0, control: '关闭' }
    })
    if (click.ok) after = await call(meta, { cmd: 'snapshot' })
  }
  closed.after = after.data?.overlays ?? []
  return closed
}

async function runShard(meta, cells, options) {
  const results = []
  for (let index = 0; index < cells.length; index += 1) {
    const entry = cells[index]
    const record = await runCell(meta, entry, options)
    results.push(record)
    const next = cells[index + 1]
    if (next && next.shorthand !== entry.shorthand) {
      const closed = await closeLayers(meta)
      if (closed) record.layersClosed = closed
    }
  }
  return results
}

/**
 * The place a shorthand names, resolved against the seed the session runs.
 * Cached per session: the data does not change while a tour runs, and reading a
 * profile with three hundred papers for each of 126 cells would cost more than
 * the queries.
 */
const placeCache = new Map()
async function resolvePlaceFor(meta, shorthand) {
  if (!placeCache.has(meta.userData)) {
    placeCache.set(meta.userData, await readSeedData(meta.userData))
  }
  return resolvePlace(parsePlace(shorthand), placeCache.get(meta.userData))
}

/** The geometry a baseline knows, as `landmark#index → rect`. */
function geometry(snapshot) {
  const boxes = new Map()
  for (const box of snapshot?.landmarks ?? []) boxes.set(`${box.id}#${box.index}`, box.border)
  return boxes
}

/** Landmarks whose box moved more than half a pixel since the baseline. */
function geometryDeltas(record, baselineRecord) {
  if (!record.snapshot || !baselineRecord?.snapshot) return []
  const before = geometry(baselineRecord.snapshot)
  const after = geometry(record.snapshot)
  const deltas = []
  for (const [key, now] of after) {
    const then = before.get(key)
    if (!then) deltas.push({ landmark: key, change: 'new' })
    else {
      const delta = {
        x: Math.round((now.x - then.x) * 10) / 10,
        y: Math.round((now.y - then.y) * 10) / 10,
        w: Math.round((now.w - then.w) * 10) / 10,
        h: Math.round((now.h - then.h) * 10) / 10
      }
      if (Object.values(delta).some((value) => Math.abs(value) > 0.5)) deltas.push({ landmark: key, ...delta })
    }
  }
  for (const key of before.keys()) if (!after.has(key)) deltas.push({ landmark: key, change: 'gone' })
  return deltas
}

/** The report a baseline run leaves, and the one `--baseline` reads. */
function baselineIndex(report) {
  const cells = new Map()
  for (const record of report?.cells ?? []) cells.set(cellId(record), record)
  return cells
}

async function compareWithBaseline(cells, baselineDir, currentDir) {
  const report = JSON.parse(await readFile(join(baselineDir, 'report.json'), 'utf8'))
  const before = baselineIndex(report)
  const method = await diffMethod()
  const geometryChanges = []
  const screenshotChanges = []
  for (const record of cells) {
    const previous = before.get(cellId(record))
    if (!previous) {
      geometryChanges.push({ cell: cellId(record), landmark: '（基线里没有这一格）', change: 'new' })
      continue
    }
    for (const delta of geometryDeltas(record, previous)) geometryChanges.push({ cell: cellId(record), ...delta })
    if (record.shot && previous.shot) {
      try {
        const diff = await diffScreenshots(
          join(baselineDir, 'shots', previous.shot),
          join(currentDir, 'shots', record.shot)
        )
        if (diff.ratio > 0.005)
          screenshotChanges.push({ cell: cellId(record), shot: record.shot, ratio: diff.ratio, method: diff.method, sizeChanged: diff.sizeChanged })
      } catch (error) {
        screenshotChanges.push({ cell: cellId(record), shot: record.shot, error: error?.message ?? String(error) })
      }
    }
  }
  for (const key of before.keys()) if (!cells.some((record) => cellId(record) === key)) geometryChanges.push({ cell: key, landmark: '（这次没有这一格）', change: 'gone' })
  return { geometryChanges, screenshotChanges, method, baseline: baselineDir }
}

/**
 * A violation's cells, with the list cut after a few.
 *
 * With states in the grid the same violation is measured in hundreds of cells,
 * and a table row that runs to a thousand cells is how the report stops being
 * read. The count is always the whole truth; the names are the first few.
 */
const cellList = (cells, limit = 6) =>
  cells.length > limit ? `${cells.slice(0, limit).join('、')} …共 ${cells.length} 格` : cells.join('、')

const table = (headers, rows) =>
  [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')

/** The report's prose half: what was covered, and only what changed since a baseline. */
export function tourMarkdown(report) {
  // `runTour` always writes it; a report without it is from before the grid
  // was enumerated, and printing 0/0 would read as full coverage.
  const coverage = report.coverage
  if (!coverage) throw new Error('导览报告缺少 coverage：这份 report.json 不是按格子枚举的导览写的')
  const lines = [
    `# 导览报告`,
    '',
    `- 种子：${report.seed}`,
    `- 网格：${report.widths.join(' × ')} 宽，${report.themes.join(' / ')} 主题，状态 ${STATE_FAMILIES.join('、')}`,
    `- 格子：${coverage.total}（拍到 ${coverage.shot}，到不了 ${coverage.unreachable}，失败 ${coverage.error}，没有原因 ${coverage.missing.length}）`,
    `- 失败的格子有原因（错误原文），所以不影响退出码；退出码只看「没有原因」是不是 0。`,
    `- 覆盖率：${percent(coverage.coverage)}（有原因或拍到的比例 ${percent(coverage.accounted)}）`,
    `- 用时：${report.totalMs}ms，预算 ${report.budgetMs}ms${report.overBudget ? '，**超预算**' : ''}`,
    `- 会话：${report.sessions.join('、')}`,
    `- 截图：${report.out}/shots`,
    `- 截图比较方式：${report.diffMethod === 'pixels' ? 'pngjs + pixelmatch，按像素' : '没有 pngjs/pixelmatch，按文件字节，只区分相同与不同'}`,
    ''
  ]

  lines.push('## 覆盖率', '')
  lines.push(
    table(
      ['状态', '应有', '拍到', '到不了', '失败', '拍到比例'],
      coverage.byState.map((row) => [
        row.family,
        row.total,
        row.shot,
        row.unreachable,
        row.error,
        percent(row.total ? row.shot / row.total : 0)
      ])
    ),
    ''
  )

  // Every cell that could not be photographed, with the fact that stopped it.
  // Grouped by reason: one reason shared by 240 drag cells is one line, not 240.
  const unreachable = report.cells.filter((cell) => cell.status === 'unreachable')
  lines.push('## 到不了的格子', '')
  if (!unreachable.length) lines.push('没有。', '')
  else {
    const groups = new Map()
    for (const cell of unreachable) {
      const reason = cell.reason ?? '（没有原因）'
      const list = groups.get(reason) ?? []
      list.push(cellId(cell))
      groups.set(reason, list)
    }
    for (const [reason, cells] of [...groups].sort((a, b) => b[1].length - a[1].length))
      lines.push(`### ${reason}`, '', `共 ${cells.length} 格：`, table(['格'], cells.map((cell) => [cell])), '')
  }

  // The one section the run cannot pass with: a cell nobody photographed and
  // nobody explained. Its presence is what makes the tour exit non-zero.
  lines.push('## 没有原因的格子', '')
  if (!coverage.missing.length) lines.push('没有：每一格都拍到了，或给出了原因。', '')
  else {
    lines.push('**这些格子既没拍到也没给原因，导览失败。**', '')
    lines.push(table(['格', '为什么算漏了'], coverage.missing.map((cell) => [cell.id, cell.why])), '')
  }

  const failed = report.cells.filter((cell) => cell.status === 'error')
  if (failed.length) {
    lines.push(
      '## 失败的格子',
      '',
      table(['格', '错误'], failed.map((cell) => [cellId(cell), cell.reason ?? cell.error ?? ''])),
      ''
    )
  }

  if (report.audit) {
    const withViolations = report.cells.filter((cell) => cell.violations?.length)
    lines.push('## 审计违例', '')
    if (!withViolations.length) lines.push('没有违例。', '')
    else {
      // Per place, then one line per problem: the same violation measured the
      // same way in six cells is one problem that happens six times, and a table
      // that repeats it six times is how the report stops being read.
      // Per place as the audit itself named it (`manuscript`, `library`): the
      // cell's label says which manuscript, the place says what kind of page it
      // was, and the reader of the report wants the second one first.
      const places = new Map()
      for (const cell of withViolations) {
        for (const violation of cell.violations) {
          const key = violation.place ?? cell.placeKind ?? cell.place
          const list = places.get(key) ?? []
          list.push({ cell: cellId(cell), ok: true, data: [violation] })
          places.set(key, list)
        }
      }
      for (const [place, entries] of places) {
        const violations = violationsTable(entries)
        lines.push(
          `### ${place}（${violations.length} 处）`,
          '',
          table(
            ['检查', '目标', '格', '实测', '期望'],
            violations.map((violation) => [
              violation.check,
              violation.target,
              cellList(violation.cells),
              violation.measured,
              violation.expected
            ])
          ),
          ''
        )
      }
    }
  }

  if (report.comparison) {
    const { geometryChanges, screenshotChanges } = report.comparison
    lines.push('## 和基线的差', '')
    lines.push(geometryChanges.length ? table(['格', '地标', 'x', 'y', 'w', 'h'], geometryChanges.map((row) => [row.cell, row.landmark, row.x ?? '', row.y ?? '', row.w ?? '', row.h ?? row.change ?? ''])) : '几何没有变化。', '')
    lines.push('')
    lines.push(
      screenshotChanges.length
        ? table(
            ['格', '截图', '差异', '方式'],
            screenshotChanges.map((row) => [row.cell, row.shot, row.error ?? `${((row.ratio ?? 0) * 100).toFixed(2)}%`, row.method ?? ''])
          )
        : '没有截图超过 0.5%。',
      ''
    )
  }

  const slow = report.cells.filter((cell) => cell.overBudget)
  if (slow.length)
    lines.push('## 超过单格预算的格子', '', table(['格', '用时 ms'], slow.map((cell) => [cellId(cell), cell.ms])), '')
  return lines.join('\n')
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

export async function runTour(flags) {
  const seed = typeof flags.seed === 'string' ? flags.seed : 'tour'
  const audit = flags.audit === true
  const out = resolve(typeof flags.out === 'string' ? flags.out : join(DEFAULT_OUT, stamp()))
  const shotsDir = join(out, 'shots')
  const shards = Math.max(2, Math.min(SHARD_LIMIT, Number(flags.shards) || SHARD_LIMIT))
  const started = Date.now()
  await mkdir(shotsDir, { recursive: true })
  ensureBuild({ quiet: true })

  const metas = []
  try {
    // Two to four sessions, started together: a cold launch each, overlapped.
    const boots = await Promise.all(
      Array.from({ length: shards }, () => startSession({ seed, width: WIDTHS[1], theme: THEMES[0], build: false, budgetMs: BUDGET_MS.start }))
    )
    metas.push(...boots)
    const data = await readSeedData(metas[0].userData)
    const places = await tourPlaces(data)
    // The grid is enumerated from the declarations before anything runs, so a
    // place or state nobody can reach still has a cell to report.
    const cells = enumerateCells(places, { widths: WIDTHS, themes: THEMES, height: VIEWPORT_HEIGHT })
    const facts = seedFacts(data)
    const slices = shardCells(cells, metas.length)
    const results = await Promise.all(
      slices.map((slice, index) =>
        runShard(metas[index], slice, { audit, shotsDir, facts })
      )
    )
    const flat = results.flat()
    const totalMs = Date.now() - started
    const coverage = summarizeCoverage(cells, flat)
    const report = {
      at: new Date().toISOString(),
      seed,
      out,
      sessions: metas.map((meta) => meta.id),
      widths: [...WIDTHS],
      themes: [...THEMES],
      states: [...STATE_FAMILIES],
      budgetMs: BUDGET_MS.tour,
      totalMs,
      overBudget: totalMs > BUDGET_MS.tour,
      audit,
      diffMethod: await diffMethod(),
      coverage,
      cells: flat
    }
    if (typeof flags.baseline === 'string') {
      report.comparison = await compareWithBaseline(flat, resolve(flags.baseline), out)
      report.diffMethod = report.comparison.method
    }
    await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 2))
    await writeFile(join(out, 'report.md'), `${tourMarkdown(report)}\n`)
    // The exit code is the plan's own invariant, and only that one: no cell may
    // be skipped in silence (`docs/plan/debug-harness.md`: 「到不了的格子必须列出
    // 原因，不许悄悄跳过」). A cell that failed has a reason — the error — so it
    // does not flip the code; the report names all of them, and `failed` in the
    // summary is how a caller who wants that to be fatal finds it.
    const ok = coverage.missing.length === 0
    return {
      ok,
      data: {
        out,
        report: join(out, 'report.json'),
        markdown: join(out, 'report.md'),
        cells: coverage.total,
        shot: coverage.shot,
        unreachable: coverage.unreachable,
        failed: coverage.error,
        missing: coverage.missing,
        coverage: percent(coverage.coverage),
        accounted: percent(coverage.accounted),
        byState: coverage.byState,
        violations: flat.reduce((sum, cell) => sum + (cell.violations?.length ?? 0), 0),
        totalMs,
        budgetMs: BUDGET_MS.tour,
        sessions: report.sessions
      },
      ms: totalMs,
      overBudget: report.overBudget
    }
  } finally {
    if (flags.keep !== true) for (const meta of metas) await stopSession(meta).catch(() => undefined)
  }
}
