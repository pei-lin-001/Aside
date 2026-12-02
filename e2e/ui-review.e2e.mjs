/**
 * The middle column's geometry, measured in the real window: one left edge for
 * the title, the prose and the composer; a head that the scrolled thread passes
 * under; a jump rail that only appears when it is being used and never sits on
 * the prose; the floating note pen in a strip of its own, on the right, that the
 * paper and the column never enter; and a selection chip that stays on the page
 * it was selected from.
 *
 * Each case comes from `docs/plan/ui-review-2026-12-02.md` (U1–U5, U7, U9). They
 * are measurements rather than screenshots because the defects were one to
 * thirty pixels — inside what a screenshot reads as "fine" — and because a
 * screenshot of a hover, a scroll or a column change freezes one instant of a
 * transition. The data is the tour fixture's real conversation, manuscript and
 * project file (`e2e/tourFixtures.mjs`), not a page built for the test.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { act, launchApp, settle, switchTo } from './harness.mjs'
import { seedTour, TOUR } from './tourFixtures.mjs'

/** A launch on the tour's own library, in the light theme. */
async function boot(t, label) {
  const app = await launchApp({ label, seed: (context) => seedTour({ ...context, theme: 'light' }) })
  t.after(() => app.close())
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForSelector('.composer-page', { timeout: 20000 })
  await page.evaluate(() => document.fonts?.ready?.then(() => true)).catch(() => undefined)
  return app
}

/** The window the app is really laid out in, after the resize has landed. */
async function atSize(page, width, height) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight === h, [width, height], {
    timeout: 10000
  })
  // A resize re-lays the rail, the columns and the paper out; settle waits for
  // that layout and the springs it starts, instead of for a guess.
  await settle(page)
}

/** The conversation with two branches: enough rounds for the rail, a title, prose. */
async function openBranch(page) {
  await switchTo(page, TOUR.session.branch)
  await page.waitForSelector('.page-title', { timeout: 10000 })
  await page.waitForSelector('.msg-reply', { timeout: 10000 })
  await page.evaluate(() => {
    const scroller = document.querySelector('.pane-scroll')
    if (scroller) scroller.scrollTop = 0
  })
  // The pointer into the conversation is what reveals the jump rail; settle
  // waits for the fade once the pointer is there.
  await page.mouse.move(700, 320)
  await settle(page)
}

async function openMargin(page) {
  if (await page.locator('.margin').count()) return
  await page.waitForSelector('.branch-bar-toggle', { timeout: 5000 })
  await act(page, 'click:page-head control=分支栏')
  await page.waitForSelector('.margin .branch-list', { timeout: 5000 })
  // The columns hand their width over in an animation; a measurement taken in
  // it reads a place the prose is about to leave.
  await settle(page)
}

async function closeMargin(page) {
  if (!(await page.locator('.margin').count())) return
  await act(page, 'click:page-head control=分支栏')
  await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 5000 })
  await settle(page)
}

/** The three left edges, from boxes, so glyph bearings cannot blur the rule. */
function edges(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    }
    return {
      title: box('.page-title .inline-text'),
      body: box('.pane-scroll .msg-reply .msg-body'),
      composer: box('.composer-page .composer-box')
    }
  })
}

function closeTo(name, actual, wanted) {
  assert.ok(actual, `${name}：没有量到盒子`)
  assert.ok(
    Math.abs(actual - wanted) <= 1,
    `${name} 左沿 ${actual.toFixed(2)} 与第一条回答正文 ${wanted.toFixed(2)} 相差 ${(
      actual - wanted
    ).toFixed(2)}px`
  )
}

/** One box, in viewport pixels; null when it is not on the page. */
function boxOf(page, selector) {
  return page.evaluate((one) => {
    const node = document.querySelector(one)
    if (!node) return null
    const rect = node.getBoundingClientRect()
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width
    }
  }, selector)
}

const round = (value) => Number(value.toFixed(1))
const describeBox = (box) =>
  box ? `${round(box.left)}–${round(box.right)} × ${round(box.top)}–${round(box.bottom)}` : '没有'

/**
 * The pen's strip is clear: `inner` (a paper, its prose, a column) ends before
 * the pen starts, by at least `gap`, so the two can never overlap.
 */
function assertClear(name, pen, inner, gap) {
  assert.ok(pen && inner, `${name}：没有量到盒子`)
  // Half a pixel of slack: the strip is exactly the gap wide, and layout rounds
  // the two edges independently.
  assert.ok(
    pen.left - inner.right >= gap - 0.5,
    `${name}：内容 ${describeBox(inner)} 与笔记按钮 ${describeBox(pen)} 的右沿只差 ${round(
      pen.left - inner.right
    )}px，需要至少 ${gap}px`
  )
}

/** The two boxes share no pixel, whichever way they are apart. */
function assertApart(name, one, other) {
  assert.ok(one && other, `${name}：没有量到盒子`)
  const clear =
    one.right <= other.left ||
    other.right <= one.left ||
    one.bottom <= other.top ||
    other.bottom <= one.top
  assert.ok(clear, `${name}：${describeBox(one)} 与 ${describeBox(other)} 相交`)
}

/** The manuscript page the tour photographs, opened from the rail. */
async function openManuscript(page) {
  await page.waitForSelector('.rail-entry[aria-label="文稿"]', { timeout: 10000 })
  await act(page, 'click:rail-entry[1]')
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  // The row is addressed by its folder (its title is the document's own, not
  // the folder the list groups by), so the index and the button's own name are
  // read from the page.
  const target = await page.evaluate((folder) => {
    const rows = [...document.querySelectorAll('[data-landmark="manuscript-row"]')]
    const index = rows.findIndex((node) => node.dataset.manuscriptFolder === folder)
    const label = index < 0 ? null : rows[index].querySelector('.library-main')?.getAttribute('aria-label')
    return { index, label }
  }, TOUR.manuscript)
  assert.ok(target.index >= 0 && target.label, `文稿列表里没有「${TOUR.manuscript}」`)
  await act(page, `click:manuscript-row[${target.index}] control=${target.label}`)
  await page.waitForSelector('.we-prose h1', { timeout: 20000 })
  await settle(page)
}

/** The right column beside a document, open (`true`) or closed. */
async function rightColumn(page, want) {
  const open = (await page.locator('.margin').count()) > 0
  if (want && !open) {
    await page.locator('.file-act', { hasText: '对话' }).first().click({ timeout: 5000 })
    await page.waitForSelector('.margin', { timeout: 5000 })
  } else if (!want && open) {
    await page.locator('.margin .close').click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 5000 })
  } else {
    return
  }
  // The columns hand their width over in an animation; a measurement taken in
  // it reads a place the paper is about to leave.
  await settle(page)
}

/** The project Markdown file the tour opens, and its paper. */
async function openReadingFile(page) {
  await switchTo(page, TOUR.session.project)
  await page.locator('.rail-project-open').first().click({ timeout: 10000 })
  await page.waitForSelector('.browser .doc-row', { timeout: 10000 })
  await page
    .locator('.browser .doc-row', { hasText: TOUR.readingFile })
    .first()
    .click({ timeout: 10000 })
  await page.waitForSelector('.file-sheet [data-src]', { timeout: 15000 })
  await settle(page)
}

/** A scroller taken to its end, without waiting on the smooth scroll. */
async function scrollToEnd(page, selector) {
  await page.evaluate((one) => {
    const node = document.querySelector(one)
    if (node) node.scrollTo({ top: node.scrollHeight, behavior: 'instant' })
  }, selector)
  await page.waitForFunction(
    (one) => {
      const node = document.querySelector(one)
      return Boolean(node) && Math.abs(node.scrollTop + node.clientHeight - node.scrollHeight) < 2
    },
    selector,
    { timeout: 5000 }
  )
  await settle(page)
}

/**
 * Selects a passage that ends on its line's own right edge — the case where the
 * chip's placement at the selection's end would cross the paper. A real drag
 * first, the way a reader selects; in this hidden, never-focused window a drag
 * sometimes selects nothing, so the same passage is then set as a range and the
 * chip's own show is left to run.
 */
async function selectLineEnd(page) {
  const paragraph = page.locator('.file-sheet p', { hasText: '未知数多于方程' }).first()
  if (!(await paragraph.count())) return false
  await paragraph.scrollIntoViewIfNeeded()
  await settle(page)
  const box = await paragraph.boundingBox()
  if (!box) return false
  const y = box.y + Math.min(10, box.height / 2)
  await page.mouse.move(box.x + 6, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 8, y + 2, { steps: 16 })
  await page.mouse.up()
  try {
    await page.waitForSelector('.quote-pick', { timeout: 2000 })
    return true
  } catch {
    // The drag did not become a selection here; select the same line's end as
    // a range instead, which the chip listens to the same way.
  }
  const set = await page.evaluate(() => {
    const node = [...document.querySelectorAll('.file-sheet p')].find((element) =>
      element.textContent.includes('未知数多于方程')
    )
    const text = node?.firstChild
    if (!text || text.nodeType !== Node.TEXT_NODE) return false
    const range = document.createRange()
    range.selectNodeContents(text)
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
    if (!rects.length) return false
    // The end of the first line: the last character whose rect starts on it.
    const lineTop = rects[0].top
    const lineRight = Math.max(
      ...rects.filter((rect) => Math.abs(rect.top - lineTop) < 1).map((rect) => rect.right)
    )
    let end = 0
    for (let index = 0; index < text.length; index += 1) {
      const probe = document.createRange()
      probe.setStart(text, index)
      probe.setEnd(text, index + 1)
      const rect = probe.getBoundingClientRect()
      if (rect.width > 0 && Math.abs(rect.top - lineTop) < 1 && rect.right <= lineRight + 0.5)
        end = index + 1
    }
    if (!end) return false
    range.setStart(text, 0)
    range.setEnd(text, end)
    const selection = window.getSelection()
    if (!selection) return false
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  })
  if (!set) return false
  try {
    await page.waitForSelector('.quote-pick', { timeout: 3000 })
    return true
  } catch {
    return false
  }
}


test('对话页：标题、正文和输入框同一条左沿', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-edges')
  await atSize(page, 1280, 800)
  await openBranch(page)

  const layouts = [
    { name: '1280', width: 1280, height: 800, margin: false },
    { name: '1600', width: 1600, height: 1000, margin: false },
    { name: '1280 开分支栏', width: 1280, height: 800, margin: true }
  ]

  for (const layout of layouts) {
    await atSize(page, layout.width, layout.height)
    if (layout.margin) await openMargin(page)
    else await closeMargin(page)
    const measured = await edges(page)
    assert.ok(measured.title && measured.body && measured.composer, `${layout.name}：三个盒子都在`)
    const body = measured.body.left
    closeTo(`${layout.name} 标题`, measured.title.left, body)
    closeTo(`${layout.name} 输入框`, measured.composer.left, body)
    assert.ok(
      measured.title.right <= measured.composer.right + 1,
      `${layout.name}：标题文字没有越出正文列`
    )
    t.diagnostic(
      `${layout.name}: 标题 ${measured.title.left.toFixed(1)} / 正文 ${body.toFixed(1)} / 输入框 ${measured.composer.left.toFixed(1)}`
    )
  }
})

test('对话页：页头是不透明的纸，滚动的消息不从标题行里穿出来', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-head')
  await atSize(page, 1280, 800)
  await openBranch(page)
  await openMargin(page)

  // The middle of the thread: a message edge has to die under the head, not in
  // the title's own line box.
  await page.evaluate(() => {
    const scroller = document.querySelector('.pane-scroll')
    if (scroller) scroller.scrollTop = Math.round((scroller.scrollHeight - scroller.clientHeight) / 2)
  })
  // A scroll lays messages out and schedules the jump rail's stand-down; settle
  // waits for both.
  await settle(page)
  // The pointer is the other thing that can put marks over the head; out of the
  // conversation it cannot.
  await page.mouse.move(100, 400)
  await settle(page)

  const head = await page.evaluate(() => {
    const node = document.querySelector('.page-head')
    const title = document.querySelector('.page-title')
    if (!node || !title) return null
    const probe = document.createElement('span')
    probe.style.color = 'var(--paper)'
    document.body.append(probe)
    const paper = getComputedStyle(probe).color
    probe.remove()
    const rect = node.getBoundingClientRect()
    const titleRect = title.getBoundingClientRect()
    const inside = (el) => Boolean(el && node.contains(el))
    const hits = []
    const xs = [titleRect.left + 8, (titleRect.left + titleRect.right) / 2, titleRect.right - 40]
    // The rows a message edge used to land in: the first pixels below the title.
    for (const x of xs) {
      for (const offset of [1, 2, 3]) {
        const y = titleRect.bottom + offset
        const hit = document.elementFromPoint(x, y)
        hits.push({
          x,
          y,
          inside: inside(hit),
          what: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}` : 'none'
        })
      }
    }
    // And a grid over the whole head, so nothing else can be painted on top.
    for (let step = 0; step <= 4; step += 1) {
      const y = rect.top + 6 + ((rect.height - 12) * step) / 4
      for (const x of xs) {
        const hit = document.elementFromPoint(x, y)
        hits.push({
          x,
          y,
          inside: inside(hit),
          what: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}` : 'none'
        })
      }
    }
    return {
      background: getComputedStyle(node).backgroundColor,
      paper,
      head: { top: rect.top, bottom: rect.bottom },
      title: { top: titleRect.top, bottom: titleRect.bottom },
      hits
    }
  })

  assert.ok(head, '页头和标题都在')
  assert.equal(head.background, head.paper, '页头底色是不透明的 --paper')
  const under = head.head.bottom - head.title.bottom
  assert.ok(under >= 3.9, `标题行下方只有 ${under.toFixed(2)}px 纸面，消息边会落在标题行里`)
  for (const hit of head.hits) {
    assert.ok(
      hit.inside,
      `页头盒子内的点 (${hit.x.toFixed(1)}, ${hit.y.toFixed(1)}) 命中了 ${hit.what}，不是页头`
    )
  }
  t.diagnostic(
    `页头 ${head.head.top.toFixed(1)}–${head.head.bottom.toFixed(1)}，标题行底 ${head.title.bottom.toFixed(1)}，纸面 ${under.toFixed(1)}px`
  )
})

test('对话页：位置标记只在悬停或滚动时出现，且不压正文', { timeout: 150_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-rail')
  await atSize(page, 1280, 800)
  await openBranch(page)
  await openMargin(page)

  const railState = () =>
    page.evaluate(() => {
      const rail = document.querySelector('.jump-rail')
      const column = document.querySelector('.pane-scroll .thread-in')
      const frame = document.querySelector('.pane-frame')
      if (!rail || !column || !frame) return null
      const railRect = rail.getBoundingClientRect()
      const columnRect = column.getBoundingClientRect()
      const frameRect = frame.getBoundingClientRect()
      return {
        display: getComputedStyle(rail).display,
        opacity: getComputedStyle(rail).opacity,
        classes: rail.className,
        rail: { left: railRect.left, right: railRect.right, top: railRect.top, bottom: railRect.bottom },
        column: { left: columnRect.left, right: columnRect.right },
        frame: { left: frameRect.left, right: frameRect.right },
        ticks: [...rail.querySelectorAll('.jump-tick')].map((tick) => {
          const rect = tick.getBoundingClientRect()
          return { left: rect.left, right: rect.right }
        })
      }
    })

  // Rest: the pointer outside the conversation. The fade is a transition and
  // the stand-down is a pending timer, so `settle` returns only once both have
  // run — that is the "idle stretch" this case means.
  await page.mouse.move(100, 400)
  await settle(page)
  const rest = await railState()
  assert.ok(rest, '快速定位栏在')
  assert.equal(rest.opacity, '0', '静止时位置标记不可见')
  assert.notEqual(rest.display, 'none', '静止只是收起，不是把栏从布局里拿掉')

  // The pointer in the conversation reveals it.
  await page.mouse.move(650, 300)
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.jump-rail')).opacity === '1',
    undefined,
    { timeout: 3000 }
  )
  const hovered = await railState()
  assert.ok(hovered.ticks.length >= 2, '两轮以上才有位置标记')
  assert.equal(hovered.display, 'flex', '悬停时位置标记在布局里')
  assert.ok(
    hovered.rail.left >= hovered.column.right,
    `位置标记左边 ${hovered.rail.left.toFixed(1)} 压在正文列（右边 ${hovered.column.right.toFixed(1)}）上`
  )
  assert.ok(
    hovered.rail.right <= hovered.frame.right,
    '位置标记在最右侧的槽里，没有越出对话区'
  )
  for (const tick of hovered.ticks) {
    assert.ok(
      tick.left >= hovered.rail.left - 0.01 && tick.right <= hovered.rail.right + 0.01,
      '一个位置标记越出了栏的槽'
    )
  }

  // Scrolling alone brings them back, and a still pane takes them away again.
  // The pane may already be at one end (opening the branch bar keeps the answer
  // in view), so the move is toward the other end, not always "down".
  await page.mouse.move(100, 400)
  await settle(page)
  assert.equal((await railState()).opacity, '0', '离开并静止后收起')
  await page.evaluate(() => {
    const scroller = document.querySelector('.pane-scroll')
    if (!scroller) return
    scroller.scrollTop = scroller.scrollTop > 0 ? 0 : scroller.scrollHeight
  })
  // The reveal is the rail's own reaction to the scroll; the fade it starts is
  // what makes the rail visible to the reader.
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.jump-rail')).opacity === '1',
    undefined,
    { timeout: 3000 }
  )
  assert.equal((await railState()).opacity, '1', '滚动时出现')
  // The stand-down is a 700ms timer the rail schedules itself; `settle` waits
  // for a pending timer to run, so this is the rail's own idle stretch, not a
  // guess at it.
  await settle(page)
  assert.equal((await railState()).opacity, '0', '滚动停下 1 秒后不可见')

  // The narrowest column the app allows: the column gives the pen its strip on
  // both sides (U4), so the ticks always have their 24px beside the prose — and
  // the pen and the marks share that strip without touching.
  await atSize(page, 900, 800)
  await openMargin(page)
  const narrow = await railState()
  const slot = narrow.frame.right - narrow.column.right
  assert.ok(slot >= 24, `900px 布局的槽只有 ${slot.toFixed(1)}px，位置标记没有落脚处`)
  await page.mouse.move((narrow.frame.left + narrow.frame.right) / 2, 300)
  // The pointer stays in the pane, so nothing stands the marks down: the fade
  // is the only thing running.
  await settle(page)
  const atNarrow = await railState()
  assert.equal(atNarrow.display, 'flex', '900px 时位置标记仍在布局里')
  assert.ok(
    atNarrow.rail.left >= atNarrow.column.right,
    `900px：位置标记左边 ${atNarrow.rail.left.toFixed(1)} 压在正文列（右边 ${atNarrow.column.right.toFixed(1)}）上`
  )
  assert.ok(
    atNarrow.rail.right <= atNarrow.frame.right,
    `900px：位置标记右边 ${atNarrow.rail.right.toFixed(1)} 越出了对话区`
  )
  // The pen stands in the same strip, lower down: the two must not overlap.
  const pen = await boxOf(page, '.note-launch')
  assertApart('900px：位置标记与笔记按钮', atNarrow.rail, pen)
  t.diagnostic(
    `900px 槽 ${slot.toFixed(1)}px，列 ${atNarrow.column.left.toFixed(1)}–${atNarrow.column.right.toFixed(1)}，标记 ${atNarrow.rail.left.toFixed(1)}–${atNarrow.rail.right.toFixed(1)}，按钮 ${pen.left.toFixed(1)}–${pen.right.toFixed(1)}`
  )
})

/**
 * U4, the manuscript: the pen keeps its corner, so the column gives it a strip
 * of its own — the paper, the prose and the head row stop short of it on both
 * sides, so the paper keeps its centre and only a pane too narrow for the strip
 * makes the sheet narrower. The last line can be scrolled above the pen.
 */
test('文稿页：笔记按钮落在纸外，纸和页眉让出它的一条槽', { timeout: 180_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-note-slot-manuscript')
  await atSize(page, 1280, 800)
  await openManuscript(page)

  const layouts = [
    { name: '1280 右栏开', width: 1280, height: 800, margin: true },
    { name: '1280 右栏关', width: 1280, height: 800, margin: false },
    { name: '1600 右栏开', width: 1600, height: 1000, margin: true },
    { name: '1600 右栏关', width: 1600, height: 1000, margin: false }
  ]

  for (const layout of layouts) {
    await atSize(page, layout.width, layout.height)
    await rightColumn(page, layout.margin)
    const pane = await boxOf(page, '.page')
    const pen = await boxOf(page, '.note-launch')
    const paper = await boxOf(page, '.we-page')
    const prose = await boxOf(page, '.ProseMirror')
    const head = await boxOf(page, '.manuscript-head-row')
    const bar = await boxOf(page, '.we-bar')
    assert.ok(pane && pen && paper && prose && head && bar, `${layout.name}：盒子都在`)
    // Not one word, not the paper's own edge, and not the head row or the
    // toolbar: all of them end where the pen's strip begins.
    assertClear(`${layout.name} 正文`, pen, prose, 8)
    assertClear(`${layout.name} 纸面`, pen, paper, 8)
    assertClear(`${layout.name} 页眉`, pen, head, 8)
    assertClear(`${layout.name} 工具栏`, pen, bar, 8)
    // The strip is taken on both sides, so the sheet keeps its centre: a paper
    // pushed left would read as an off-centre page, which is a defect of its own.
    const off = paper.left - pane.left - (pane.right - paper.right)
    assert.ok(
      Math.abs(off) <= 1,
      `${layout.name}：纸左空 ${(paper.left - pane.left).toFixed(1)}、右空 ${(
        pane.right - paper.right
      ).toFixed(1)}，纸不在中栏里居中`
    )
    // And the head row, the toolbar and the paper share one column, which is
    // what the sheet's own left margin is drawn from.
    assert.ok(
      Math.abs(head.left - paper.left) <= 1 && Math.abs(bar.left - paper.left) <= 1,
      `${layout.name}：页眉左沿 ${head.left.toFixed(1)}、工具栏 ${bar.left.toFixed(1)}、纸 ${paper.left.toFixed(1)} 不在一条线上`
    )
    t.diagnostic(
      `${layout.name}: 纸 ${round(paper.left)}–${round(paper.right)}，正文右 ${round(prose.right)}，按钮 ${round(pen.left)}–${round(pen.right)}，槽 ${round(pen.left - prose.right)}`
    )
  }

  // Scrolled to its end, the document's last block clears the pen: the reader
  // can always put the last line above the button.
  await atSize(page, 1280, 800)
  await rightColumn(page, true)
  await scrollToEnd(page, '.we-scroll')
  const end = await page.evaluate(() => {
    const blocks = document.querySelectorAll('.ProseMirror > *')
    const last = blocks[blocks.length - 1]?.getBoundingClientRect()
    const pen = document.querySelector('.note-launch')?.getBoundingClientRect()
    return last && pen ? { last: last.bottom, penTop: pen.top } : null
  })
  assert.ok(end, '滚到底后量到了最后一块和笔记按钮')
  assert.ok(
    end.last <= end.penTop,
    `滚到底时最后一块下沿 ${end.last.toFixed(1)} 落在笔记按钮（上沿 ${end.penTop.toFixed(1)}）下面`
  )
  t.diagnostic(`滚到底：最后一块下沿 ${round(end.last)}，按钮上沿 ${round(end.penTop)}`)
})

/**
 * U4, the conversation: with the branch bar open the pane is at its narrowest,
 * and the pen used to land on a reply's action row. The column, the title and
 * the composer now end where the pen's strip begins, and the last row can be
 * scrolled above the pen.
 */
test('对话页：开分支栏时笔记按钮不压在正文列上', { timeout: 150_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-note-slot-conversation')
  await atSize(page, 1280, 800)
  await openBranch(page)
  await openMargin(page)

  for (const layout of [
    { name: '1280 开分支栏', width: 1280, height: 800 },
    { name: '1600 开分支栏', width: 1600, height: 1000 }
  ]) {
    await atSize(page, layout.width, layout.height)
    await openMargin(page)
    const pane = await boxOf(page, '.page')
    const pen = await boxOf(page, '.note-launch')
    const column = await boxOf(page, '.thread-in')
    const title = await boxOf(page, '.page-title')
    const composer = await boxOf(page, '.composer-page .composer-box')
    assert.ok(pane && pen && column && title && composer, `${layout.name}：盒子都在`)
    assertClear(`${layout.name} 正文列`, pen, column, 8)
    assertClear(`${layout.name} 标题`, pen, title, 8)
    assertClear(`${layout.name} 输入框`, pen, composer, 8)
    // The action rows are what the pen used to sit on: they are inside the
    // column, so none of them may reach the pen either.
    const acts = await page.evaluate(() =>
      [...document.querySelectorAll('.msg-acts')].map((node) => {
        const rect = node.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }
      })
    )
    assert.ok(acts.length > 0, `${layout.name}：量到了消息操作行`)
    for (const act of acts) assertApart(`${layout.name} 消息操作行`, act, pen)
    // One left edge for the title, the prose and the composer, with the branch
    // bar open (U2).
    closeTo(`${layout.name} 标题`, title.left, column.left)
    closeTo(`${layout.name} 输入框`, composer.left, column.left)
    // The column keeps its centre: the strip is taken on both sides.
    const off = column.left - pane.left - (pane.right - column.right)
    assert.ok(
      Math.abs(off) <= 1,
      `${layout.name}：正文列左空 ${(column.left - pane.left).toFixed(1)}、右空 ${(
        pane.right - column.right
      ).toFixed(1)}，列不在中栏里居中`
    )
    t.diagnostic(
      `${layout.name}: 列 ${round(column.left)}–${round(column.right)}，按钮 ${round(pen.left)}–${round(pen.right)}，槽 ${round(pen.left - column.right)}`
    )
  }

  await atSize(page, 1280, 800)
  await openMargin(page)
  await scrollToEnd(page, '.page > .pane-frame > .pane-scroll')
  const end = await page.evaluate(() => {
    const column = document.querySelector('.thread-in')?.getBoundingClientRect()
    const pen = document.querySelector('.note-launch')?.getBoundingClientRect()
    return column && pen ? { column: column.bottom, penTop: pen.top } : null
  })
  assert.ok(end, '滚到底后量到了正文列和笔记按钮')
  assert.ok(
    end.column <= end.penTop,
    `滚到底时正文列下沿 ${end.column.toFixed(1)} 落在笔记按钮（上沿 ${end.penTop.toFixed(1)}）下面`
  )
  // And the room is the rule's own: the scroller keeps the pen's height plus
  // 16px below its last row, not just enough to miss it.
  const clearance = await page.evaluate(() => {
    const scroller = document.querySelector('.page > .pane-frame > .pane-scroll')
    const pen = document.querySelector('.note-launch')
    return scroller && pen
      ? {
          pad: parseFloat(getComputedStyle(scroller).paddingBottom),
          height: pen.getBoundingClientRect().height
        }
      : null
  })
  assert.ok(clearance, '量到了滚动容器和笔记按钮')
  assert.ok(
    clearance.pad >= clearance.height + 16 - 0.5,
    `滚动内容底部只留了 ${clearance.pad.toFixed(1)}px，按钮高 ${clearance.height.toFixed(1)}px，需要 + 16px`
  )
  t.diagnostic(
    `滚到底：列下沿 ${round(end.column)}，按钮上沿 ${round(end.penTop)}；底部留白 ${round(clearance.pad)}px（按钮高 ${round(clearance.height)}px）`
  )
})

/**
 * U9, the file: the 引用 chip hangs under the selection's end, and the paper's
 * right edge is the end of the page — the chip never straddles it. The passage
 * is chosen to end on the line's own right edge, where the unchamped
 * placement would cross.
 */
test('文件页：「引用」浮钮完全落在纸内', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-pick-chip')
  await openReadingFile(page)

  let picked = false
  for (const layout of [
    { name: '1280', width: 1280, height: 800 },
    { name: '1600', width: 1600, height: 1000 }
  ]) {
    await atSize(page, layout.width, layout.height)
    await page.waitForSelector('.file-sheet [data-src]', { timeout: 15000 })
    await settle(page)
    picked = await selectLineEnd(page)
    t.diagnostic(`${layout.name}：选中了一段靠右的文字 ${picked}`)
    if (!picked) continue
    const paper = await boxOf(page, '.file-sheet')
    const chip = await boxOf(page, '.quote-pick')
    assert.ok(paper && chip, `${layout.name}：纸和浮钮都在`)
    assert.ok(
      chip.right <= paper.right - 8 + 0.01,
      `${layout.name}：浮钮右沿 ${chip.right.toFixed(1)} 越过了纸的右沿 ${paper.right.toFixed(1)}（差 ${round(
        chip.right - paper.right
      )}px）`
    )
    assert.ok(
      chip.left >= paper.left + 8 - 0.01,
      `${layout.name}：浮钮左沿 ${chip.left.toFixed(1)} 越到了纸的左沿 ${paper.left.toFixed(1)} 外`
    )
    const selectionRight = await page.evaluate(() => {
      const range = window.getSelection()?.getRangeAt(0)
      if (!range) return null
      const rects = range.getClientRects()
      return rects[rects.length - 1]?.right ?? null
    })
    t.diagnostic(
      `${layout.name}: 纸 ${round(paper.left)}–${round(paper.right)}，浮钮 ${round(chip.left)}–${round(
        chip.right
      )}，选区右沿 ${selectionRight?.toFixed(1)}`
    )
    // The passage is released before the next layout: clearing the selection is
    // what takes the chip away (Escape here would close the file as well).
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    // Waiting for the chip to leave is the exit animation's own end, so there is
    // nothing left to wait for.
    await page.waitForFunction(() => !document.querySelector('.quote-pick'), undefined, {
      timeout: 3000
    })
  }
  assert.ok(picked, '文件页里选中了一段靠右的文字')
})

/**
 * The composer's three pickers, read as the reader sees them: the row's own
 * width, whether it is in its narrow state, and for each button its visible
 * text beside the label the app holds for it (`textContent` survives the CSS
 * that hides it) — so "a whole name or no name" can be checked without knowing
 * what the names are.
 */
function picksOf(page, within) {
  return page.evaluate((selector) => {
    const box = (el) => {
      if (!el) return null
      const rect = el.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width, height: rect.height }
    }
    const row = document.querySelector(`${selector} .composer-picks`)
    if (!row) return null
    return {
      width: document.querySelector(selector)?.getBoundingClientRect().width ?? 0,
      narrow: row.getAttribute('data-narrow'),
      chips: [...row.querySelectorAll('.select-button')].map((button) => {
        const value = button.querySelector('.select-value')
        return {
          visible: button.innerText.trim(),
          label: value?.textContent?.trim() ?? '',
          aria: button.getAttribute('aria-label') ?? '',
          name: button.getAttribute('data-name') ?? '',
          title: button.getAttribute('title'),
          icon: box(button.querySelector('.select-icon')),
          valueDisplay: value ? getComputedStyle(value).display : null,
          truncated: value ? value.scrollWidth > value.clientWidth + 1 : false,
          box: box(button)
        }
      })
    }
  }, within)
}

/**
 * U5, the right column's composer foot: a picker shows its whole name or its
 * glyph alone — never the first character of the name, which said nothing. The
 * name that left stays reachable: it is in the button's own hover tip and the
 * aria-label still names the control.
 */
function assertPickerNames(state, label) {
  assert.ok(state, `${label}：没有输入框的选择条`)
  assert.ok(state.chips.length >= 2, `${label}：只有 ${state.chips.length} 个选择控件`)
  state.chips.forEach((chip, index) => {
    const one = `${label}：第 ${index + 1} 个控件`
    assert.ok(chip.aria.trim(), `${one}没有 aria-label`)
    assert.ok(chip.name.trim(), `${one}没有悬停名称（data-name）`)
    assert.equal(chip.title, null, `${one}还有原生 title，会和悬停提示叠成两个`)
    assert.ok(chip.label, `${one}没有完整名称`)
    assert.ok(chip.label.length > 1, `${one}的名称是一字「${chip.label}」`)
    assert.ok(chip.name.includes(chip.label), `${one}的悬停提示「${chip.name}」里没有完整名称「${chip.label}」`)
    if (chip.visible === '') {
      assert.equal(chip.valueDisplay, 'none', `${one}的文字层还占着位置`)
      assert.ok(
        chip.icon && chip.icon.width >= 12 && chip.icon.height >= 12,
        `${one}缩得只剩空白：图标 ${JSON.stringify(chip.icon)}`
      )
    } else {
      assert.equal(chip.visible, chip.label, `${one}显示「${chip.visible}」，不是完整名称「${chip.label}」`)
      assert.equal(chip.truncated, false, `${one}的名称被截断`)
    }
  })
  return state
}

/** The margin's branch conversation, where the three pickers are on screen. */
async function openBranchColumn(page) {
  await switchTo(page, TOUR.session.branch)
  await page.waitForSelector('.msg-reply', { timeout: 10000 })
  await page.waitForSelector('.branch-bar-toggle', { timeout: 5000 })
  await act(page, 'click:page-head control=分支栏')
  await page.waitForSelector('.margin', { timeout: 5000 })
  await settle(page)
  await page.locator('.page .msg-reply .fork-glyph').last().click({ timeout: 5000 })
  await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
  // The aside slides in over the conversation; the picks row's narrow state is
  // decided from that width, so the measurement waits for the column to stop.
  await settle(page)
}

test('右栏输入框：预设与权限要么是完整名称，要么只剩图标', { timeout: 180_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-picks')
  await atSize(page, 1280, 800)

  // The file page's conversation column: ~360px of composer beside the paper.
  await openReadingFile(page)
  await rightColumn(page, true)
  const narrowColumn = assertPickerNames(
    await picksOf(page, '.composer-margin'),
    '文件页右栏 360px'
  )
  assert.ok(
    narrowColumn.width > 300 && narrowColumn.width < 400,
    `右栏是 ${round(narrowColumn.width)}px，不是 360 左右`
  )
  t.diagnostic(
    `文件页右栏 ${round(narrowColumn.width)}px：${narrowColumn.chips.map((chip) => chip.visible || `〔图标〕${chip.label}`).join(' / ')}`
  )
  await page.locator('.file-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.file-head'), undefined, {
    timeout: 10000
  })
  // Closing the file hands the column back through an animation.
  await settle(page)

  // The same column at its narrow end, with a branch's three pickers: there
  // the names leave and the glyphs alone stay.
  await openBranchColumn(page)
  await atSize(page, 900, 800)
  await page.waitForFunction(
    () =>
      document
        .querySelector('.margin .composer-margin .composer-picks')
        ?.getAttribute('data-narrow') === 'true',
    undefined,
    { timeout: 5000 }
  )
  // The narrow state swaps the names for glyphs; settling waits for that swap
  // and the boxes it moves.
  await settle(page)
  const icons = assertPickerNames(await picksOf(page, '.margin .composer-margin'), '分支右栏 330px')
  assert.equal(icons.narrow, 'true', '分支右栏的选择条没有进入窄态')
  icons.chips.forEach((chip, index) => {
    assert.equal(chip.visible, '', `分支右栏第 ${index + 1} 个控件还显示着「${chip.visible}」`)
    assert.ok(chip.box && chip.box.width >= 24 && chip.box.width <= 40, `分支右栏第 ${index + 1} 个控件不是图标按钮：${JSON.stringify(chip.box)}`)
  })
  t.diagnostic(
    `分支右栏 ${round(icons.width)}px：${icons.chips.map((chip) => `〔图标〕${chip.label}`).join(' / ')}`
  )
})

/**
 * U7, the history panel: every row one line tall, and the two number columns
 * ending on the same right edge in every row — `+1125 字` used to fold onto a
 * second line and push the row out of the column it belonged to.
 */
test('历史面板：每行单行，数字列右沿对齐', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-history')
  await atSize(page, 1280, 800)
  await openManuscript(page)
  await act(page, 'click:page-head control=历史')
  await page.waitForSelector('.history-panel', { timeout: 5000 })
  await page.waitForSelector('.history-row', { timeout: 5000 })
  // The panel opens with its own medium ease; measuring during it reads a
  // half-open panel, so the rows are measured once it has stopped.
  await settle(page)

  const panel = await page.evaluate(() => {
    const node = document.querySelector('.history-panel')
    return node ? { width: node.getBoundingClientRect().width, scroll: node.scrollWidth, client: node.clientWidth } : null
  })
  assert.ok(panel, '历史面板没有打开')
  assert.ok(
    panel.scroll <= panel.client,
    `历史面板横向溢出：内容 ${panel.scroll}px，面板 ${panel.client}px`
  )

  const rows = await page.evaluate(() => {
    const box = (el) => {
      const rect = el.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height }
    }
    const cell = (el) => {
      const style = getComputedStyle(el)
      return { box: box(el), lines: el.getClientRects().length, nowrap: style.whiteSpace, numeric: style.fontVariantNumeric }
    }
    return [...document.querySelectorAll('.history-row')].map((row) => ({
      box: box(row),
      time: cell(row.querySelector('.history-row-time')),
      words: cell(row.querySelector('.history-row-words')),
      delta: cell(row.querySelector('.history-row-delta')),
      deltaText: row.querySelector('.history-row-delta')?.textContent?.trim() ?? ''
    }))
  })
  assert.ok(rows.length >= 3, `只有 ${rows.length} 行历史`)
  t.diagnostic(`历史面板 ${round(panel.width)}px，${rows.length} 行：${rows.map((row) => row.deltaText).join(' / ')}`)

  const heights = rows.map((row) => row.box.height)
  assert.ok(
    Math.max(...heights) - Math.min(...heights) <= 1,
    `行高不一致：${heights.map(round).join(' / ')}px`
  )
  const longest = rows.reduce((best, row) => (row.deltaText.length > best.length ? row.deltaText : best), '')
  assert.ok(longest.length >= 5, `没有一行够长，测不到折行：${longest}`)

  for (const row of rows) {
    for (const [name, one] of [
      ['字数', row.words],
      ['变化', row.delta]
    ]) {
      assert.equal(one.lines, 1, `${name}列折成了 ${one.lines} 行（「${row.deltaText}」那一行）`)
      assert.equal(one.nowrap, 'nowrap', `${name}列允许折行`)
      assert.match(one.numeric, /tabular-nums/, `${name}列的数字不等宽`)
    }
  }

  const spread = (values) => Math.max(...values) - Math.min(...values)
  const wordsRights = rows.map((row) => row.words.box.right)
  const deltaRights = rows.map((row) => row.delta.box.right)
  const timeLefts = rows.map((row) => row.time.box.left)
  assert.ok(
    spread(wordsRights) <= 1,
    `字数列右沿不齐：${wordsRights.map(round).join(' / ')}`
  )
  assert.ok(spread(deltaRights) <= 1, `变化列右沿不齐：${deltaRights.map(round).join(' / ')}`)
  assert.ok(spread(timeLefts) <= 1, `时间列左沿不齐：${timeLefts.map(round).join(' / ')}`)
})

/**
 * Text boxes inside the filter's buttons — the ink, not the fill. The chip's
 * background bleeds 8px past the word on each side so the *word* lines up with
 * the title; measuring the boxes would measure that bleed as if it were space
 * between words (U11).
 */
function filterInk(page, selector) {
  return page.evaluate((one) => {
    const first = (el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node && !node.textContent.trim()) node = walker.nextNode()
      return node
    }
    return [...document.querySelectorAll(one)].map((button) => {
      const node = first(button)
      if (!node) return { text: button.textContent.trim(), left: null, right: null }
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      return {
        text: button.textContent.trim(),
        left: rect.left,
        right: rect.right,
        // The chip's own box, so the bleed can be told from the gap.
        boxLeft: button.getBoundingClientRect().left,
        boxRight: button.getBoundingClientRect().right
      }
    })
  }, selector)
}

/** Every gap between neighbouring words, and the spread that has to be ≤ 1. */
function assertEvenGaps(label, items, t) {
  assert.ok(items.length >= 2, `${label}：只有 ${items.length} 个筛选项`)
  for (const item of items) assert.ok(item.left !== null, `${label}：「${item.text}」没有量到字`)
  const gaps = []
  for (let at = 1; at < items.length; at += 1) gaps.push(items[at].left - items[at - 1].right)
  const spread = Math.max(...gaps) - Math.min(...gaps)
  t.diagnostic(`${label}：${items.map((item) => item.text).join(' / ')} 字间距 ${gaps.map(round).join(' / ')}px`)
  assert.ok(
    spread <= 1,
    `${label}：文字盒之间不等距，${gaps.map(round).join(' / ')}px（相差 ${round(spread)}px）`
  )
}

/**
 * U10/U11: the note panel's search box is its own tone above the list, and the
 * filter words are evenly spaced whether or not one of them is chosen. The
 * panel needs the 全部 scope: its search box only exists over the whole library.
 */
test('笔记面板：搜索框与悬停行不是同一种灰，筛选项文字等距', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-note-fills')
  await atSize(page, 1280, 800)
  await switchTo(page, TOUR.session.long)
  await page.waitForSelector('.note-launch', { timeout: 10000 })
  await act(page, 'click:note-button')
  await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
  await page.locator('.note-scope button', { hasText: '全部' }).click({ timeout: 5000 })
  await page.waitForSelector('.note-panel .note-row', { timeout: 10000 })
  // The scope switch cross-fades the list (search field in, the 本对话 rows out).
  await settle(page)

  // Hover a row first: the comparison the defect was about is a resting field
  // against the row under the pointer.
  await page.locator('.note-row').first().hover()
  // The hover tone is a transition; settling puts it at its end colour.
  await settle(page)
  const fills = await page.evaluate(() => {
    const style = (selector) => {
      const node = document.querySelector(selector)
      return node ? getComputedStyle(node).backgroundColor : null
    }
    return {
      search: style('.note-search input'),
      row: style('.note-row'),
      panel: style('.note-panel'),
      searchBox: document.querySelector('.note-search input')?.getBoundingClientRect() ?? null,
      rowBox: document.querySelector('.note-row')?.getBoundingClientRect() ?? null
    }
  })
  assert.ok(fills.search && fills.row, '搜索框和笔记行都在')
  t.diagnostic(`搜索框 ${fills.search} / 悬停行 ${fills.row}`)
  assert.notEqual(fills.search, fills.row, '搜索框与悬停行同一种灰，读成一块')
  // ...and neither is the sheet it sits on: a field that is the paper is a hole.
  assert.notEqual(fills.search, fills.panel, '搜索框与笔记纸同色，看不出是输入框')

  // U11: the two words of the scope row are measured the same way as the
  // library's filter, with the fill left out of it.
  assertEvenGaps('笔记范围', await filterInk(page, '.note-scope button'), t)

  await page.locator('.note-launch').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.note-panel.is-open'), undefined, {
    timeout: 5000
  })
})

/**
 * U11: 全部's chip bleeds 8px into the page margin so its *word* stands on the
 * title's line. The rule that keeps the row even is the gap between words, so
 * the chip is chosen and the unprefixed words are measured.
 */
test('论文库与文稿：筛选项文字等距，选中底色只向外出血', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-filter-gaps')
  await atSize(page, 1280, 800)

  for (const [label, entry] of [
    ['论文库', '论文库'],
    ['文稿', '文稿']
  ]) {
    await act(page, `click:rail-entry[${entry === '论文库' ? 0 : 1}]`)
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await page.waitForSelector('.library-filter button', { timeout: 10000 })
    // The chip's fill fades in; the ink is measured at rest.
    await settle(page)
    const items = await filterInk(page, '.library-filter button')
    assertEvenGaps(label, items, t)
    // The chosen chip's fill reaches past its word by its own 8px padding on
    // both sides, so the fill never pushes the words apart.
    const chip = await page.evaluate(() => {
      const button = document.querySelector('.library-filter button.is-on')
      if (!button) return null
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node && !node.textContent.trim()) node = walker.nextNode()
      const range = document.createRange()
      range.selectNodeContents(node)
      const ink = range.getBoundingClientRect()
      const box = button.getBoundingClientRect()
      return { left: box.left - ink.left, right: ink.right - box.right, pad: getComputedStyle(button).paddingLeft }
    })
    assert.ok(chip, `${label}：没有选中的筛选项`)
    assert.ok(
      chip.left <= 0 && chip.right <= 0,
      `${label}：选中底色把字包不住（左 ${round(-chip.left)}px、右 ${round(-chip.right)}px 的出血）`
    )
    t.diagnostic(`${label}：选中底色左右出血 ${round(-chip.left)} / ${round(-chip.right)}px`)
  }
})

/**
 * U15: the head's actions are one pair — a shape, a height, a padding and an
 * edge each, with only the fill saying which one leads. The library carries a
 * single action, and it must wear the same box as the manuscript pair.
 */
test('页头动作按钮：同一种形状、高度、内边距与边框', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-head-actions')
  await atSize(page, 1280, 800)

  const shape = (selector) =>
    page.evaluate((one) => {
      const node = document.querySelector(one)
      if (!node) return null
      const rect = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return {
        height: rect.height,
        radius: style.borderTopLeftRadius,
        border: style.borderTopWidth,
        padding: style.padding,
        fill: style.backgroundColor,
        top: rect.top,
        bottom: rect.bottom
      }
    }, selector)

  const compare = (label, one, other) => {
    assert.ok(one && other, `${label}：没有量到按钮`)
    for (const [name, a, b] of [
      ['高度', one.height, other.height],
      ['圆角', one.radius, other.radius],
      ['边框宽度', one.border, other.border],
      ['内边距', one.padding, other.padding],
      ['顶', one.top, other.top],
      ['底', one.bottom, other.bottom]
    ]) {
      assert.equal(a, b, `${label}：两个按钮的${name}不同（${a} vs ${b}）`)
    }
    // Two buttons of one pair, not two states of one button.
    assert.notEqual(one.fill, other.fill, `${label}：主动作与次动作没有区分`)
    t.diagnostic(`${label}：高 ${round(one.height)}，边框 ${one.border}，内边距 ${one.padding}`)
  }

  await page.waitForSelector('.rail-entry[aria-label="文稿"]', { timeout: 10000 })
  await act(page, 'click:rail-entry[1]')
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  await page.waitForSelector('.library-import', { timeout: 10000 })
  await settle(page)
  compare('文稿 新建文稿 / 导入 Word', await shape('.library-import'), await shape('.manuscript-import-button'))
  const manuscript = await shape('.library-import')

  await act(page, 'click:rail-entry[0]')
  await page.waitForSelector('.library-sheet', { timeout: 10000 })
  await page.waitForSelector('.library-import', { timeout: 10000 })
  await settle(page)
  const library = await shape('.library-import')
  assert.ok(library, '论文库：没有量到 导入')
  for (const [name, a, b] of [
    ['高度', library.height, manuscript.height],
    ['圆角', library.radius, manuscript.radius],
    ['边框宽度', library.border, manuscript.border],
    ['内边距', library.padding, manuscript.padding]
  ]) {
    assert.equal(a, b, `论文库 导入 与 文稿页头按钮的${name}不同（${a} vs ${b}）`)
  }
  t.diagnostic(
    `论文库 导入：高 ${round(library.height)}，边框 ${library.border}，内边距 ${library.padding}`
  )
})

/**
 * U16: the rail has one solid fill, and it marks what the middle column shows.
 * A conversation the right column is using is bold words and no fill, so two
 * places can never both read as "here".
 */
test('左栏：只有一处实心选中，属于中栏当前显示的东西', { timeout: 150_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-rail-here')
  await atSize(page, 1280, 800)

  /** Rows with a fill of their own, and the conversation whose words are bold. */
  const state = () =>
    page.evaluate(() => {
      const filled = []
      for (const node of document.querySelectorAll('.rail-entry, .rail-item')) {
        const background = getComputedStyle(node).backgroundColor
        const transparent = background === 'rgba(0, 0, 0, 0)' || background === 'transparent'
        if (!transparent) {
          filled.push({
            label:
              node.getAttribute('aria-label') ??
              node.querySelector('.rail-title')?.textContent?.trim() ??
              node.className,
            id: node.getAttribute('data-session-id'),
            background
          })
        }
      }
      const bold = [...document.querySelectorAll('.rail-item')]
        .filter((node) => Number(getComputedStyle(node.querySelector('.rail-title') ?? node).fontWeight) >= 500)
        .map((node) => ({
          id: node.getAttribute('data-session-id'),
          filled: !(
            getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)' ||
            getComputedStyle(node).backgroundColor === 'transparent'
          )
        }))
      return { filled, bold }
    })

  // The library: the middle column is a list, so the rail's one fill is the
  // library's own entry — even though the right column is using a conversation.
  await act(page, 'click:rail-entry[0]')
  await page.waitForSelector('.library-sheet', { timeout: 10000 })
  // The fill crosses from one rail row to another through a transition.
  await settle(page)
  const library = await state()
  t.diagnostic(`论文库页：实心 ${library.filled.map((row) => row.label).join(' / ') || '无'}`)
  assert.equal(library.filled.length, 1, `论文库页左栏有 ${library.filled.length} 处实心底色`)
  assert.equal(library.filled[0].label, '论文库', '论文库页的实心底色不在 论文库 上')

  // A conversation in the middle column: its row takes the fill over, and the
  // library entry gives it up.
  await switchTo(page, TOUR.session.long)
  await page.waitForSelector('.composer-page', { timeout: 10000 })
  await settle(page)
  const conversation = await state()
  t.diagnostic(
    `对话页：实心 ${conversation.filled.map((row) => row.label).join(' / ') || '无'}，加粗 ${conversation.bold.map((row) => row.id).join(' / ') || '无'}`
  )
  assert.equal(conversation.filled.length, 1, `对话页左栏有 ${conversation.filled.length} 处实心底色`)
  assert.equal(conversation.filled[0].id, TOUR.session.long, '对话页的实心底色不在中栏这场对话上')
  assert.ok(
    conversation.bold.some((row) => row.id === TOUR.session.long),
    '中栏这场对话在左栏里没有加粗'
  )

  // The right column using one conversation beside a document: the used row is
  // bold and unfilled, and the fill stays with the manuscript. The manuscript
  // opens beside its own project's conversation, which the rail does list.
  await openManuscript(page)
  await rightColumn(page, true)
  const beside = await state()
  t.diagnostic(
    `文稿页：实心 ${beside.filled.map((row) => row.label).join(' / ') || '无'}，加粗 ${beside.bold.map((row) => row.id).join(' / ') || '无'}`
  )
  assert.equal(beside.filled.length, 1, `文稿页左栏有 ${beside.filled.length} 处实心底色`)
  assert.equal(beside.filled[0].label, '文稿', '文稿页的实心底色不在 文稿 上')
  // The conversation the right column uses beside a manuscript is the
  // manuscript's own, which the rail does not list; whatever it is, nothing in
  // the rail may carry a fill for it.
  for (const row of beside.bold) assert.equal(row.filled, false, `加粗的对话 ${row.id} 还填着实心底色`)

  // ...and with a file open in the middle column the same holds: a file belongs
  // to its conversation, so that conversation takes the fill and the list
  // entries keep none.
  await openReadingFile(page)
  const file = await state()
  t.diagnostic(
    `文件页：实心 ${file.filled.map((row) => row.label).join(' / ') || '无'}，加粗 ${file.bold.map((row) => row.id).join(' / ') || '无'}`
  )
  assert.equal(file.filled.length, 1, `文件页左栏有 ${file.filled.length} 处实心底色`)
  assert.equal(file.filled[0].id, TOUR.session.project, '文件页的实心底色不在它所属的对话上')
  // The right column beside the file uses that same conversation, and the rail
  // marks it with weight: the solid fill is the middle column's, alone.
  assert.ok(
    file.bold.some((row) => row.id === TOUR.session.project),
    '文件页右栏正在用的对话在左栏里没有加粗'
  )
})

/**
 * The lead's rule (2026-12-02): a middle-column scroller spans the column, and
 * anything that gives the note pen its strip is padding inside it. An inset
 * scroller cut the sheet's shadow on its own edge and read as a hard grey panel.
 */
test('中栏滚动容器与中栏同宽', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'ui-review-scrollers')
  await atSize(page, 1280, 800)

  const measure = () =>
    page.evaluate(() => {
      const pane = document.querySelector('.page')?.getBoundingClientRect()
      if (!pane) return null
      const scrollers = {}
      for (const selector of ['.pane-scroll', '.file-scroll', '.library-scroll', '.we-scroll']) {
        // A `.pane-scroll` also belongs to the right column's conversation; the
        // rule is about the middle column's own scroller.
        const node = document.querySelector(`.page .pane-frame > ${selector}, .page ${selector}`)
        if (!node || node.closest('[hidden]') || node.closest('.margin')) continue
        const rect = node.getBoundingClientRect()
        scrollers[selector] = { left: rect.left, right: rect.right }
      }
      return { pane: { left: pane.left, right: pane.right }, scrollers }
    })

  const assertSame = (label, measured) => {
    assert.ok(measured, `${label}：没有量到中栏`)
    const names = Object.keys(measured.scrollers)
    assert.ok(names.length > 0, `${label}：没有滚动容器`)
    for (const name of names) {
      const one = measured.scrollers[name]
      assert.ok(
        Math.abs(one.left - measured.pane.left) <= 0.5 &&
          Math.abs(one.right - measured.pane.right) <= 0.5,
        `${label}：${name} ${round(one.left)}–${round(one.right)} 与中栏 ${round(
          measured.pane.left
        )}–${round(measured.pane.right)} 不同宽`
      )
    }
    t.diagnostic(
      `${label}：${names.map((name) => `${name} ${round(measured.scrollers[name].left)}–${round(measured.scrollers[name].right)}`).join('，')}（中栏 ${round(measured.pane.left)}–${round(measured.pane.right)}）`
    )
  }

  // The conversation, then the same with the branch bar open — the narrowest
  // column, where the pen's strip is the widest share of the pane.
  assertSame('对话页', await measure())
  await openMargin(page)
  assertSame('对话页 开分支栏', await measure())
  await closeMargin(page)

  await openReadingFile(page)
  assertSame('文件页', await measure())

  await act(page, 'click:rail-entry[0]')
  await page.waitForSelector('.library-sheet', { timeout: 10000 })
  // The rail and the pane swap places over a transition; the pane's width is
  // what this case measures.
  await settle(page)
  assertSame('论文库', await measure())

  await openManuscript(page)
  assertSame('文稿页', await measure())
  await rightColumn(page, true)
  assertSame('文稿页 右栏开', await measure())
})
