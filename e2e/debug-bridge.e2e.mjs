import assert from 'node:assert/strict'
import test from 'node:test'
import { launchApp } from './harness.mjs'
import { seedTour, TOUR } from './tourFixtures.mjs'
import { BUDGET_MS, LANDMARKS, PLACE_TABLE, VIEWPORT_HEIGHT } from '../src/shared/debug.ts'

/**
 * The debug bridge against the real app (`window.__asideDebug`).
 *
 * This is the test that keeps the bridge 全 and 准 in the sense the plan means:
 *
 * - every place in `docs/model.md` §四 is reached through `goto`, and the
 *   snapshot it then takes is compared with `PLACE_TABLE` — the document's table
 *   as data — column by column;
 * - `settle()` really is the page being still: one snapshot right after it and
 *   one a second later are the same (the plan's self-proof, 「静止判定要自证」);
 * - one cell (goto + settle + snapshot) fits the budget in `BUDGET_MS.cell`, so
 *   the harness is fast enough to be used instead of ad-hoc waiting;
 * - every landmark in `LANDMARKS` shows up in some snapshot, so no id in the
 *   contract is a decoration.
 *
 * The fixture is the tour's (`seedTour`): a paper library in every state, three
 * manuscripts, four conversations with branches, notes, and a parsing paper that
 * never finishes — the last of which is the reason `settle` must not count a
 * paper pipeline as work the interface is waiting for.
 */

const WIDTH = 1280
const VIEWPORT = { width: WIDTH, height: VIEWPORT_HEIGHT }

/**
 * The reverse self-proofs, one per guard this file makes (`ASIDE_BRIDGE_NEGATIVE`).
 *
 * - `landmark` renames the rail's `data-landmark` before the walk. The table's
 *   columns still agree — where the window is does not live in a landmark id —
 *   but the walk's own coverage assertion must go red and name `rail`.
 *   Otherwise 「every id in the contract is on screen somewhere in this walk」
 *   is a claim nothing checks.
 * - `late` starts a 300ms move *after* `settle()` said the page was still, so
 *   the snapshot taken a second later has to disagree: 「settle 之后两次快照必须
 *   相同」 goes red. A `settle` that returned while the page was still moving
 *   looks exactly like a still page without this.
 */
const NEGATIVE = process.env.ASIDE_BRIDGE_NEGATIVE

/** The injection, named in the failure of the guard it is aimed at. */
const negativeNote = (what) =>
  NEGATIVE ? `（注入 ASIDE_BRIDGE_NEGATIVE=${NEGATIVE}：${what}）` : ''

/** One cell of the walk: the place to reach and how the table names it. */
const CELLS = [
  { label: '对话', place: { kind: 'conversation', sessionId: TOUR.session.long } },
  {
    label: '项目文件',
    place: { kind: 'projectFile', sessionId: TOUR.session.project, path: TOUR.readingFile }
  },
  { label: '论文库', place: { kind: 'library' } },
  { label: '论文', place: { kind: 'paper', paperId: TOUR.paperId } },
  { label: '文稿列表', place: { kind: 'manuscripts' } },
  {
    label: '文稿',
    place: { kind: 'manuscript', projectId: TOUR.projectId, folder: TOUR.manuscript }
  },
  { label: '笔记（本对话）', place: { kind: 'notes', scope: 'session' } },
  { label: '笔记（全部）', place: { kind: 'notes', scope: 'all' } }
]

/**
 * 设置 opens over whatever place is current, and 右栏 is 不变 in the table — so
 * the cells below start from a conversation with the notebook closed, which is
 * the state 右栏 关闭 in the table describes.
 */
const SETTINGS_CELLS = [
  { label: '设置·模型预设', place: { kind: 'settings', tab: '模型预设' } },
  { label: '设置·供应商', place: { kind: 'settings', tab: '供应商' } },
  { label: '设置·指令', place: { kind: 'settings', tab: '指令' } },
  { label: '设置·阅读', place: { kind: 'settings', tab: '阅读' } },
  { label: '设置·用量', place: { kind: 'settings', tab: '用量' } },
  { label: '设置·数据', place: { kind: 'settings', tab: '数据' } }
]

/**
 * `goto` + `snapshot`, timed as one cell; nothing else runs in the page.
 *
 * The split is part of the report because a cell over budget has to say where
 * the time went: the store work and the place's own first paint (`setup`),
 * `settle`'s wait (`settleMs`, the result's own clock), and the snapshot. A
 * cell that is slow because the page is loading something real must be told
 * apart from one that is slow because the bridge scans too much.
 */
async function visit(page, place, state) {
  return page.evaluate(
    async ({ place: target, state: ui }) => {
      const bridge = window.__asideDebug
      const started = performance.now()
      const settle = await bridge.goto(target, ui)
      const afterGoto = performance.now()
      const snapshot = bridge.snapshot()
      const ended = performance.now()
      return {
        ms: ended - started,
        gotoMs: afterGoto - started,
        settleMs: settle.waitedMs,
        setupMs: afterGoto - started - settle.waitedMs,
        snapshotMs: ended - afterGoto,
        settle,
        snapshot
      }
    },
    { place, state: state ?? null }
  )
}

/**
 * `ASIDE_BRIDGE_NEGATIVE=late`: the page moves for 300ms *after* `settle()`
 * said it was still, so the snapshot one second later has to disagree.
 *
 * The animation is read back (`getAnimations()`), because an injection that did
 * not run would leave the guard green and prove nothing. The rail is the target
 * — it is on screen in every cell — and `transform` rather than a layout
 * property, so moving it cannot reflow the place the cell just measured.
 */
async function lateMove(page) {
  const injected = await page.evaluate(() => {
    const rail = document.querySelector('[data-landmark="rail"]')
    if (!rail) return null
    const next =
      rail.style.transform === 'translateX(40px)' ? 'translateX(0px)' : 'translateX(40px)'
    rail.style.transition = 'transform 300ms linear'
    rail.style.transform = next
    // Reading the computed value pushes the change through style recalc, which
    // is when the transition comes into being and not one frame later.
    getComputedStyle(rail).transform
    return { to: next, running: document.getAnimations().length }
  })
  assert.ok(
    injected && injected.running > 0,
    `ASIDE_BRIDGE_NEGATIVE=late 没有生效：settle 之后没有运行中的动画（${JSON.stringify(injected)}），这一跑不能算自证`
  )
  return injected
}

/**
 * `quietAt` as one readable cell: each signal `waitedFor` names and the ms it
 * went quiet at, largest first. This is the column that says *what* a slow cell
 * waited for, not just that it waited.
 */
function quietText(settle) {
  const entries = Object.entries(settle.quietAt ?? {}).sort((a, b) => b[1] - a[1])
  if (!entries.length) return '—'
  return entries.map(([signal, ms]) => `${signal} ${Math.round(ms)}`).join(' · ')
}

/** One row of the timing table: the cell, its split, and when settle went quiet. */
function timingRow(cell, visit) {
  return {
    label: cell.label,
    ms: visit.ms,
    setupMs: visit.setupMs,
    settleMs: visit.settleMs,
    snapshotMs: visit.snapshotMs,
    frames: visit.settle.frames,
    quietAt: quietText(visit.settle),
    pending: visit.settle.pending.join('+')
  }
}

/** The table the test prints at the end (and the one a failure's log shows). */
function timingTable(rows) {
  const header = ['地方', '合计 ms', '准备 ms', 'settle ms', '快照 ms', '帧', 'quietAt（ms）', '仍不静止']
  const body = rows.map((row) => [
    row.label,
    Math.round(row.ms),
    Math.round(row.setupMs),
    Math.round(row.settleMs),
    row.snapshotMs.toFixed(1),
    row.frames,
    row.quietAt,
    row.pending || ''
  ])
  const widths = header.map((title, column) =>
    Math.max(title.length, ...body.map((line) => String(line[column]).length))
  )
  const line = (cells) => `  ${cells.map((cell, column) => String(cell).padEnd(widths[column], ' ')).join('  ')}`
  return [line(header), ...body.map(line)].join('\n')
}

/** The columns of the model's table, as the snapshot has to answer them. */
function assertRow(label, snapshot, kind) {
  const row = PLACE_TABLE[kind]
  assert.equal(snapshot.place, kind, `${label}：快照里的地方是 ${snapshot.place}，表里是 ${kind}`)

  // 右栏: the table names the conversation the right column belongs to, or the
  // state it is in. What the column draws is the reader's own choice (a file
  // opened beside a conversation keeps it), so the owner is what is compared.
  switch (row.right) {
    case 'branches-or-closed':
      if (snapshot.rightPane.open) assert.equal(snapshot.rightPane.layer, 'branches', label)
      break
    case 'plain':
      assert.equal(snapshot.session?.owner, 'plain', `${label}：右栏不是那段普通对话`)
      break
    case 'paper':
      assert.equal(snapshot.session?.owner, 'paper', `${label}：右栏不是论文的对话`)
      break
    case 'manuscript':
      assert.equal(snapshot.session?.owner, 'manuscript', `${label}：右栏不是文稿的对话`)
      break
    case 'closed':
      assert.equal(snapshot.rightPane.open, false, `${label}：右栏应该是关闭的`)
      break
    case 'none':
      assert.equal(snapshot.rightPane.open, false, `${label}：设置下面不该有右栏`)
      break
    case 'unchanged':
      break
  }

  // 左栏选中: exactly one solid selection, and it is the one the table names.
  if (row.railSelected === 'unchanged') {
    assert.ok(
      snapshot.railSelected.length <= 1,
      `${label}：左栏选中不变时不该多出一处（${snapshot.railSelected.join('、')}）`
    )
  } else {
    assert.deepEqual(
      snapshot.railSelected,
      [row.railSelected],
      `${label}：左栏选中应该是 ${row.railSelected}，实际是 ${snapshot.railSelected.join('、')}`
    )
  }
}

/** Everything a snapshot says except the three fields the plan lets drift. */
function stable(snapshot) {
  const copy = structuredClone(snapshot)
  delete copy.at
  delete copy.perf
  delete copy.errors
  // A rail row prints a relative stamp (「3 分钟前」), which is data meant to
  // follow the clock: the self-proof is about the layout and the state, not
  // about a label that has an honest reason to change during the second.
  for (const landmark of copy.landmarks) delete landmark.name
  return copy
}

test('调试桥：每个地方都走到表里的那一行', { timeout: 240_000 }, async (t) => {
  // Real motion: this file walks every place and audits it; the page keeps the
  // reader's speed so what it snapshots is what the reader sees.
  const app = await launchApp({ seed: seedTour, label: 'debug-bridge', motion: 'real' })
  t.after(() => app.close())
  const page = app.page

  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
  await page.setViewportSize(VIEWPORT)
  await page.waitForFunction(
    ({ width, height }) => window.innerWidth === width && window.innerHeight === height,
    VIEWPORT,
    { timeout: 10_000 }
  )

  if (NEGATIVE === 'landmark') {
    // The rail is mounted once for the whole run, so React does not put the
    // attribute back underneath the injection between two cells.
    const left = await page.evaluate(() => {
      const rail = document.querySelector('[data-landmark="rail"]')
      if (!rail) return -1
      rail.dataset.landmark = 'rail-renamed'
      return document.querySelectorAll('[data-landmark="rail"]').length
    })
    assert.equal(
      left,
      0,
      `ASIDE_BRIDGE_NEGATIVE=landmark 没有生效：页上还有 ${left} 个 data-landmark="rail"，这一跑不能算自证`
    )
  }

  // A warm-up cell, discarded: the first goto pays for a cold renderer (fonts,
  // the editor chunk), and the budget is about a session already in use.
  const warm = await visit(page, CELLS[0].place)
  assert.ok(warm.settle.ok, `预热：settle 没有静止（${warm.settle.pending.join('、')}）`)

  const timings = []
  const seen = new Map()

  async function run(cell) {
    const result = await visit(page, cell.place)
    const { ms, settle, snapshot } = result
    const kind = cell.place.kind
    timings.push(timingRow(cell, result))
    assert.ok(
      settle.ok,
      `${cell.label}：settle 超时，仍不静止的是 ${settle.pending.join('、')}（started busy: ${settle.waitedFor.join('、') || '无'}）`
    )
    assertRow(cell.label, snapshot, kind)
    for (const landmark of snapshot.landmarks) seen.set(landmark.id, cell.label)

    // A cell is one command in a live session (docs/plan/debug-harness.md 「快」).
    assert.ok(
      ms <= BUDGET_MS.cell,
      `${cell.label}：goto + settle + snapshot 用了 ${Math.round(ms)}ms，预算 ${BUDGET_MS.cell}ms\n${timingTable([timingRow(cell, result)])}`
    )

    // settle-self-proof: 1 秒后再拍一次，除了时间和计数，两次快照必须相同。
    // 这是本文件里唯一允许的固定等待：它测的就是「一秒钟以后界面还是不是同一个」。
    if (NEGATIVE === 'late') await lateMove(page)
    await new Promise((resolve) => setTimeout(resolve, 1000)) // settle-self-proof
    const later = await page.evaluate(() => window.__asideDebug.snapshot())
    assert.deepEqual(
      stable(later),
      stable(snapshot),
      `${cell.label}：settle 之后一秒，快照变了——静止判定有漏洞${negativeNote('settle 之后注入 300ms 的 transition')}`
    )
  }

  for (const cell of CELLS) await run(cell)

  // Between the two halves: back to a plain conversation. `goto` folds the layers
  // over the place (the notebook here, the settings sheet later) the way their
  // own controls would, so the place it names is the place the snapshot says.
  await run({ label: '对话（设置前）', place: { kind: 'conversation', sessionId: TOUR.session.project } })

  for (const cell of SETTINGS_CELLS) await run(cell)

  // 跳转刻度: the marks are a reading aid, not furniture — they appear while the
  // reader scrolls and stand down one idle stretch later, so at rest they are
  // gone by design. A snapshot taken while the pane moves is where they live.
  await visit(page, { kind: 'conversation', sessionId: TOUR.session.long })
  await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2)
  await page.mouse.wheel(0, -240)
  // The marks are revealed by the scroll event and fade in behind it: on screen
  // means painted, not merely marked shown.
  await page.waitForFunction(
    () => {
      const rail = document.querySelector('.jump-rail')
      return Boolean(rail) && Number(getComputedStyle(rail).opacity) > 0.5
    },
    undefined,
    { timeout: 10_000 }
  )
  const scrolling = await page.evaluate(() => window.__asideDebug.snapshot())
  assert.ok(
    scrolling.landmarks.some((landmark) => landmark.id === 'jump-rail'),
    '跳转刻度：滚动时没有出现在快照里'
  )
  for (const landmark of scrolling.landmarks) seen.set(landmark.id, '对话·滚动中')

  // The branch column is the right column's third layer: the same surface lists
  // the conversation's branches when nothing is focused.
  const branchCell = await visit(page, {
    kind: 'conversation',
    sessionId: TOUR.session.branch,
    branches: true
  })
  assert.ok(branchCell.settle.ok, '分支栏：settle 没有静止')
  assert.ok(
    branchCell.snapshot.overlays.includes('branchColumn'),
    '分支栏：快照里没有 branchColumn'
  )
  for (const landmark of branchCell.snapshot.landmarks) seen.set(landmark.id, '分支栏')

  // 全部分支: the tree hangs off the conversation layer's head, so the manuscript
  // (whose right column is the conversation) is where it is reachable.
  await visit(page, {
    kind: 'manuscript',
    projectId: TOUR.projectId,
    folder: TOUR.manuscript
  })
  await page.locator('.tree-btn').click({ timeout: 10_000 })
  const tree = await page.evaluate(async () => ({
    settle: await window.__asideDebug.settle(),
    snapshot: window.__asideDebug.snapshot()
  }))
  assert.ok(tree.settle.ok, '分支树：settle 没有静止')
  assert.ok(
    tree.snapshot.landmarks.some((landmark) => landmark.id === 'popover'),
    '分支树：打开的菜单没有算进地标（popover）'
  )
  for (const landmark of tree.snapshot.landmarks) seen.set(landmark.id, '分支树')
  await page.keyboard.press('Escape')

  // 引用: the chip after a real selection. The bridge does not send pointer
  // input (that is `planAct`, the next task), so the drag is the test's own —
  // a real one, because a range set from script is not a selection the file
  // view can resolve back to the source text.
  await visit(page, {
    kind: 'projectFile',
    sessionId: TOUR.session.project,
    path: TOUR.readingFile
  })
  const paragraph = page.locator('.file-sheet p', { hasText: '未知数多于方程' }).first()
  await paragraph.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.__asideDebug.settle())
  const box = await paragraph.boundingBox()
  assert.ok(box, '引用：找不到可以选中的那一段')
  const y = box.y + Math.min(10, box.height / 2)
  await page.mouse.move(box.x + 6, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 8, y + 1, { steps: 16 })
  await page.mouse.up()
  const chip = await page.evaluate(async () => {
    await window.__asideDebug.settle()
    return window.__asideDebug.snapshot()
  })
  assert.ok(
    chip.landmarks.some((landmark) => landmark.id === 'quote-pick'),
    '引用：选中文字后没有出现「引用」浮钮'
  )
  for (const landmark of chip.landmarks) seen.set(landmark.id, '引用')

  // 全: every id in the contract is on screen somewhere in this walk.
  const missing = Object.keys(LANDMARKS).filter((id) => !seen.has(id))
  assert.deepEqual(
    missing,
    [],
    `这些地标一次都没有出现在快照里：${missing.join('、')}${negativeNote('把左栏的 data-landmark 改名')}`
  )

  // The timings, for the delivery report (docs/plan/debug-harness.md S1). The
  // split stays in the output: a cell over budget has to say what the time was.
  console.log(
    `每个地方用时（1280 宽，预算 ${BUDGET_MS.cell}ms）：\n${timingTable(timings)}`
  )
  console.log(`地标覆盖：${seen.size} / ${Object.keys(LANDMARKS).length}`)
})
