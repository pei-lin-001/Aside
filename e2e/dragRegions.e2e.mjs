import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { launchApp, settle, waitUntil } from './harness.mjs'

/**
 * macOS runs without a title bar, so the empty strips of the rail, the page
 * head and the margin head are window-drag regions. A control inside one of
 * them is dead to the mouse unless it says `no-drag`: the system reads the
 * press as a drag and never delivers the click. Programmatic clicks in e2e go
 * through anyway, so this scenario reads computed styles instead of clicking.
 *
 * The rail's 论文库 / 笔记 / 文稿 were exactly that — a `<nav>` sitting between
 * two no-drag blocks, inheriting drag — and no scenario noticed. So every
 * surface where a drag region is on screen is opened here and walked: the six
 * main views, the branch bar, settings, the export menu, the reference picker
 * and the attachment viewer. Any interactive element inside a drag region whose
 * computed app-region is still `drag` fails the scenario with its view, its
 * class and the region it sits in.
 */

const INTERACTIVE = 'button, a, input, select, textarea, [role="button"], [tabindex]'

// A 1×1 PNG stored under its content address, so the attachment viewer has a
// picture of its own to open and does not depend on the clipboard.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64'
)
const PNG_ID = createHash('sha256').update(PNG).digest('hex')
const IMAGE = {
  id: PNG_ID,
  kind: 'image',
  name: 'dot.png',
  mime: 'image/png',
  size: PNG.length,
  width: 1,
  height: 1
}

/**
 * One surface's answer: how many drag regions and controls it had, and which
 * controls still compute to drag. `regions === 0` means the walk saw nothing to
 * judge, which is a hole in the guard rather than a pass.
 */
async function scan(page, view) {
  const result = await page.evaluate((selector) => {
    const describe = (el) =>
      el.tagName.toLowerCase() + [...el.classList].map((name) => `.${name}`).join('')
    const violations = []
    const seen = new Set()
    let regions = 0
    let controls = 0
    for (const region of document.querySelectorAll('*')) {
      if (region.getClientRects().length === 0) continue
      if (getComputedStyle(region).webkitAppRegion !== 'drag') continue
      regions += 1
      // Only the region itself counts as a control when it matches: a drag
      // region is not a control merely by being one.
      const candidates = region.matches(selector)
        ? [region, ...region.querySelectorAll(selector)]
        : [...region.querySelectorAll(selector)]
      for (const el of candidates) {
        if (seen.has(el)) continue
        seen.add(el)
        if (el.getClientRects().length === 0) continue
        controls += 1
        if (getComputedStyle(el).webkitAppRegion !== 'drag') continue
        violations.push({
          region: describe(region),
          control: describe(el),
          label: (el.getAttribute('aria-label') || el.textContent || '')
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 40)
        })
      }
    }
    return { regions, controls, violations }
  }, INTERACTIVE)
  return { view, ...result }
}

/**
 * The injection's own proof, read back from the page rather than trusted.
 *
 * A negative run that is green proves nothing about the guard unless the
 * injection changed what the guard reads. Both shapes here are exactly the two
 * ways that has gone wrong: `drag !important` that the global `no-drag` floor
 * outranks, and `remove()` on nodes that were not there yet. So when a negative
 * mode is on, this reads the fact the sample would read and fails if it did not
 * change — the injection is then reported as a no-op instead of as a pass.
 *
 * With no mode on it is one `querySelector` total and returns.
 */
async function assertInjectionTook(page) {
  const mode = process.env.ASIDE_DRAG_NEGATIVE
  if (!mode) return
  const fact = await page.evaluate(() => ({
    control: document.querySelector('.rail-new')
      ? getComputedStyle(document.querySelector('.rail-new')).webkitAppRegion
      : null,
    // A `.drag-strip` with no box is no drag surface: the sample skips it too.
    strips: [...document.querySelectorAll('.drag-strip')].filter(
      (node) => node.getClientRects().length > 0
    ).length
  }))
  console.log(
    `  注入 ${mode}：.rail-new 计算 ${fact.control ?? '（不在页上）'}，可见的 .drag-strip ${fact.strips} 个`
  )
  if (mode === 'control')
    assert.equal(
      fact.control,
      'drag',
      `ASIDE_DRAG_NEGATIVE=control 没有生效：.rail-new 仍计算为 ${fact.control}，这一跑不能算自证`
    )
  if (mode === 'noregion')
    assert.equal(
      fact.strips,
      0,
      `ASIDE_DRAG_NEGATIVE=noregion 没有生效：页上还有 ${fact.strips} 个能拖的 .drag-strip，这一跑不能算自证`
    )
}

test('macOS 拖窗区：每个可交互控件都必须是 no-drag', { timeout: 60_000 }, async (t) => {
  // The rules are written for `[data-platform='darwin']`; elsewhere there is
  // no drag strip and nothing to judge.
  if (process.platform !== 'darwin') {
    t.skip('macOS 的拖窗规则')
    return
  }

  const app = await launchApp({
    label: 'drag-regions',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(
        userData,
        makeSession({
          id: 'conv-a',
          title: '写作',
          projectId: 'p1',
          // A question with an attachment and an answer: the branch bar needs
          // a message to list, the viewer needs an image to open.
          nodes: {
            q1: { id: 'q1', role: 'user', content: '这张图说明什么？', attachments: [IMAGE] },
            a1: { id: 'a1', role: 'assistant', content: '一个点。' }
          }
        })
      )
      await mkdir(join(userData, 'attachments'), { recursive: true })
      await writeFile(join(userData, 'attachments', `${PNG_ID}.png`), PNG)
      // `folder` is the harness's project: notes.md is inside, and the
      // manuscript lives beside it under 文稿/.
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: folder }))
      await writeManuscript(folder, '开题报告', manuscript('开题报告', '正文'))
    }
  })
  t.after(() => app.close())

  const reports = []
  try {
    const { page } = app
    await page.waitForSelector('.rail-mark', { timeout: 20000 })

    // The guard's own proof that it can fail, in the two shapes it can pass on.
    //
    //  `control`: put `drag` back on a control. `!important` is what a control
    //  needs to win: the global rule at the bottom of the sheet (`:is(button,
    //  …) { no-drag }`) is the floor under every control, so a plain `drag` on
    //  a button changes nothing at all — an injection that passes is not a
    //  proof. This is the shape that broke the rail's 论文库 / 笔记 / 文稿.
    //
    //  `noregion`: take every `.drag-strip` away. The sample then walks a page
    //  with nothing to drag the window by, which is the other way this guard
    //  can lie: with no region on screen the violation list is empty for the
    //  wrong reason, and only the `regions === 0` assertion can say so. Hidden
    //  with a sheet rather than removed from the DOM: removing the nodes is put
    //  back by React the moment a view remounts its head, so half the walk
    //  would be judging the fixed page and only the first two views would go
    //  red. A hidden strip stays hidden for the whole run.
    //
    // `ASIDE_DRAG_NEGATIVE=1` and `=edge` belong to the window-level sample
    // below and must stay no-ops here.
    if (process.env.ASIDE_DRAG_NEGATIVE === 'control')
      await page.addStyleTag({
        content: "[data-platform='darwin'] .rail-new { -webkit-app-region: drag !important }"
      })
    if (process.env.ASIDE_DRAG_NEGATIVE === 'noregion')
      await page.addStyleTag({
        content: "[data-platform='darwin'] .drag-strip { display: none !important }"
      })

    // 对话
    await page.waitForSelector('.composer-page textarea.composer-input', { timeout: 20000 })
    await page.waitForSelector('.attach-single', { timeout: 10000 })
    // The injected shape has to be on screen before the walk judges it, or the
    // first page is judged against the page as it was and the injection only
    // starts reporting from the second view on.
    await settle(page)
    await assertInjectionTook(page)
    reports.push(await scan(page, '对话'))

    // 附件查看器
    await page.locator('.attach-single').click()
    await page.waitForSelector('.attach-viewer', { timeout: 5000 })
    // The viewer is a popover that fades in; the injection has to be in force
    // over it before it is judged, and a scan taken mid-crossfade reads the
    // wrong page.
    await settle(page)
    reports.push(await scan(page, '附件查看器'))
    await page.locator('.attach-viewer-close').click()
    await page.waitForFunction(() => !document.querySelector('.attach-viewer'), undefined, {
      timeout: 5000
    })

    // 分支栏 (⌘⇧B)
    await page.keyboard.press('Meta+Shift+B')
    await page.waitForSelector('.branch-bar-title', { timeout: 5000 })
    // The bar slides in; the styles below are read off boxes that are still
    // moving until it stops.
    await settle(page)
    reports.push(await scan(page, '分支栏'))
    await page.keyboard.press('Meta+Shift+B')
    await page.waitForFunction(() => !document.querySelector('.margin'), undefined, {
      timeout: 5000
    })

    // 文件: the rail's popover opens a file from the project.
    await page.locator('[data-browser-anchor="p1"]').click()
    await page.waitForSelector('.browser .doc-row', { timeout: 10000 })
    await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
    await page.waitForSelector('.file-head', { timeout: 10000 })
    await settle(page)
    reports.push(await scan(page, '文件'))

    // 论文库
    await page.locator('.rail-entry[aria-label="论文库"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await settle(page)
    reports.push(await scan(page, '论文库'))

    // 笔记: the floating launcher is its only door — the rail has no entry for it.
    assert.equal(
      await page.locator('.rail-entry[aria-label="笔记"]').count(),
      0,
      '左栏不该再有「笔记」入口'
    )
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await settle(page)
    reports.push(await scan(page, '笔记'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.note-panel.is-open'), undefined, {
      timeout: 5000
    })

    // 文稿列表
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await settle(page)
    reports.push(await scan(page, '文稿列表'))

    // 文稿编辑
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 10000 })
    await settle(page)
    reports.push(await scan(page, '文稿编辑'))

    // 导出菜单
    await page.locator('.manuscript-export').click()
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await settle(page)
    reports.push(await scan(page, '导出菜单'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.manuscript-export-menu'), undefined, {
      timeout: 5000
    })

    // 文献浮层, a row of the toolbar's 插入 menu (`[data-insert="cite"]`); a bar
    // narrow enough to fold 插入 keeps the same row in 更多.
    const insertButton = '.we-bar-button[aria-label="插入"]'
    const onRow = await page.evaluate(
      (selector) => Boolean(document.querySelector(selector)?.offsetParent),
      insertButton
    )
    if (onRow) {
      await page.locator(insertButton).click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
      await page.locator('[data-insert="cite"]').click({ timeout: 5000 })
    } else {
      await page.locator('.we-bar-more button').click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
      await page.locator('.we-menu-more .we-menu-item', { hasText: '引用文献' }).click({ timeout: 5000 })
    }
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await settle(page)
    reports.push(await scan(page, '文献浮层'))
    await page.locator('.reference-close').click()
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
      timeout: 5000
    })

    // 设置面板
    await page.locator('.rail-settings').click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await settle(page)
    reports.push(await scan(page, '设置'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.sheet'), undefined, { timeout: 5000 })

    const empty = reports.filter((report) => report.regions === 0).map((report) => report.view)
    assert.deepEqual(empty, [], `这些视图里没有找到拖窗区域，守卫会空过：${empty.join('、')}`)

    const violations = reports.flatMap((report) =>
      report.violations.map((violation) => ({ view: report.view, ...violation }))
    )
    assert.deepEqual(
      violations,
      [],
      [
        '拖窗区里的控件仍然计算为 drag，鼠标点不动：',
        ...violations.map(
          (item) => `· ${item.view}：${item.control}「${item.label}」在 ${item.region} 里`
        )
      ].join('\n')
    )
  } catch (error) {
    console.log(await app.screenshot('drag-regions-fail'))
    throw error
  }
})

// --- what the window thinks, not what the page computes ---------------------
//
// Everything above reads computed styles. That catches an element that inherits
// `drag`, and it cannot catch the failure the reader hit: `.page-head::after`
// (the 24px fade under the head) inherited `drag` and hung over the top of the
// editor toolbar, so the upper half of every button's box was a window-drag
// strip. The buttons still computed `no-drag` themselves, still answered
// `elementFromPoint` and `:hover` from the style engine, and still took
// Playwright's clicks — while a real press was taken by the window manager and
// the pointer got no hover at all over that half.
//
// A style walk cannot see it because it asks each element about itself, and the
// strip belongs to an ancestor's pseudo-element painted over it. Chromium's
// rule is a paint-order subtraction: add every `drag` box, subtract every
// `no-drag` box. The only trustworthy answer to "is this point draggable" comes
// from the window doing that subtraction, so this scenario asks it:
//
//   ELECTRON_DEBUG_DRAGGABLE_REGIONS=1  →  the window logs each recomputation
//   ("hit-test region computed in 21.0 us: 17 rect(s)").
//
//   paint a tiny `no-drag` square at the point → the region is recomputed.
//   A point inside it cuts a hole and the rect count grows; a point outside it
//   changes nothing.
//
// Comparing the count with and without the squares makes the answer independent
// of how many rects the page already has and of how many the sheet's own rules
// removed. A bisection turns "some of these 400 points are inside" into the
// buttons that are, and costs one probe for a page that is clean.

/** The region's rect count, from one `[draggable-regions]` log line. */
const REGION_COUNT = /hit-test region computed in [\d.]+ us: (\d+) rect\(s\)/

/**
 * Collects the window's own recomputations.
 *
 * Both streams are read because which one Chromium writes to is not part of a
 * contract this app controls; reading only one would turn "no update" into a
 * silent pass.
 */
function watchDragRegions(app) {
  const updates = []
  const read = (chunk) => {
    for (const line of String(chunk).split('\n')) {
      const match = REGION_COUNT.exec(line)
      if (match) updates.push({ rects: Number(match[1]) })
    }
  }
  app.app.process().stdout?.on('data', read)
  app.app.process().stderr?.on('data', read)

  /** The recomputation after `mark`, once the window has stopped logging them. */
  const settle = async (mark, timeout) => {
    // The answer is the window's own log line, which arrives when it arrives:
    // the condition is the line, not a guessed millisecond count. It lives
    // outside the page, which is what `waitUntil` polls for.
    await waitUntil(() => updates.length > mark, {
      timeoutMs: timeout,
      what: 'Electron 重算拖窗区（场景要用 ELECTRON_DEBUG_DRAGGABLE_REGIONS=1 启动）'
    })
    // Layout can trail a mutation by a frame (the bar's ResizeObserver, a
    // panel's entrance), so a second line can follow the first. Wait for the
    // log to stop growing rather than for a beat: a count that is still the
    // same on the next poll is the region the page settled on.
    let seen = -1
    await waitUntil(
      () => {
        if (updates.length === seen) return true
        seen = updates.length
        return false
      },
      { timeoutMs: timeout, what: '拖窗区重算停止' }
    )
    return updates[updates.length - 1]
  }

  return { mark: () => updates.length, settle }
}

/**
 * A fixed layer of 1×1 `no-drag` squares, one per sampled point.
 *
 * One pixel, not a patch: the square's own job is to stand for exactly one
 * point, and a bigger one reaches into the content next door — an 8×8 square
 * centred on a point 1px inside a button's edge covers the drag strip outside
 * it and comes back "inside" for every control in the row.
 *
 * The layer always carries one square far outside the window. An empty layer is
 * no change at all as far as the window is concerned, and a page nobody is
 * touching is not recomputed — so that off-screen square is what makes the
 * "before" measurement exist. Being outside the window it cannot cut the
 * region, which is what makes it a fair baseline.
 */
function paintProbe({ id, points }) {
  document.getElementById(id)?.remove()
  const layer = document.createElement('div')
  layer.id = id
  layer.style.cssText =
    'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none'
  for (const { x, y } of [{ x: -4000, y: -4000 }, ...points]) {
    const hole = document.createElement('div')
    hole.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:1px;height:1px;background:transparent;pointer-events:none;-webkit-app-region:no-drag`
    layer.append(hole)
  }
  document.documentElement.append(layer)
}

function wipeProbe(id) {
  document.getElementById(id)?.remove()
}

let probeSerial = 0

/** Whether any of `points` is inside the window's drag region right now. */
async function probeInside(watch, page, points, timeout) {
  const id = `aside-drag-probe-${++probeSerial}`
  const before = watch.mark()
  await page.evaluate(paintProbe, { id, points: [] })
  const without = await watch.settle(before, timeout)
  const painted = watch.mark()
  await page.evaluate(paintProbe, { id, points: points.map(({ x, y }) => ({ x, y })) })
  const withHoles = await watch.settle(painted, timeout)
  await page.evaluate(wipeProbe, id)
  return {
    inside: withHoles.rects > without.rects,
    withHoles: withHoles.rects,
    without: without.rects
  }
}

/**
 * Those of `clusters` whose point is inside the region.
 *
 * Bisected, so a clean page costs one recomputation pair and a page with the
 * toolbar under a band costs a handful more — enough to name the buttons rather
 * than report "somewhere in these 400 points".
 */
async function insidePoints(watch, page, clusters, timeout) {
  if (!clusters.length) return []
  const result = await probeInside(watch, page, clusters.map(({ x, y }) => ({ x, y })), timeout)
  if (!result.inside) return []
  if (clusters.length === 1) return [{ ...clusters[0], ...result }]
  const half = Math.ceil(clusters.length / 2)
  return [
    ...(await insidePoints(watch, page, clusters.slice(0, half), timeout)),
    ...(await insidePoints(watch, page, clusters.slice(half), timeout))
  ]
}

/**
 * One view's sample: every control's box (four corners 1px inside, four edge
 * midpoints, the centre — nine points, deduped), plus the toolbar's own box and
 * the seams between its buttons.
 *
 * A control can hang into a strip with one edge and still answer `:hover` at
 * its centre, which is why the centre alone is not enough. Boxes are clipped by
 * their scrollers first, so a row scrolled out of a list is not sampled at a
 * point that now belongs to something else.
 *
 * `distinctPoints` is what the caller's self-check reads: the number of
 * different pixels the controls of this view were sampled at. A sampler that
 * collapses its grid (every point landing on the same pixel) still returns a
 * healthy-looking cluster list, so the count is the only cheap way to notice.
 */
function collectSample(page, { selector, barSelector }) {
  return page.evaluate(
    ({ selector, barSelector }) => {
      const describe = (el) =>
        el.tagName.toLowerCase() + [...el.classList].map((name) => `.${name}`).join('')
      const name = (el) =>
        (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)

      /** The part of a box that is both on screen and inside its scrollers. */
      const clip = (el) => {
        const own = el.getBoundingClientRect()
        let left = Math.max(0, own.left)
        let top = Math.max(0, own.top)
        let right = Math.min(innerWidth, own.right)
        let bottom = Math.min(innerHeight, own.bottom)
        for (let node = el.parentElement; node; node = node.parentElement) {
          const style = getComputedStyle(node)
          const scrolls = /(auto|scroll|hidden|clip)/.test(style.overflowY + style.overflowX)
          if (!scrolls) continue
          const box = node.getBoundingClientRect()
          left = Math.max(left, box.left)
          top = Math.max(top, box.top)
          right = Math.min(right, box.right)
          bottom = Math.min(bottom, box.bottom)
        }
        if (right - left < 2 || bottom - top < 2) return null
        if (el.closest('[inert]')) return null
        const style = getComputedStyle(el)
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0)
          return null
        return { left, top, right, bottom }
      }

      const raw = []
      /**
       * One sample point, snapped to a whole pixel the box really covers.
       *
       * A box can start on a half pixel (a flex row rounds its children to
       * fractions), and a plain `round` at 0.02 of it would then pick the pixel
       * just outside — which is the drag strip beside it, reported against the
       * control. So the point is clamped into `[ceil(left), floor(right)-1]` ×
       * `[ceil(top), floor(bottom)-1]`: the left/top edge rounds up, the
       * right/bottom edge pulls back one pixel.
       *
       * The clamp is max-then-min. With the ceiling as an extra `min` bound
       * instead, every point of a box wider than one pixel came back as the
       * box's top-left pixel: the whole 3×3 grid collapsed onto one point, and a
       * strip that covered a button's right half or its bottom edge was never
       * probed.
       */
      const push = (x, y, el, kind, box) => {
        const inside = {
          x: Math.min(Math.floor(box.right) - 1, Math.max(Math.ceil(box.left), x)),
          y: Math.min(Math.floor(box.bottom) - 1, Math.max(Math.ceil(box.top), y))
        }
        if (!(inside.x >= 0 && inside.y >= 0 && inside.x < innerWidth && inside.y < innerHeight))
          return
        raw.push({ x: inside.x, y: inside.y, kind, control: describe(el), label: name(el) })
      }
      /** The nine points of a box: both edges 1px in, plus the middle, per axis. */
      const thirds = (start, end) => [start + 1, (start + end) / 2, end - 1]
      const sampleBox = (el, kind) => {
        const box = clip(el)
        if (!box) return false
        for (const x of thirds(box.left, box.right))
          for (const y of thirds(box.top, box.bottom)) push(x, y, el, kind, box)
        return true
      }

      let controls = 0
      for (const el of document.querySelectorAll(selector)) if (sampleBox(el, '控件')) controls += 1

      // The toolbar is one row in one box: its own padding, and the seams
      // between its buttons, are where a band from the head can sit without
      // ever touching a button's centre.
      const bar = barSelector ? document.querySelector(barSelector) : null
      if (bar && sampleBox(bar, '工具栏')) {
        const buttons = [...bar.querySelectorAll('button, select, input')]
          .map((el) => ({ el, box: clip(el) }))
          .filter((entry) => entry.box)
          .sort((a, b) => a.box.left - b.box.left)
        for (let index = 1; index < buttons.length; index += 1) {
          const before = buttons[index - 1].box
          const after = buttons[index].box
          const gap = after.left - before.right
          if (gap < 2) continue
          for (const y of thirds(before.top, before.bottom))
            push(before.right + gap * 0.5, y, bar, '按钮之间的缝', {
              left: before.right,
              right: after.left,
              top: before.top,
              bottom: before.bottom
            })
        }
      }

      // One probe point per pixel, not per 5px neighbourhood. Nine points per
      // box put two neighbouring buttons' edge columns 2px apart, and merging
      // anything that close does two wrong things at once: it probes one pixel
      // instead of two — so a strip over the pixel that got merged away is
      // never seen — and a hit then names the neighbour whose box never reached
      // the strip. A clean page costs the same either way (one probe for the
      // whole view); only a page with something to report walks the points.
      const clusters = []
      const byPixel = new Map()
      for (const point of raw) {
        const key = `${point.x},${point.y}`
        const known = byPixel.get(key)
        if (known) {
          // Two boxes covering the same pixel: both are sampled here.
          known.members.push(point)
          continue
        }
        const cluster = { x: point.x, y: point.y, members: [point] }
        byPixel.set(key, cluster)
        clusters.push(cluster)
      }
      // Distinct pixels under controls, so the caller can tell a real grid from
      // nine points collapsed onto one.
      const controlPixels = new Set()
      for (const point of raw)
        if (point.kind === '控件') controlPixels.add(`${point.x},${point.y}`)
      return { clusters, controls, distinctPoints: controlPixels.size }
    },
    { selector, barSelector }
  )
}

/**
 * The points that must stay draggable: the blank band at the top of a head,
 * where the window is dragged by.
 *
 * A point covered by something `no-drag` (a docked note, the head's own row) is
 * not blank and is dropped rather than asserted either way — the guard is "the
 * empty band still drags", not "every pixel of the head does".
 */
function collectBlanks(page) {
  return page.evaluate(() => {
    const regionOf = (el) => {
      for (let node = el; node; node = node.parentElement) {
        const value = getComputedStyle(node).webkitAppRegion
        if (value === 'drag' || value === 'no-drag') return value
      }
      return 'none'
    }
    const raw = []
    for (const head of document.querySelectorAll('.page-head, .margin-head')) {
      const box = head.getBoundingClientRect()
      if (box.width < 60 || box.height < 24) continue
      for (const fy of [0.06, 0.3]) {
        for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
          const x = Math.round(box.left + box.width * fx)
          const y = Math.round(box.top + box.height * fy)
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
          const topmost = document.elementFromPoint(x, y)
          if (!topmost || !head.contains(topmost)) continue
          if (regionOf(topmost) !== 'drag') continue
          raw.push({ x, y, kind: '页头空白', control: head.className, label: '' })
        }
      }
    }
    const clusters = []
    for (const point of raw) {
      const near = clusters.find(
        (cluster) => Math.abs(cluster.x - point.x) < 5 && Math.abs(cluster.y - point.y) < 5
      )
      if (near) near.members.push(point)
      else clusters.push({ x: point.x, y: point.y, members: [point] })
    }
    return clusters
  })
}

/** One entry per control, the first point it was caught at, points sorted. */
function dedupe(members) {
  const byControl = new Map()
  for (const member of [...members].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const key = `${member.kind}|${member.control}|${member.label}`
    if (!byControl.has(key)) byControl.set(key, { ...member, at: [] })
    byControl.get(key).at.push(`${member.x},${member.y}`)
  }
  return [...byControl.values()]
}

/**
 * A manuscript long enough to scroll: 90 paragraphs of prose, so the editor's
 * scroller has more than a screen to move and the bar really sticks.
 */
function longManuscript(title, paragraphs) {
  const body = Array.from({ length: paragraphs }, (_, index) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: `第${index + 1}段：这一段用来把正文撑得比一屏更长，好让工具栏吸顶。` }]
  }))
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [{ type: 'title', content: [{ type: 'text', text: title }] }, ...body]
    }
  }
}

/**
 * The sample every view is held to: on-screen controls, the toolbar, its seams.
 * Inputs are included because a drag region swallows the focus as well as the
 * click, and links and `[tabindex]` because a row made focusable is pressable.
 */
const SAMPLE_SELECTOR =
  'button, a, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])'

const VIEWS = ['对话', '文稿列表', '文稿编辑', '文稿编辑（吸顶）', '文件', '论文库', '笔记']

/**
 * The shape the previous two guards assume, checked without a window: only a
 * `DragStrip` may declare `drag`, and a strip may not lie under a control.
 *
 * The window-level sample can only see the pages it walks through. This one is
 * static, runs on every element and both pseudo-elements, and fails on the way
 * back to the shape that broke twice: a container that drags (`app-region`
 * inherits into its fades and overflows) or a strip that grew across a button.
 * A `no-drag` on a control does not save the strip — the strip is what drags.
 */
test('macOS 拖窗区：只有 .drag-strip 能拖，且它不压在控件上', { timeout: 120_000 }, async (t) => {
  if (process.platform !== 'darwin') {
    t.skip('macOS 的拖窗规则')
    return
  }

  const app = await launchApp({
    label: 'drag-regions-shape',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: folder }))
      await writeManuscript(folder, '开题报告', manuscript('开题报告', '正文'))
    }
  })
  t.after(() => app.close())

  try {
    const { page } = app
    await page.waitForSelector('.rail-mark', { timeout: 20000 })

    /** Every dragger in the document, every strip's box, and any control under one. */
    const audit = () =>
      page.evaluate((selector) => {
        const describe = (el) => {
          const id = el.className ? `.${String(el.className).trim().split(/\s+/).join('.')}` : ''
          return `${el.tagName.toLowerCase()}${id}`
        }
        const draggers = []
        for (const el of document.querySelectorAll('*')) {
          for (const pseudo of [null, '::before', '::after']) {
            const style = getComputedStyle(el, pseudo)
            // A pseudo-element without content has no box to drag.
            if (pseudo && style.content === 'none') continue
            if (style.webkitAppRegion === 'drag') draggers.push(`${describe(el)}${pseudo ?? ''}`)
          }
        }
        const inside = (a, b) => {
          const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
          const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          // Half a pixel of rounding at a shared edge is not an overlap.
          return width > 0.5 && height > 0.5
        }
        const strips = [...document.querySelectorAll('.drag-strip')].map((strip) => {
          const box = strip.getBoundingClientRect()
          return {
            box: [box.left, box.top, box.width, box.height].map(Math.round),
            children: strip.childElementCount,
            under: [...document.querySelectorAll(selector)]
              .filter((el) => {
                // A closed panel keeps its buttons laid out and hidden; they
                // cannot be pressed, so nothing is taken from them.
                if (el.closest('[inert], [aria-hidden="true"]')) return false
                const style = getComputedStyle(el)
                if (style.visibility !== 'visible' || style.display === 'none') return false
                const other = el.getBoundingClientRect()
                return other.width > 0 && other.height > 0 && inside(box, other)
              })
              .map(describe)
          }
        })
        return { draggers: [...new Set(draggers)], strips }
      }, SAMPLE_SELECTOR)

    // Proof the shape guard can fail: put `drag` back on a container, which is
    // the shape that broke the toolbar twice.
    if (process.env.ASIDE_DRAG_NEGATIVE === '1')
      await page.addStyleTag({
        content: "[data-platform='darwin'] .page-head { -webkit-app-region: drag !important }"
      })

    const seen = []
    const check = async (view) => {
      const report = await audit()
      seen.push(view)
      const strangers = report.draggers.filter((dragger) => dragger !== 'div.drag-strip')
      assert.deepEqual(strangers, [], `${view}：除 .drag-strip 外还有元素在拖窗口`)
      assert.ok(report.strips.length > 0, `${view}：这一页没有任何 .drag-strip，顶部就拖不动了`)
      for (const strip of report.strips) {
        assert.equal(strip.children, 0, `${view}：.drag-strip ${strip.box.join(',')} 有子元素`)
        assert.ok(strip.box[2] > 0 && strip.box[3] > 0, `${view}：.drag-strip 是空的`)
        assert.deepEqual(strip.under, [], `${view}：.drag-strip ${strip.box.join(',')} 压在控件上`)
      }
    }

    // 对话 / 文稿列表 / 文稿编辑 / 论文库, each with the rail's strip in place.
    await page.waitForSelector('.composer-page textarea.composer-input', { timeout: 20000 })
    await check('对话')
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await check('文稿列表')
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-prose', { timeout: 15000 })
    await settle(page)
    await check('文稿编辑')
    // Folded rail: the unfold button moves into the head's corner, under the strip.
    await page.locator('.rail-fold').click()
    await page.waitForSelector('.rail-unfold', { timeout: 5000 })
    await settle(page)
    await check('文稿编辑（收起左栏）')
    await page.locator('.rail-unfold').click()
    await page.waitForSelector('.rail-fold', { timeout: 5000 })
    await page.locator('.rail-entry[aria-label="论文库"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await settle(page)
    await check('论文库')

    console.log('拖窗条形状：', seen.join(' / '))
  } finally {
    await app.close()
  }
})

test('macOS 拖窗区：每个控件的整个盒子都不在窗口的拖动区里', { timeout: 240_000 }, async (t) => {
  // The drag region only exists with the frameless macOS window.
  if (process.platform !== 'darwin') {
    t.skip('macOS 的拖窗规则')
    return
  }

  const app = await launchApp({
    label: 'drag-regions-hit-test',
    // The window's own hit-test region is only logged with these two on:
    // `ELECTRON_DEBUG_DRAGGABLE_REGIONS` makes Electron log it, and
    // `ELECTRON_ENABLE_LOGGING` is what lets a Chromium `LOG(INFO)` reach
    // stderr at all. Without them the scenario throws instead of passing
    // quietly.
    env: { ELECTRON_DEBUG_DRAGGABLE_REGIONS: '1', ELECTRON_ENABLE_LOGGING: '1' },
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: folder }))
      // Long enough that the sheet scrolls under the bar, which is where the
      // bar's sticky top meets the head's band.
      await writeManuscript(folder, '开题报告', longManuscript('开题报告', 90))
    }
  })
  t.after(() => app.close())

  const watch = watchDragRegions(app)
  const page = app.page
  const reports = []

  // The guard's own proof that it can fail: the reader's window before the fix
  // (performance.md §十), put back as the two rules that broke it.
  //
  //  1. the 24px fade under the head (`::after`) drags again, because it hangs
  //     from a head that dragged;
  //  2. the editor's bar and its buttons stop subtracting themselves, so the
  //     bar is not `no-drag` and neither is a button inside it — the global
  //     control rule is the only thing left, and an `!important` in the sheet
  //     outranks it, exactly as `editor.css` did before it said `no-drag`.
  //
  // Both halves are needed. The window's own hit test is Chromium's paint-order
  // subtraction: every `drag` box is added, every `no-drag` box subtracted. With
  // the bar or a button still `no-drag` under the fade, the subtraction cuts the
  // strip back out at every sampled point and the region never grows — which is
  // why the injection this test shipped with used to pass: `app-region: inherit`
  // on `.page-head::before/::after` inherits `.page-head`'s own region, which is
  // `none` (the head is not a drag surface any more, only its `.drag-strip`
  // child is), so it was a no-op and the window was never changed at all.
  //
  // `ASIDE_DRAG_NEGATIVE=1` runs the sample against that window and expects it
  // to name the toolbar's controls.
  if (process.env.ASIDE_DRAG_NEGATIVE === '1') {
    await page.addStyleTag({
      content: [
        "[data-platform='darwin'] .page-head::after { -webkit-app-region: drag !important }",
        "[data-platform='darwin'] .we-bar, [data-platform='darwin'] .we-bar * { -webkit-app-region: inherit !important }"
      ].join('\n')
    })
  }

  // The second proof, this one for the sampling: a drag strip over the right
  // half of one button, with its top-left corner outside.
  //
  // `::after` is a box of the button itself, painted after it, so the window's
  // subtraction sees `drag` over the right half and `no-drag` (the button's own
  // region) under the left one — the same shape as the fade that once covered
  // the upper half of the toolbar. Of the nine points a button is sampled at,
  // six fall in that half (the right column and the centre one); a sampler that
  // snaps every point onto the box's top-left pixel reports this page clean, and
  // a sampler that covers the whole box reports it red and names the button.
  //
  // 加粗 is the bar's leftmost button, so it is on screen at every width. A
  // button further right (引用文献, 审阅, …) is folded into 更多 below some width
  // and has no box to sample, which makes the injection a silent no-op — the
  // shape of hole this scenario exists to avoid.
  //
  // `ASIDE_DRAG_NEGATIVE=edge` expects it to fail.
  if (process.env.ASIDE_DRAG_NEGATIVE === 'edge') {
    await page.addStyleTag({
      content:
        "[data-platform='darwin'] .we-bar-button[aria-label='加粗 ⌘B']::after { content: ''; position: absolute; left: 50%; top: 0; right: 0; bottom: 0; -webkit-app-region: drag !important }"
    })
  }

  /** One view: what must not be draggable, and where dragging must survive. */
  const check = async (view, { selector = SAMPLE_SELECTOR, bar, blanks = false } = {}) => {
    const started = Date.now()
    const { clusters, controls, distinctPoints } = await collectSample(page, {
      selector,
      barSelector: bar
    })
    const offenders = await insidePoints(watch, page, clusters, 8000)
    // The other half of the guard: the empty band of a head must still drag the
    // window. Without it, deleting every drag strip would pass the sample.
    const empty = blanks ? await collectBlanks(page) : []
    const draggable = empty.length ? await insidePoints(watch, page, empty, 8000) : []
    const report = {
      view,
      controls,
      points: clusters.length,
      // Distinct pixels the controls were sampled at: nine per control unless
      // the box is narrow, so this is what tells a grid from a point.
      distinct: distinctPoints,
      // One line per control: the same button is sampled at nine points, and a
      // strip over its top edge catches three of them (its top row). Grouping
      // keeps the failure readable and still names every control that is
      // caught.
      offenders: dedupe(offenders.flatMap((point) => point.members)),
      blankPoints: empty.length,
      lost: empty.filter(
        (blank) => !draggable.some((hit) => hit.x === blank.x && hit.y === blank.y)
      )
    }
    report.ms = Date.now() - started
    reports.push(report)
    return report
  }

  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })

    // 对话
    await page.waitForSelector('.composer-page textarea.composer-input', { timeout: 20000 })
    await settle(page)
    await check('对话', { blanks: true })

    // 文稿列表
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await settle(page)
    await check('文稿列表', { blanks: true })

    // 文稿编辑, then the same page with the sheet scrolled under the bar
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-prose', { timeout: 15000 })
    await settle(page)
    await check('文稿编辑', { bar: '.we-bar', blanks: true })
    await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      if (scroller) scroller.scrollTop = 720
    })
    // `.we-scroll` scrolls smoothly, so the sticky bar and every sampled box
    // keep moving while the scroll is in flight: the condition is the scroll
    // position, and `settle` then waits for the layout to stop with it.
    await page.waitForFunction(
      () => (document.querySelector('.we-scroll')?.scrollTop ?? 0) > 400,
      undefined,
      { timeout: 5000 }
    )
    await settle(page)
    const scrolled = await page.evaluate(() => document.querySelector('.we-scroll')?.scrollTop ?? 0)
    assert.ok(scrolled > 400, `正文没有滚动，吸顶没有发生（scrollTop=${scrolled}）`)
    await check('文稿编辑（吸顶）', { bar: '.we-bar', blanks: true })
    await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      if (scroller) scroller.scrollTop = 0
    })

    // 文件: the rail's popover opens a file from the project.
    await page.locator('[data-browser-anchor="p1"]').click()
    await page.waitForSelector('.browser .doc-row', { timeout: 10000 })
    await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
    await page.waitForSelector('.file-head', { timeout: 10000 })
    await settle(page)
    await check('文件', { blanks: true })

    // 论文库
    await page.locator('.rail-entry[aria-label="论文库"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await settle(page)
    await check('论文库', { blanks: true })

    // 笔记: opened from the floating launcher, the only entry it has.
    assert.equal(
      await page.locator('.rail-entry[aria-label="笔记"]').count(),
      0,
      '左栏不该再有「笔记」入口'
    )
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.locator('.note-act[aria-label="新建笔记"]').click()
    await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
    await settle(page)
    await check('笔记', { blanks: true })

    assert.deepEqual(
      reports.map((report) => report.view),
      VIEWS,
      '有一页没走到，守卫会空过'
    )
    const samples = reports.filter((report) => report.points < 6).map((report) => report.view)
    assert.deepEqual(samples, [], `这些页面采样点太少，守卫会空过：${samples.join('、')}`)

    // The sampler's own guard, and the only one that could see the grid collapse
    // onto the top-left pixel: nine points per control, and five of them left
    // after dedupe for anything wider and taller than 2px (a narrow box folds
    // its corners onto its centre). Far below five means the points came back
    // as one pixel per control, whatever the boxes actually measure.
    const collapsed = reports.filter((report) => report.distinct < report.controls * 5)
    assert.deepEqual(
      collapsed.map((report) => `${report.view}：${report.controls} 个控件只采到 ${report.distinct} 个像素`),
      [],
      '采样点塌缩了，控件的整个盒子没有被量到'
    )

    const offenders = reports.flatMap((report) =>
      report.offenders.map((point) => ({ view: report.view, ...point }))
    )
    assert.deepEqual(
      offenders,
      [],
      [
        '控件的盒子落在窗口拖动区里，真实鼠标点不到、也没有 hover：',
        ...offenders.map(
          (item) =>
            `· ${item.view}：${item.control}「${item.label}」${item.at.length} 个采样点在拖动区（${item.at.slice(0, 4).join(' ')}${item.at.length > 4 ? ' …' : ''}）`
        )
      ].join('\n')
    )

    const lost = reports.flatMap((report) =>
      report.lost.map((point) => ({ view: report.view, ...point }))
    )
    assert.deepEqual(
      lost,
      [],
      [
        '页头的空白条不再能拖动窗口：',
        ...lost.map((item) => `· ${item.view}：${item.control}@${item.x},${item.y}`)
      ].join('\n')
    )
  } catch (error) {
    console.log(await app.screenshot('drag-regions-hit-test-fail'))
    console.log(
      reports
        .map(
          (report) =>
            `${report.view}: controls=${report.controls} points=${report.points} pixels=${report.distinct} offenders=${report.offenders.length} blank=${report.blankPoints}/${report.lost.length}`
        )
        .join('\n')
    )
    throw error
  }

  for (const report of reports) {
    console.log(
      `${report.view.padEnd(14)} 控件 ${String(report.controls).padStart(3)}  采样点 ${String(report.points).padStart(4)}  像素 ${String(report.distinct).padStart(4)}  越界 ${String(report.offenders.length).padStart(3)}  页头空白 ${String(report.blankPoints).padStart(3)}（仍可拖动 ${report.blankPoints - report.lost.length}）  ${report.ms}ms`
    )
  }
})
