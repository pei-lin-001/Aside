import assert from 'node:assert/strict'
import test from 'node:test'
import { launchApp } from './harness.mjs'
// The `KNOWN` rule and the witness comparison are the same rule; importing it
// from its own module (not the `./harness.mjs` re-export) keeps one copy.
import { isKnownViolation, targetStructure, unexpectedViolations } from '../scripts/debug/harnessHelpers.mjs'
import { seedTour, TOUR } from './tourFixtures.mjs'
import { BUDGET_MS, VIEWPORT_HEIGHT } from '../src/shared/debug.ts'

/**
 * 审计是准的：注入一个已知缺陷，`audit()` 必须只报出那一项检查、那一个目标；
 * 取回缺陷之后必须回到干净。这是 `docs/plan/debug-harness.md` 的判据 2
 * （「准」），也是每条检查被合并的前提。
 *
 * The clean half is the other side of the same proof: on the tour seed the six
 * places the reader reaches most report no violation except a frozen, explicit
 * list of real product problems (`KNOWN`). Nothing in `KNOWN` is fixed here —
 * the plan freezes product changes and has the lead decide each one; this test
 * keeps the audit honest in the meantime instead of loosening a check.
 *
 * `KNOWN.target` is a structure, not a prefix: `isKnownViolation`
 * (`scripts/debug/harnessHelpers.mjs`) compares the address with each step's
 * label removed (`rail-row[1] › button`), so one entry excuses exactly one row —
 * not every row under the same landmark, and not a row whose index grew a digit.
 * The label is not in the entry because a rail row's label carries a relative
 * stamp: minutes later, on a slow machine, the entry would name a string that no
 * longer exists.
 *
 * `U18`–`U20` are `docs/plan/ui-review-2026-12-02.md`'s entries for the three
 * product problems behind these targets. Every target below was measured on the
 * tour seed at 1280×800 (`out-e2e-main` after the seed's 综述 project gained its
 * own conversation: 49 distinct addresses, 50 violations across the six places —
 * the citation card and the attachment row share one). None of them is an audit
 * false positive.
 *
 * 综述's own conversation put a row inside that project's group, above the loose
 * one: the loose conversation moved from `rail-row[3]` to `rail-row[4]`, and the
 * project's rows kept their indices. `rail-row[3]` therefore names a different
 * row than it used to — the new one, carrying the same native `title` — so no
 * entry was renumbered and the list grew by one entry per place.
 */
const WIDTH = 1280
const VIEWPORT = { width: WIDTH, height: VIEWPORT_HEIGHT }

const PLACES = [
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
  }
]

/**
 * 真实的产品问题，冻结期间只登记（docs/plan/debug-harness.md「不做」）。
 * `target` 是结构地址，不带「…」里的标签文字；每一条都写明为什么它不是
 * 审计的误报，并指出 docs/plan/ui-review-2026-12-02.md 里的 U 编号。
 */
const KNOWN = [
  {
    place: 'conversation',
    check: 'overflow',
    target: 'text-col',
    reason: 'U19：消息的悬停操作行（.msg-acts）向右超出正文列 4px'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'rail-project › button',
    reason: 'U18：项目行按钮的原生 title 是磁盘路径'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'rail-row › button',
    reason: 'U18：对话行用原生 title 做悬停名，不是 data-name'
  },
  { place: 'conversation', check: 'name', target: 'rail-row[1] › button', reason: 'U18：对话行原生 title，第 1 行' },
  { place: 'conversation', check: 'name', target: 'rail-row[2] › button', reason: 'U18：对话行原生 title，第 2 行' },
  { place: 'conversation', check: 'name', target: 'rail-row[3] › button', reason: 'U18：对话行原生 title，第 3 行' },
  { place: 'conversation', check: 'name', target: 'rail-row[4] › button', reason: 'U18：对话行原生 title，第 4 行' },
  {
    place: 'conversation',
    check: 'name',
    target: 'msg-row[6] › button',
    reason: 'U18：消息里引用文件的按钮用原生 title 做悬停名（引文卡片与附件行各一处）'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'msg-row[8] › button[aria-label="实验设置.md"]',
    reason: 'U18：附件芯片用原生 title 做悬停名'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'msg-row[8] › button[aria-label="补充材料.txt"]',
    reason: 'U18：附件芯片的原生 title，第二个附件'
  },
  { place: 'projectFile', check: 'name', target: 'rail-project › button', reason: 'U18：项目行原生 title' },
  { place: 'projectFile', check: 'name', target: 'rail-row › button', reason: 'U18：对话行原生 title' },
  { place: 'projectFile', check: 'name', target: 'rail-row[1] › button', reason: 'U18：对话行原生 title，第 1 行' },
  { place: 'projectFile', check: 'name', target: 'rail-row[2] › button', reason: 'U18：对话行原生 title，第 2 行' },
  { place: 'projectFile', check: 'name', target: 'rail-row[3] › button', reason: 'U18：对话行原生 title，第 3 行' },
  { place: 'projectFile', check: 'name', target: 'rail-row[4] › button', reason: 'U18：对话行原生 title，第 4 行' },
  { place: 'projectFile', check: 'name', target: 'page-head › span', reason: 'U18：文件页头的目录按钮用原生 title' },
  { place: 'projectFile', check: 'name', target: 'page-title › h1', reason: 'U18：文件名标题用原生 title' },
  { place: 'projectFile', check: 'name', target: 'right-head › span', reason: 'U18：右栏头的名字用原生 title' },
  { place: 'library', check: 'name', target: 'rail-project › button', reason: 'U18：项目行原生 title' },
  { place: 'library', check: 'name', target: 'rail-row › button', reason: 'U18：对话行原生 title' },
  { place: 'library', check: 'name', target: 'rail-row[1] › button', reason: 'U18：对话行原生 title，第 1 行' },
  { place: 'library', check: 'name', target: 'rail-row[2] › button', reason: 'U18：对话行原生 title，第 2 行' },
  { place: 'library', check: 'name', target: 'rail-row[3] › button', reason: 'U18：对话行原生 title，第 3 行' },
  { place: 'library', check: 'name', target: 'rail-row[4] › button', reason: 'U18：对话行原生 title，第 4 行' },
  { place: 'paper', check: 'name', target: 'rail-row › button', reason: 'U18：对话行原生 title' },
  { place: 'paper', check: 'name', target: 'rail-row[1] › button', reason: 'U18：对话行原生 title，第 1 行' },
  { place: 'paper', check: 'name', target: 'rail-row[2] › button', reason: 'U18：对话行原生 title，第 2 行' },
  { place: 'paper', check: 'name', target: 'rail-row[3] › button', reason: 'U18：对话行原生 title，第 3 行' },
  { place: 'paper', check: 'name', target: 'rail-row[4] › button', reason: 'U18：对话行原生 title，第 4 行' },
  { place: 'paper', check: 'name', target: 'page-title › h1', reason: 'U18：论文标题用原生 title' },
  { place: 'paper', check: 'name', target: 'right-head › span', reason: 'U18：右栏头的名字用原生 title' },
  { place: 'manuscripts', check: 'name', target: 'rail-project › button', reason: 'U18：项目行原生 title' },
  { place: 'manuscripts', check: 'name', target: 'rail-row › button', reason: 'U18：对话行原生 title' },
  { place: 'manuscripts', check: 'name', target: 'rail-row[1] › button', reason: 'U18：对话行原生 title，第 1 行' },
  { place: 'manuscripts', check: 'name', target: 'rail-row[2] › button', reason: 'U18：对话行原生 title，第 2 行' },
  { place: 'manuscripts', check: 'name', target: 'rail-row[3] › button', reason: 'U18：对话行原生 title，第 3 行' },
  { place: 'manuscripts', check: 'name', target: 'rail-row[4] › button', reason: 'U18：对话行原生 title，第 4 行' },
  {
    place: 'manuscript',
    check: 'alignment',
    target: 'page-title',
    reason: 'U20：文稿页头标题在返回箭头之后，比工具条与纸上文字（sheet-text）右 38px'
  },
  { place: 'manuscript', check: 'name', target: 'rail-project › button', reason: 'U18：项目行原生 title' },
  { place: 'manuscript', check: 'name', target: 'rail-row › button', reason: 'U18：对话行原生 title' },
  { place: 'manuscript', check: 'name', target: 'rail-row[1] › button', reason: 'U18：对话行原生 title，第 1 行' },
  { place: 'manuscript', check: 'name', target: 'rail-row[2] › button', reason: 'U18：对话行原生 title，第 2 行' },
  { place: 'manuscript', check: 'name', target: 'rail-row[3] › button', reason: 'U18：对话行原生 title，第 3 行' },
  { place: 'manuscript', check: 'name', target: 'rail-row[4] › button', reason: 'U18：对话行原生 title，第 4 行' },
  {
    place: 'manuscript',
    check: 'name',
    target: 'page-head › span[aria-label="已保存"]',
    reason: 'U18：保存状态的 `已保存` 用原生 title'
  },
  {
    place: 'manuscript',
    check: 'name',
    target: 'page-head › button[aria-label="历史"]',
    reason: 'U18：历史按钮的原生 title'
  },
  {
    place: 'manuscript',
    check: 'name',
    target: 'page-head › button[aria-label="导出"]',
    reason: 'U18：导出按钮的原生 title'
  },
  { place: 'manuscript', check: 'name', target: 'right-head › span', reason: 'U18：右栏头的名字用原生 title' }
]

/**
 * The `KNOWN` proof runs on two rail rows, and they are these two on purpose.
 *
 * On the tour seed every conversation row the rail draws is named by `KNOWN`
 * (`rail-row` … `rail-row[3]`), so a refusal case cannot be one of them without
 * planting a violation the clean half would then have to tolerate. It is a row
 * the list has never seen instead: `injectRailRow` appends a copy of a real row
 * as the fifth one, and no entry names `rail-row[4]`. That is the coverage hole
 * the old prefix rule had — a new conversation row could carry any `name`
 * violation and stay green.
 *
 * The positive control is the branch conversation, row 2: rewriting its native
 * `title` has to be reported and excused. Both cases assert both halves, so the
 * pair tells the two failures apart: a rule that matched nothing turns the
 * refusal red, a rule that matched everything turns the control red.
 */
const UNKNOWN_ROW_TITLE = '未登记的行也应该被报出来'
const KNOWN_ROW = { session: TOUR.session.branch, index: 2 }

function unexpected(violations) {
  return unexpectedViolations(violations, KNOWN)
}

/** The entry a violation is excused by, or `undefined` (the proof names it). */
const excusedBy = (violation) => KNOWN.find((entry) => isKnownViolation(violation, [entry]))

function describeViolations(list) {
  return list
    .map((violation) => `[${violation.check}] ${violation.target}（${violation.measured}）`)
    .join('\n  ')
}

/** A violation as a comparable key: the measured text is part of the evidence. */
function key(violation) {
  return JSON.stringify([
    violation.check,
    violation.place,
    violation.target,
    violation.measured,
    violation.expected
  ])
}

/** What `after` has that `before` does not, as a multiset. */
function added(before, after) {
  const counts = new Map()
  for (const violation of before) counts.set(key(violation), (counts.get(key(violation)) ?? 0) + 1)
  const out = []
  for (const violation of after) {
    const token = key(violation)
    const count = counts.get(token) ?? 0
    if (count > 0) counts.set(token, count - 1)
    else out.push(violation)
  }
  return out
}

async function boot(page) {
  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
}

async function atSize(page, width, height = VIEWPORT_HEIGHT) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(
    ({ w, h }) => window.innerWidth === w && window.innerHeight === h,
    { w: width, h: height },
    { timeout: 10_000 }
  )
}

const visit = (page, place) =>
  page.evaluate((target) => window.__asideDebug.goto(target), place)

/** One page's audit, timed in the page; the budget is a failure, not a warning. */
const audit = (page, label) =>
  page.evaluate((name) => {
    const started = performance.now()
    const violations = window.__asideDebug.audit()
    return { violations, ms: performance.now() - started, label: name }
  }, label)

// --- the injected defects --------------------------------------------------
//
// Each pair (inject, remove) is self-contained: it runs in the page with no
// closure, so it cannot reach the test's state. `inject` answers what the audit
// has to name; `remove` puts the page back exactly as it was.

/** A rail row's address at `index`, as `targetOf` writes it. */
const railAddress = (index) => (index > 0 ? `rail-row[${index}]` : 'rail-row')

/**
 * Appends a copy of the last conversation row, and answers its address.
 *
 * It goes after the last `.rail-item`, not into the middle: every entry in
 * `KNOWN` is a positional address, so inserting a row would renumber the ones
 * below it and the clean half would report them as new. Appended, the copy's own
 * address (`rail-row[4]`) is the only one that did not exist before.
 *
 * The copy is a real row (`Rail.tsx` markup, with the native `title` the product
 * writes), so the only thing wrong with it is that no `KNOWN` entry names it.
 * `removeRailRow` takes it away again.
 */
async function injectRailRow(page, id) {
  return page.evaluate((id) => {
    const rows = [...document.querySelectorAll('.rail-item')]
    const source = rows.at(-1)
    if (!source) return null
    const row = source.cloneNode(true)
    row.removeAttribute('data-session-id')
    row.classList.remove('is-active', 'is-here')
    row.id = id
    source.after(row)
    return { index: [...document.querySelectorAll('.rail-item')].indexOf(row) }
  }, id)
}

async function removeRailRow(page, id) {
  await page.evaluate((id) => document.getElementById(id)?.remove(), id)
}

/**
 * Rewrites one rail row's native `title`. The previous attribute is kept on the
 * element, so taking the defect away restores what `Rail.tsx` wrote rather than
 * a guess at it.
 */
async function setRowTitle(page, index, title, id) {
  return page.evaluate(
    ({ index, title, id }) => {
      const row = [...document.querySelectorAll('.rail-item')][index]
      // The row's own button: that is where `Rail.tsx` writes the native title,
      // so the rewritten one lands on the address the row already has.
      const button = row?.querySelector('.rail-open')
      if (!row || !button) return null
      row.id = id
      row.setAttribute('data-injected-title', button.getAttribute('title') ?? '')
      button.setAttribute('title', title)
      return { index }
    },
    { index, title, id }
  )
}

async function restoreRowTitle(page, id) {
  await page.evaluate((id) => {
    const row = document.getElementById(id)
    if (!row) return
    const button = row.querySelector('.rail-open')
    const previous = row.getAttribute('data-injected-title') ?? ''
    if (previous) button?.setAttribute('title', previous)
    else button?.removeAttribute('title')
    row.removeAttribute('data-injected-title')
    row.removeAttribute('id')
  }, id)
}

const INJECTIONS = {
  hit: {
    async inject(page) {
      await page.evaluate(() => {
        const button = document.querySelector('.rail-new')
        const rect = button.getBoundingClientRect()
        const cover = document.createElement('div')
        cover.id = 'injected-hit-cover'
        cover.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;z-index:9999`
        document.body.append(cover)
      })
      return { check: 'hit', target: 'rail › button[aria-label="新对话"]', mentions: 'div' }
    },
    async remove(page) {
      await page.evaluate(() => document.getElementById('injected-hit-cover')?.remove())
    }
  },

  occlusion: {
    async inject(page) {
      await page.evaluate(() => {
        const text = document.querySelector('[data-landmark="text-col"]')
        const rect = text.getBoundingClientRect()
        const actionable = 'button, a[href], input, select, textarea, [role="button"], [tabindex]'
        // Over the words, not over a control: a spot inside the column where a
        // press would land on text.
        let spot = null
        for (let y = Math.max(rect.top, 0) + 24; y < Math.min(rect.bottom, innerHeight) - 24 && !spot; y += 20) {
          for (let x = rect.left + 24; x < rect.right - 24; x += 20) {
            const hit = document.elementFromPoint(x, y)
            if (!hit || !hit.closest(actionable)) {
              spot = { x, y }
              break
            }
          }
        }
        if (!spot) throw new Error('注入遮挡：正文列里找不到没有控件的一处')
        const button = document.querySelector('[data-landmark="note-button"]')
        const box = button.getBoundingClientRect()
        const dock = button.parentElement
        dock.id = 'injected-note-dock'
        dock.style.cssText += `;position:fixed;left:${spot.x - box.width / 2}px;top:${spot.y - box.height / 2}px;right:auto;bottom:auto;z-index:9999`
      })
      return { check: 'occlusion', target: 'note-button', mentions: 'text-col' }
    },
    async remove(page) {
      await page.evaluate(() => {
        const dock = document.getElementById('injected-note-dock')
        if (!dock) return
        dock.removeAttribute('id')
        dock.style.position = ''
        dock.style.left = ''
        dock.style.top = ''
        dock.style.right = ''
        dock.style.bottom = ''
        dock.style.zIndex = ''
      })
    }
  },

  overflow: {
    async inject(page) {
      await page.evaluate(() => {
        const middle = document.querySelector('[data-landmark="middle"]')
        const wide = document.createElement('div')
        wide.id = 'injected-overflow'
        wide.style.cssText = 'position:absolute;left:0;top:0;width:3000px;height:8px;pointer-events:none'
        middle.append(wide)
      })
      return { check: 'overflow', target: 'middle', mentions: 'scrollWidth' }
    },
    async remove(page) {
      await page.evaluate(() => document.getElementById('injected-overflow')?.remove())
    }
  },

  truncation: {
    async inject(page) {
      await page.evaluate(() => {
        const label = document.querySelector('.rail-entry[aria-label="论文库"] .rail-entry-label')
        label.id = 'injected-truncated'
        label.style.cssText +=
          ';display:block;flex:none;width:20px;overflow:hidden;white-space:nowrap;text-overflow:clip'
      })
      return { check: 'truncation', target: 'span「论文库」', mentions: 'scrollWidth' }
    },
    async remove(page) {
      await page.evaluate(() => {
        const label = document.getElementById('injected-truncated')
        if (!label) return
        label.removeAttribute('id')
        label.style.display = ''
        label.style.flex = ''
        label.style.width = ''
        label.style.overflow = ''
        label.style.whiteSpace = ''
        label.style.textOverflow = ''
      })
    }
  },

  dragRegion: {
    async inject(page) {
      const found = await page.evaluate(() => {
        const head = document.querySelector('[data-landmark="page-head"]')
        const button = head?.querySelector('button[aria-label="分支栏"]')
        if (!head || !button) return false
        head.id = 'injected-drag-head'
        button.id = 'injected-drag-button'
        head.style.setProperty('-webkit-app-region', 'drag')
        button.style.setProperty('-webkit-app-region', 'initial')
        return true
      })
      if (!found) throw new Error('注入拖窗区：对话页头里没有「分支栏」按钮')
      return { check: 'dragRegion', target: 'page-head › button[aria-label="分支栏"]', mentions: 'drag' }
    },
    async remove(page) {
      await page.evaluate(() => {
        const head = document.getElementById('injected-drag-head')
        const button = document.getElementById('injected-drag-button')
        head?.style.removeProperty('-webkit-app-region')
        button?.style.removeProperty('-webkit-app-region')
        head?.removeAttribute('id')
        button?.removeAttribute('id')
      })
    }
  },

  alignment: {
    async inject(page) {
      await page.evaluate(() => {
        const text = document.querySelector('[data-landmark="text-col"]')
        text.id = 'injected-alignment'
        text.style.marginLeft = '30px'
      })
      // The column is auto-centred, so `margin-left` moves it by more than 30px;
      // the evidence is the disagreeing left edges, not the margin's number.
      return { check: 'alignment', target: 'text-col', mentions: 'text-col=' }
    },
    async remove(page) {
      await page.evaluate(() => {
        const text = document.getElementById('injected-alignment')
        if (!text) return
        text.style.marginLeft = ''
        text.removeAttribute('id')
      })
    }
  },

  railSelection: {
    async inject(page) {
      const title = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.rail-item:not(.is-here)')]
        const row = rows.find((candidate) => {
          const rect = candidate.getBoundingClientRect()
          return rect.width > 0 && rect.height > 0
        })
        if (!row) throw new Error('注入左栏选中：没有第二行可见的对话行')
        row.classList.add('is-here')
        row.id = 'injected-rail-selection'
        return (row.querySelector('.rail-title')?.textContent ?? '').replace(/\s+/g, ' ').trim()
      })
      return { check: 'railSelection', target: 'rail-row', mentions: title }
    },
    async remove(page) {
      await page.evaluate(() => {
        const row = document.getElementById('injected-rail-selection')
        if (!row) return
        row.classList.remove('is-here')
        row.removeAttribute('id')
      })
    }
  },

  'name-title': {
    async inject(page) {
      await page.evaluate(() => {
        const button = document.querySelector('.rail-new')
        button.id = 'injected-title'
        button.setAttribute('title', '测试提示')
      })
      return { check: 'name', target: 'rail › button[aria-label="新对话"]', mentions: '测试提示' }
    },
    async remove(page) {
      await page.evaluate(() => {
        const button = document.getElementById('injected-title')
        if (!button) return
        button.removeAttribute('title')
        button.removeAttribute('id')
      })
    }
  },

  /**
   * The refusal case for the `KNOWN` rule: a conversation row the list has never
   * named, carrying the native `title` the product writes on every row.
   *
   * The old rule compared a prefix, so `{ target: 'rail-row' }` excused every
   * row under the landmark and this injection stayed green. It has to come back
   * unexpected, pointing at `rail-row[4] › button`. The label is deliberately
   * not in `expected`: it holds the row's relative stamp, and this case exists
   * so that a clock cannot decide whether the audit is honest.
   */
  'rail-row-unlisted': {
    async inject(page) {
      const added = await injectRailRow(page, 'injected-unlisted-row')
      if (!added) throw new Error('注入未登记的行：左栏里一行都没有')
      return {
        check: 'name',
        target: `${railAddress(added.index)} › button`,
        mentions: '原生 title=',
        // The copy carries its source's title; naming it is the evidence that
        // the audit measured this row and not another one.
        measured: '原生 title="未命名的钻研"'
      }
    },
    async remove(page) {
      await removeRailRow(page, 'injected-unlisted-row')
    }
  },

  /**
   * The positive control: the same shape of defect on a row that *is* in
   * `KNOWN` (row 2, the branch conversation). It must be reported and excused.
   *
   * A rule that matched nothing would turn this red; a rule that matched
   * everything would turn the refusal above green. Together they say the list
   * excuses exactly what it names.
   */
  'rail-row-listed': {
    async inject(page) {
      const changed = await setRowTitle(page, KNOWN_ROW.index, UNKNOWN_ROW_TITLE, 'injected-listed-row')
      if (!changed) throw new Error(`注入已知的行：左栏里没有第 ${KNOWN_ROW.index} 行`)
      return {
        check: 'name',
        target: `${railAddress(changed.index)} › button`,
        mentions: UNKNOWN_ROW_TITLE
      }
    },
    async remove(page) {
      await restoreRowTitle(page, 'injected-listed-row')
    }
  },

  'name-label': {
    async inject(page) {
      await page.evaluate(() => {
        const button = document.querySelector('.rail-new')
        button.id = 'injected-label'
        button.removeAttribute('aria-label')
      })
      return { check: 'name', target: 'rail › button[data-name="新对话"]', mentions: 'aria-label 没有' }
    },
    async remove(page) {
      await page.evaluate(() => {
        const button = document.getElementById('injected-label')
        if (!button) return
        button.setAttribute('aria-label', '新对话')
        button.removeAttribute('id')
      })
    }
  },

  unregistered: {
    async inject(page) {
      await page.evaluate(() => {
        const button = document.createElement('button')
        button.id = 'injected-unregistered'
        button.textContent = '未登记'
        button.style.cssText =
          'position:fixed;left:50%;top:4px;transform:translateX(-50%);width:96px;height:20px;z-index:9999;font-size:11px'
        document.body.append(button)
      })
      return { check: 'unregistered', target: 'button「未登记」', mentions: 'data-landmark' }
    },
    async remove(page) {
      await page.evaluate(() => document.getElementById('injected-unregistered')?.remove())
    }
  }
}

/**
 * One injected defect: exactly that check on that target, and the page is clean
 * again once the defect is taken away.
 *
 * `excused: true` is the positive control: the injection lands on a target
 * `KNOWN` names, so it must be reported (its `measured` says so) and must not
 * be unexpected. Every other injection has to come back unexpected — a defect
 * the list swallows would otherwise look like a defect that was never injected.
 */
async function prove(page, name, { excused = false } = {}) {
  const injection = INJECTIONS[name]
  const before = (await audit(page, name)).violations
  const expected = await injection.inject(page)
  let after
  try {
    after = (await audit(page, name)).violations
  } finally {
    await injection.remove(page)
  }
  const fresh = added(before, after)
  const mentions = expected.measured ?? expected.mentions
  assert.ok(
    fresh.length > 0,
    `${name}：注入的缺陷一处违例都没有报出来（${mentions}）`
  )
  assert.ok(
    fresh.every((violation) => violation.check === expected.check),
    `${name}：注入的缺陷报出了别的检查——${describeViolations(fresh)}`
  )
  // Two ways an injection answers, and both mean "this target": an address
  // (`rail-row[3] › button`, compared structurally, as `KNOWN` is) or a label
  // fragment (`span「论文库」`, which is what the truncation case can name).
  const named = fresh.filter(
    (violation) =>
      targetStructure(violation.target) === targetStructure(expected.target) ||
      violation.target === expected.target ||
      violation.target.endsWith(expected.target)
  )
  assert.ok(
    named.length > 0,
    `${name}：没有一项违例点名注入的目标（${expected.target}）：\n  ${describeViolations(fresh)}`
  )
  if (mentions) {
    for (const violation of named) {
      assert.ok(
        violation.measured.includes(mentions) || violation.expected.includes(mentions),
        `${name}：违例没有说清实测（${violation.measured}）`
      )
    }
  }
  // One injected defect is one violation. The alignment case stays one even
  // though the moved column makes the group disagree three ways: the other two
  // members still agree with each other, so only the odd one out is named.
  assert.equal(
    fresh.length,
    1,
    `${name}：一个缺陷应当正好多出一项违例：\n  ${describeViolations(fresh)}`
  )
  const unexpectedNow = unexpected(fresh)
  if (excused) {
    assert.deepEqual(
      unexpectedNow,
      [],
      `${name}：在 KNOWN 里的行被当成了意外——${describeViolations(unexpectedNow)}`
    )
    assert.ok(named.every(excusedBy), `${name}：被放过的那一项没有对应的 KNOWN 条目——${describeViolations(named)}`)
  } else {
    assert.deepEqual(
      unexpectedNow,
      fresh,
      `${name}：注入的缺陷被 KNOWN 吞掉了（没有被当成意外违例）——${describeViolations(fresh)}`
    )
  }
  const restored = (await audit(page, name)).violations
  assert.deepEqual(
    added(before, restored),
    [],
    `${name}：取回缺陷之后仍然多出违例——${describeViolations(added(before, restored))}`
  )
  return fresh
}

test('审计自检：六个地方干净，注入的缺陷逐一被报出', { timeout: 240_000 }, async (t) => {
  // Real motion: the audit and the overhead check read frames, so the page
  // keeps the reader's speed.
  const app = await launchApp({ seed: seedTour, label: 'audit-selfcheck', motion: 'real' })
  t.after(() => app.close())
  const page = app.page
  try {
    await boot(page)
    await atSize(page, WIDTH)

    // --- 干净：六个地方，逐页计审计用时（预算 BUDGET_MS.audit） -----------
    const timings = []
    for (const cell of PLACES) {
      await visit(page, cell.place)
      const { violations, ms } = await audit(page, cell.label)
      timings.push({ label: cell.label, ms, count: violations.length })
      assert.deepEqual(
        unexpected(violations),
        [],
        `${cell.label}：审计报出了 KNOWN 以外的违例——${describeViolations(unexpected(violations))}`
      )
      assert.ok(
        ms <= BUDGET_MS.audit,
        `${cell.label}：一页的 audit() 用了 ${Math.round(ms)}ms，预算 ${BUDGET_MS.audit}ms`
      )
    }
    console.log(
      `每页 audit 用时（1280 宽，预算 ${BUDGET_MS.audit}ms）：\n${timings
        .map((row) => `  ${row.label.padEnd(5, '　')} ${row.ms.toFixed(1)}ms（${row.count} 处 KNOWN）`)
        .join('\n')}`
    )

    // --- 最宽的那一档也守预算（计划里写的是 1600 宽） ----------------------
    await atSize(page, 1600)
    await visit(page, PLACES[0].place)
    const wide = await audit(page, '对话@1600')
    assert.ok(
      wide.ms <= BUDGET_MS.audit,
      `1600 宽的一页 audit() 用了 ${Math.round(wide.ms)}ms，预算 ${BUDGET_MS.audit}ms`
    )
    console.log(`1600 宽的一页 audit()：${wide.ms.toFixed(1)}ms`)
    await atSize(page, WIDTH)
    await visit(page, PLACES[0].place)

    // --- settle 自证：动画、字体、慢请求 ----------------------------------
    // 400ms 的动画：settle 必须等它跑完，并如实说等了 animations。
    const animation = await page.evaluate(async () => {
      document
        .querySelector('.rail-mark')
        .animate([{ opacity: 1 }, { opacity: 0.99 }], { duration: 400 })
      return window.__asideDebug.settle()
    })
    assert.ok(
      animation.waitedFor.includes('animations'),
      `settle 没有等到动画（waitedFor: ${animation.waitedFor.join('、') || '无'}）`
    )
    assert.ok(
      animation.waitedMs >= 380,
      `settle 在 400ms 的动画结束前就返回了（${animation.waitedMs}ms）`
    )
    console.log(`settle 等动画：${animation.waitedMs}ms，waitedFor ${animation.waitedFor.join('、')}`)

    // 字体：找一个还没加载的字面，加载它，settle 必须报 fonts。字面已经加载
    // 完了就没有可等的，如实跳过（并说明原因），不把「没测到」写成「通过」。
    const font = await page.evaluate(async () => {
      const face = [...document.fonts].find((candidate) => candidate.status === 'unloaded')
      if (!face) return { skipped: 'document.fonts 里没有 unloaded 的字面' }
      const load = document.fonts.load(`${face.weight || 400} 16px "${face.family}"`, '旁问')
      const loading = document.fonts.status === 'loading'
      load.catch(() => undefined)
      const result = await window.__asideDebug.settle()
      return { skipped: loading ? null : '字面在 settle 的第一帧之前就加载完了', result, family: face.family }
    })
    if (font.skipped) {
      console.log(`settle 等字体：跳过——${font.skipped}`)
    } else {
      assert.ok(
        font.result.waitedFor.includes('fonts'),
        `settle 没有等到字体（waitedFor: ${font.result.waitedFor.join('、') || '无'}）`
      )
      console.log(`settle 等字体（${font.family}）：${font.result.waitedMs}ms`)
    }

    // 慢请求：harness 的 e2e:slow 是主进程里真实存在的一条通道。
    const slow = await page.evaluate(async () => {
      const call = window.api.e2e.slow(400)
      const result = await window.__asideDebug.settle()
      await call
      return result
    })
    assert.ok(
      slow.waitedFor.includes('requests'),
      `settle 没有等到慢请求（waitedFor: ${slow.waitedFor.join('、') || '无'}）`
    )
    assert.ok(slow.waitedMs >= 380, `settle 在慢请求回来之前就返回了（${slow.waitedMs}ms）`)
    console.log(`settle 等慢请求：${slow.waitedMs}ms`)

    // --- planAct：先命中检查，再给坐标；自己不发送输入 --------------------
    const plan = await page.evaluate(async () => {
      const bridge = window.__asideDebug
      const clear = bridge.planAct({ kind: 'click', landmark: 'rail', control: '新对话' })
      const select = bridge.planAct({ kind: 'selectText', landmark: 'text-col' })
      const drag = bridge.planAct({ kind: 'drag', landmark: 'text-col', dx: 40, dy: 10 })
      const key = bridge.planAct({ kind: 'key', keys: 'Escape' })
      const events = bridge.events().filter((event) => event.kind === 'act')
      return { clear, select, drag, key, acts: events.length }
    })
    assert.equal(plan.clear.violation, undefined, 'planAct：没有被盖住却报了违例')
    const button = await page.evaluate(() => {
      const rect = document.querySelector('.rail-new').getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    })
    assert.ok(
      Math.abs(plan.clear.at.x - button.x) <= 1 && Math.abs(plan.clear.at.y - button.y) <= 1,
      `planAct：给的坐标不是按钮中心（${plan.clear.at.x},${plan.clear.at.y} vs ${button.x},${button.y}）`
    )
    assert.equal(plan.select.violation, undefined, 'planAct：选字的起点被盖住了')
    assert.equal(plan.drag.violation, undefined, 'planAct：拖动的起点被盖住了')
    assert.ok(Number.isFinite(plan.key.at.x) && Number.isFinite(plan.key.at.y), 'planAct：按键没有给出坐标')
    assert.ok(plan.acts >= 4, `planAct：事件环里没有 act 记录（${plan.acts}）`)

    // 被盖住的目标：给出坐标和一个 hit 违例，不假装点得到。
    const covered = await page.evaluate(() => {
      const target = document.querySelector('.rail-new')
      const rect = target.getBoundingClientRect()
      const cover = document.createElement('div')
      cover.id = 'injected-plan-cover'
      cover.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;z-index:9999`
      document.body.append(cover)
      const plan = window.__asideDebug.planAct({ kind: 'click', landmark: 'rail', control: '新对话' })
      cover.remove()
      return plan
    })
    assert.ok(covered.violation, 'planAct：目标被透明层盖住却没有报违例')
    assert.equal(covered.violation.check, 'hit')
    assert.ok(
      covered.violation.target.endsWith('button[aria-label="新对话"]'),
      `planAct：违例没有点名按钮（${covered.violation.target}）`
    )
    assert.ok(
      covered.violation.measured.includes('div'),
      `planAct：违例没有点出盖住它的元素（${covered.violation.measured}）`
    )

    // --- 注入缺陷：每一项检查一个反例 ------------------------------------
    await visit(page, PLACES[0].place)
    const results = []
    const cases = [
      'hit',
      'occlusion',
      'overflow',
      'truncation',
      'dragRegion',
      'alignment',
      'railSelection',
      'name-title',
      'name-label',
      'unregistered',
      // The KNOWN rule: a row the list does not name must be reported, and the
      // same defect on a row it does name must be excused. Pairs, because either
      // half alone can pass for the wrong reason.
      'rail-row-unlisted',
      { name: 'rail-row-listed', excused: true }
    ]
    for (const item of cases) {
      const name = typeof item === 'string' ? item : item.name
      const fresh = await prove(page, name, typeof item === 'string' ? {} : item)
      results.push({ name, violations: fresh })
      // The page is left exactly as it was: the next defect starts from clean.
      await visit(page, PLACES[0].place)
    }
    console.log(
      `注入缺陷 → 报出的违例：\n${results
        .map((row) => `  ${row.name.padEnd(17)} ${row.violations.map((v) => `${v.check} ${v.target}`).join('；')}`)
        .join('\n')}`
    )
  } catch (error) {
    console.log(await app.screenshot('audit-selfcheck-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})

// --- 监控不改变被测对象 ------------------------------------------------------
/**
 * 监控不改变被测对象 (docs/plan/debug-harness.md「监控不改变被测对象」).
 *
 * The deterministic half of that criterion, and the only half the suite keeps:
 * the observers must not make the app render more. The window renders the same
 * count with them off, off again, and on — 关 vs 关 first, so a count that
 * drifts by itself is reported as "this row has no resolution" instead of being
 * read as an observer fault.
 *
 * The quantitative half (main-thread task time ≤ 2%) is not here any more. On
 * this machine it is a 0.63–3.81% noise floor under normal concurrent load, and
 * a test that goes red two times in three under ordinary load cannot stay in
 * the suite. It lives in `e2e/perf/observer-overhead.e2e.mjs`, which reports
 * 「量不准」 and exits non-zero rather than passing quietly, and which
 * `pnpm e2e` does not run (shards scan `e2e/*.e2e.mjs`, not subdirectories).
 *
 * The walk is the same one that benchmark uses — five presses of the reader's
 * own doors plus a fixed number of frames after each — and it is deliberately
 * not `goto`: `goto` ends in `settle()`, which waits on signals only the
 * observers can see, so the window with the observers would do more work than
 * the one without. `SEQUENCE`, `FRAMES_PER_STEP` and the timing helpers are
 * copied from the benchmark rather than imported: a file whose numbers are the
 * suite's budget cannot start reading a benchmark's module.
 */
const OBSERVERS_KEY = 'aside-overhead-observers'
/** Frames waited after each press: part of the workload, not a wait for state. */
const FRAMES_PER_STEP = 30
/** A place that has not drawn by now is a failed step, not a slow one. */
const STEP_TIMEOUT_MS = 5000
/** Rounds: one 关, one 开, one 关 each. Three chances for the count to drift. */
const ROUNDS = 3

const SEQUENCE = [
  {
    label: '对话',
    selector: `.rail-item[data-session-id="${TOUR.session.long}"] .rail-open`,
    ready: '.composer-page'
  },
  { label: '论文库', selector: '.rail-entry[aria-label="论文库"]', ready: '.library-sheet' },
  {
    label: '论文',
    selector: `.library-row[data-paper-id="${TOUR.paperId}"] .library-main`,
    ready: '.pdf-pages, .file-sheet'
  },
  { label: '文稿列表', selector: '.rail-entry[aria-label="文稿"]', ready: '.library-sheet' },
  {
    label: '文稿',
    selector: `.manuscript-row[data-manuscript-folder="${TOUR.manuscript}"] .library-main`,
    ready: '.we-page'
  }
]

const runSequence = (page) =>
  page.evaluate(
    async ({ steps, framesPerStep, timeoutMs }) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const waitFrames = async (count) => {
        for (let index = 0; index < count; index += 1) await frame()
      }
      window.__asidePerf.counts = {}
      const landed = []
      for (const step of steps) {
        const target = document.querySelector(step.selector)
        if (!target) throw new Error(`序列：找不到「${step.label}」(${step.selector})`)
        target.click()
        const began = performance.now()
        while (!document.querySelector(step.ready)) {
          if (performance.now() - began > timeoutMs) {
            throw new Error(`序列：「${step.label}」${timeoutMs}ms 内没有出现（${step.ready}）`)
          }
          await frame()
        }
        await waitFrames(framesPerStep)
        landed.push({ label: step.label, ready: true })
      }
      return { frames: steps.length * framesPerStep, counts: { ...window.__asidePerf.counts }, landed }
    },
    { steps: SEQUENCE, framesPerStep: FRAMES_PER_STEP, timeoutMs: STEP_TIMEOUT_MS }
  )

/**
 * A fresh document with `value` for `window.__asideDebugObservers`, warmed up.
 *
 * The observers install while `main.tsx` boots, so the value has to be in place
 * before the document is: `localStorage` carries it across the reload and the
 * init script reads it. The warm-up walk is discarded — the first navigation in
 * a document pays JIT, font and module cost that belongs to no side.
 */
async function openMode(page, value) {
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
    key: OBSERVERS_KEY,
    value
  })
  await page.reload()
  await boot(page)
  await page.waitForFunction(
    (want) => (window.__asideDebugObservers !== false) === want,
    value !== false,
    { timeout: 10_000 }
  )
  await atSize(page, WIDTH)
  await runSequence(page)
}

test('监控不改变被测对象：观察器不改变渲染次数', { timeout: 240_000 }, async (t) => {
  // Real motion: the walk counts frames, so the page keeps the reader's speed.
  const app = await launchApp({ seed: seedTour, label: 'audit-renders', motion: 'real' })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.addInitScript(
      ({ key }) => {
        window.__asidePerf = { counts: {} }
        const stored = localStorage.getItem(key)
        if (stored !== null) {
          try {
            window.__asideDebugObservers = JSON.parse(stored)
          } catch {
            window.__asideDebugObservers = false
          }
        }
      },
      { key: OBSERVERS_KEY }
    )

    // The switch really took effect, read back from the bridge: a count that is
    // equal because nothing ran on either side would prove nothing.
    const state = (label) => page.evaluate((label) => ({ label, ...window.__asideObservers.state() }), label)
    const allOff = await openMode(page, false).then(() => state('关'))
    const allOn = await openMode(page, true).then(() => state('开'))
    for (const [name, observed] of [['关', allOff], ['开', allOn]]) {
      for (const key of ['console', 'performance', 'store', 'timers', 'ipc']) {
        assert.equal(observed[key], name === '开', `${name}：观察器 ${key} 没有按开关生效（读到 ${observed[key]}）`)
      }
    }
    console.log(`观察器状态：关 ${JSON.stringify(observerFlags(allOff))}；开 ${JSON.stringify(observerFlags(allOn))}`)

    const rounds = []
    for (let index = 0; index < ROUNDS; index += 1) {
      await openMode(page, false)
      const offA = await runSequence(page)
      await openMode(page, true)
      const on = await runSequence(page)
      await openMode(page, false)
      const offB = await runSequence(page)
      rounds.push({ index: index + 1, offA, on, offB })
      console.log(
        `第 ${index + 1} 轮渲染计数：关 ${countsText(offA)}；开 ${countsText(on)}；关 ${countsText(offB)}`
      )
    }

    const all = rounds.flatMap((round) => [round.offA, round.on, round.offB])
    const frames = [...new Set(all.map((entry) => entry.frames))]
    const notLanded = all.flatMap((entry) =>
      entry.landed.filter((step) => !step.ready).map((step) => step.label)
    )
    assert.deepEqual(frames, [SEQUENCE.length * FRAMES_PER_STEP], `每次的帧数不同：${frames.join(' / ')}`)
    assert.deepEqual(notLanded, [], `有一步没有到：${notLanded.join('、')}`)

    // 关 vs 关 first: a count that is not the same twice says nothing about the
    // observers, and must be reported as "no resolution" rather than as a fault.
    const offCounts = rounds.flatMap((round) => [round.offA, round.offB])
    const reference = countsText(rounds[0].offA)
    const drifted = offCounts.filter((entry) => countsText(entry) !== reference)
    const verdict = {
      stable: drifted.length === 0,
      reference,
      drifted: drifted.map((entry) => countsText(entry))
    }
    console.log(
      `关 vs 关：${verdict.stable ? '三次渲染计数完全相同' : `不一致——${verdict.drifted.join(' | ')}`}`
    )
    assert.ok(
      verdict.stable,
      `渲染计数在自己跟自己之间就不一致，这条判据在这套工作负载上没有分辨力：` +
        `${[verdict.reference, ...verdict.drifted].join(' | ')}`
    )
    for (const round of rounds) {
      assert.equal(
        countsText(round.on),
        verdict.reference,
        `第 ${round.index} 轮：观察器改变了渲染次数（开：${countsText(round.on)}，关：${verdict.reference}）`
      )
    }
    console.log(`观察器开/关的渲染计数相同：${verdict.reference}`)

    // --- 开关自己也得可信：拼错的键不能安静地什么都不关 ------------------
    //
    // The ablation reads a cost per key, so a key that is not an observer has to
    // be an error at both doors — a typo that silently switched nothing would
    // measure as "this observer costs nothing", which is the most believable
    // wrong answer the benchmark could give. `ipc` is refused at the runtime
    // door on purpose: the preload's log has no stop, so claiming to switch it
    // there would be a lie.
    const refusals = await page.evaluate(() => {
      const attempt = (value) => {
        try {
          window.__asideObservers.set(value)
          return null
        } catch (error) {
          return `${error.name}: ${error.message}`
        }
      }
      // `ipc` always refuses a *change*, in both directions: the current value is
      // whatever the last reload decided.
      const ipcNow = window.__asideObservers.state().ipc
      return { typo: attempt({ timer: true }), ipc: attempt({ ipc: !ipcNow }) }
    })
    assert.match(refusals.typo ?? '', /^TypeError: .*timer/m, `拼错的键没有报 TypeError：${refusals.typo}`)
    assert.match(refusals.ipc ?? '', /^TypeError: .*ipc/m, `运行时改 ipc 没有报 TypeError：${refusals.ipc}`)
    // And the same key at the boot door: a reload with it must leave the bridge
    // refusing to install, not a window that quietly runs with no observers.
    await page.evaluate(
      ({ key }) => localStorage.setItem(key, JSON.stringify({ timer: true })),
      { key: OBSERVERS_KEY }
    )
    await page.reload()
    await page.waitForSelector('.rail-mark', { timeout: 30_000 })
    await page.waitForTimeout(1200) // time-is-the-subject: 等动态 import 落地（成功或失败）
    const bridge = await page.evaluate(() => typeof window.__asideDebug)
    assert.equal(bridge, 'undefined', '启动配置里拼错的观察器键没有让桥拒绝安装')
    console.log('拼错的观察器键：运行时与启动两条路都报 TypeError，桥没有带着错配置装上')
    // Back to the reader's configuration, so a later reader of this page (or a
    // screenshot) sees the app and not a refused bridge.
    await openMode(page, true)
  } catch (error) {
    console.log(await app.screenshot('audit-renders-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})

/** The five observer flags without the label, for the log line. */
function observerFlags(observed) {
  const flags = {}
  for (const key of ['console', 'performance', 'store', 'timers', 'ipc']) flags[key] = observed[key]
  return flags
}

/** A render count as comparable text: `{}` when no component counted. */
function countsText(entry) {
  const entries = Object.entries(entry.counts ?? {}).sort(([a], [b]) => a.localeCompare(b))
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : '{}'
}
