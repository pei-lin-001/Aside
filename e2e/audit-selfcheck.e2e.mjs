import assert from 'node:assert/strict'
import test from 'node:test'
import { launchApp } from './harness.mjs'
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
 * `KNOWN.target` is a prefix. The address is the part that is stable (a rail row
 * keeps its index; its title carries a relative stamp that changes with the
 * clock), and the check and place still have to match.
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
 * 每一条都写明为什么它不是审计的误报；负责人逐条决定是否修。
 */
const KNOWN = [
  {
    place: 'conversation',
    check: 'overflow',
    target: 'text-col',
    reason: '消息的悬停操作行（.msg-acts）向右超出正文列 4px'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'rail-project',
    reason: '项目行按钮的原生 title 是磁盘路径'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'rail-row',
    reason: '对话行按钮用原生 title 做悬停名，不是 data-name'
  },
  {
    place: 'conversation',
    check: 'name',
    target: 'msg-row',
    reason: '消息里引用文件的按钮用原生 title 做悬停名'
  },
  { place: 'projectFile', check: 'name', target: 'rail-project', reason: '同上：项目行原生 title' },
  { place: 'projectFile', check: 'name', target: 'rail-row', reason: '同上：对话行原生 title' },
  { place: 'projectFile', check: 'name', target: 'page-head', reason: '文件页头的目录按钮用原生 title' },
  { place: 'projectFile', check: 'name', target: 'page-title', reason: '文件名标题用原生 title' },
  { place: 'projectFile', check: 'name', target: 'right-head', reason: '右栏头的名字用原生 title' },
  { place: 'library', check: 'name', target: 'rail-project', reason: '同上：项目行原生 title' },
  { place: 'library', check: 'name', target: 'rail-row', reason: '同上：对话行原生 title' },
  { place: 'paper', check: 'name', target: 'rail-row', reason: '同上：对话行原生 title' },
  { place: 'paper', check: 'name', target: 'page-title', reason: '论文标题用原生 title' },
  { place: 'paper', check: 'name', target: 'right-head', reason: '右栏头的名字用原生 title' },
  { place: 'manuscripts', check: 'name', target: 'rail-project', reason: '同上：项目行原生 title' },
  { place: 'manuscripts', check: 'name', target: 'rail-row', reason: '同上：对话行原生 title' },
  {
    place: 'manuscript',
    check: 'alignment',
    target: 'page-title',
    reason: '文稿页头标题在返回箭头之后，比工具条与纸上文字（sheet-text）右 38px'
  },
  { place: 'manuscript', check: 'name', target: 'rail-project', reason: '同上：项目行原生 title' },
  { place: 'manuscript', check: 'name', target: 'rail-row', reason: '同上：对话行原生 title' },
  {
    place: 'manuscript',
    check: 'name',
    target: 'page-head',
    reason: '历史、导出与「已保存」的原生 title'
  },
  { place: 'manuscript', check: 'name', target: 'right-head', reason: '右栏头的名字用原生 title' }
]

/** Whether a violation is one of the frozen product problems. */
function known(violation) {
  return KNOWN.some(
    (entry) =>
      entry.place === violation.place &&
      entry.check === violation.check &&
      (violation.target === entry.target || violation.target.startsWith(entry.target))
  )
}

function unexpected(violations) {
  return violations.filter((violation) => !known(violation))
}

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
 */
async function prove(page, name) {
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
  assert.ok(
    fresh.length > 0,
    `${name}：注入的缺陷一处违例都没有报出来（${injection.mentions}）`
  )
  assert.ok(
    fresh.every((violation) => violation.check === expected.check),
    `${name}：注入的缺陷报出了别的检查——${describeViolations(fresh)}`
  )
  const named = fresh.filter(
    (violation) =>
      violation.target === expected.target || violation.target.endsWith(expected.target)
  )
  assert.ok(
    named.length > 0,
    `${name}：没有一项违例点名注入的目标（${expected.target}）：\n  ${describeViolations(fresh)}`
  )
  for (const violation of named) {
    assert.ok(
      violation.measured.includes(expected.mentions) ||
        violation.expected.includes(expected.mentions),
      `${name}：违例没有说清实测（${violation.measured}）`
    )
  }
  // One injected defect is one violation. The alignment case stays one even
  // though the moved column makes the group disagree three ways: the other two
  // members still agree with each other, so only the odd one out is named.
  assert.equal(
    fresh.length,
    1,
    `${name}：一个缺陷应当正好多出一项违例：\n  ${describeViolations(fresh)}`
  )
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
    for (const name of [
      'hit',
      'occlusion',
      'overflow',
      'truncation',
      'dragRegion',
      'alignment',
      'railSelection',
      'name-title',
      'name-label',
      'unregistered'
    ]) {
      const fresh = await prove(page, name)
      results.push({ name, violations: fresh })
      // The page is left exactly as it was: the next defect starts from clean.
      await visit(page, PLACES[0].place)
    }
    console.log(
      `注入缺陷 → 报出的违例：\n${results
        .map((row) => `  ${row.name.padEnd(12)} ${row.violations.map((v) => `${v.check} ${v.target}`).join('；')}`)
        .join('\n')}`
    )
  } catch (error) {
    console.log(await app.screenshot('audit-selfcheck-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})

/**
 * 监控不改变被测对象 (docs/plan/debug-harness.md「监控不改变被测对象」).
 *
 * Two fresh documents of the same build run the same `goto` sequence: one with
 * the bridge's observers installed, one with them off (`__asideDebugObservers`,
 * `debug/index.ts`). The bridge itself is present in both, so the sequence is
 * literally the same calls — comparing a bridge-driven window with a
 * Playwright-click-driven one would measure the two ways of walking, not the
 * observers. Render counts must be equal; the frame-time difference is reported
 * against the plan's 2% target.
 */
async function measureSequence(page) {
  return page.evaluate(async (places) => {
    window.__asidePerf.counts = {}
    const deltas = []
    let last = performance.now()
    let running = true
    const tick = () => {
      const now = performance.now()
      deltas.push(now - last)
      last = now
      if (running) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    const started = performance.now()
    for (const place of places) await window.__asideDebug.goto(place)
    const ms = performance.now() - started
    running = false
    await new Promise((resolve) => requestAnimationFrame(resolve))
    return { counts: { ...(window.__asidePerf.counts ?? {}) }, deltas, ms }
  }, [
    { kind: 'conversation', sessionId: TOUR.session.long },
    { kind: 'library' },
    { kind: 'paper', paperId: TOUR.paperId },
    { kind: 'manuscripts' },
    { kind: 'manuscript', projectId: TOUR.projectId, folder: TOUR.manuscript },
    { kind: 'conversation', sessionId: TOUR.session.long }
  ])
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

test('审计自检：观察器的开销——渲染次数相同，帧时间报告', { timeout: 240_000 }, async (t) => {
  const app = await launchApp({ seed: seedTour, label: 'audit-overhead', motion: 'real' })
  t.after(() => app.close())
  const page = app.page
  try {
    // A fresh document per run: the flag has to exist before `main.tsx` asks the
    // bridge to install, which a reload is the only way to arrange from here.
    // `localStorage` survives the reload and nothing else does, so it carries
    // the choice into the next document.
    await page.addInitScript(() => {
      window.__asidePerf = { counts: {} }
      window.__asideDebugObservers = localStorage.getItem('aside-overhead-observers') !== 'off'
    })

    const runs = {}
    for (const mode of ['on', 'off']) {
      await page.evaluate((value) => localStorage.setItem('aside-overhead-observers', value), mode)
      await page.reload()
      await boot(page)
      await page.waitForFunction(
        (want) => (window.__asideDebugObservers !== false) === want,
        mode === 'on',
        { timeout: 10_000 }
      )
      await atSize(page, WIDTH)
      // A warm-up cell: the first goto pays a cold renderer in both windows.
      await visit(page, PLACES[0].place)
      runs[mode] = await measureSequence(page)
    }

    console.log(
      `渲染计数（观察器 开/关）：\n  开 ${JSON.stringify(runs.on.counts)}\n  关 ${JSON.stringify(runs.off.counts)}`
    )
    assert.deepEqual(
      runs.on.counts,
      runs.off.counts,
      '观察器改变了渲染次数：调试桥自己触发了渲染'
    )

    const frameOn = median(runs.on.deltas)
    const frameOff = median(runs.off.deltas)
    const overhead = frameOff > 0 ? ((frameOn - frameOff) / frameOff) * 100 : 0
    console.log(
      `帧时间中位数：开 ${frameOn.toFixed(2)}ms，关 ${frameOff.toFixed(2)}ms，开销 ${overhead.toFixed(2)}%（目标 ≤ 2%）`
    )
    console.log(`同一序列用时：开 ${runs.on.ms.toFixed(0)}ms，关 ${runs.off.ms.toFixed(0)}ms`)
    assert.ok(
      overhead <= 2,
      `观察器让帧时间多了 ${overhead.toFixed(2)}%，超过 2% 的目标`
    )
  } catch (error) {
    console.log(await app.screenshot('audit-overhead-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})
