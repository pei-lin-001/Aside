/**
 * The manuscript page as one whole: a sheet of A4 and three bands.
 *
 * `docs/design.md` §「文稿页：一张 A4 与三条带」is the specification this file
 * measures, and this is the only place it is measured. The groups that add
 * things to this page each test their own feature; nothing between them owned
 * the page's edges, so every regression here reached the reader first. A change
 * to this page has to keep these numbers.
 *
 * The windows are the four that decide the geometry: 1900 (wide enough for the
 * outline to stand beside the paper), 1280 and 900 with the right pane open
 * (the paper's column is squeezed by the conversation), and 900 with the left
 * rail unfolded by hand (the narrowest page the app draws). A fifth pass repeats
 * the two bands at a scale the reader chose, where the paper is painted wider
 * than the pane.
 *
 * Every number is in client px off `getBoundingClientRect`; the layout lengths
 * the document and the state keep are divided by the painted scale before they
 * are compared (design.md, 「坐标」).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { makeFolder, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle } from './harness.mjs'

/** Screenshots are opt-in: they cost seconds and are read by a person. */
const SHOTS = process.env.ASIDE_NAV_SHOTS === '1'

/** The long manuscript: eighteen headings, five tables, four display formulas. */
const LONG = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'long.json'), 'utf8')
)

const FOLDER = '长文'

async function boot(t, label) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme: 'light' }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, FOLDER, LONG)
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function openManuscript(page) {
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder: FOLDER })
  await page.waitForSelector('.we-prose', { timeout: 10000 })
  await settle(page)
}

async function atWidth(page, width, height = 900) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 10000 })
  await settle(page)
}

/** 右栏: the conversation beside the paper, opened from the head when closed. */
async function rightPane(page, open) {
  const there = await page.evaluate(() => Boolean(document.querySelector('.margin')))
  if (there === open) return
  if (open) {
    await page.locator('.manuscript-head .file-act').click({ timeout: 5000 })
    await page.waitForSelector('.margin', { timeout: 5000 })
  } else {
    await act(page, 'click:right-pane control=关闭对话')
    await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 5000 })
  }
  await settle(page)
}

/** 左栏展开: at 900 a manuscript folds the rail away; the reader can ask for it. */
async function rail(page, open) {
  const folded = await page.evaluate(() =>
    document.querySelector('.shell').classList.contains('rail-folded')
  )
  if (folded === !open) return
  await page.locator('.rail-unfold').click({ timeout: 5000 })
  await page.waitForFunction(
    (want) => document.querySelector('.shell').classList.contains('rail-folded') === !want,
    open,
    { timeout: 5000 }
  )
  await settle(page)
}

/** The head's own switch for the outline, pressed where it is drawn. */
async function pressOutlineSwitch(page) {
  const at = await page.evaluate(() => {
    const button = document.querySelector('.manuscript-outline')
    if (!button) return null
    const rect = button.getBoundingClientRect()
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
  })
  assert.ok(at, '页头上没有「大纲」按钮')
  await page.mouse.click(at.x, at.y)
  await settle(page)
}

/** The box of a menu that is open, once it has stopped moving. */
async function menuBox(page, selector) {
  await settle(page)
  return page.evaluate((sel) => {
    const node = document.querySelector(sel)
    if (!node || node.hidden) return null
    const rect = node.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
  }, selector)
}

/**
 * One window, measured against every rule of the page.
 *
 * `where` names the window in every message, because a failing assertion has to
 * say which of the four broke: an edge that holds at 1900 and fails at 900 is
 * exactly the bug this file exists for.
 */
function check(page, where, { zoomed = false, equals = true } = {}) {
  return page.evaluate(
    ({ label, chosen, equals }) => {
      const read = () => {
        const box = (node) => {
          if (!node) return null
          const rect = node.getBoundingClientRect()
          return {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height
          }
        }
        const glyphs = (node) => {
          if (!node) return null
          const range = document.createRange()
          range.selectNodeContents(node)
          const rect = range.getBoundingClientRect()
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
        }
        const shape = (node) => {
          const style = getComputedStyle(node)
          const rect = node.getBoundingClientRect()
          return {
            name: node.getAttribute('aria-label') ?? node.textContent?.trim() ?? node.className,
            width: rect.width,
            height: rect.height,
            radius: style.borderTopLeftRadius,
            background: style.backgroundColor,
            borderWidth: style.borderTopWidth,
            disabled: node.disabled === true
          }
        }
        const paperNode = document.querySelector('.we-page')
        const paper = box(paperNode)
        const paperLayout = parseFloat(getComputedStyle(paperNode).width)
        const scroller = document.querySelector('.we-scroll')
        const leftSegment = document.querySelector('.we-bar-left')
        const firstInBar = leftSegment
          ? [...leftSegment.children].find(
              (node) => node.offsetParent !== null && !node.classList.contains('we-bar-more')
            )
          : null
        const barIcons = [...document.querySelectorAll('.we-bar .we-bar-button')].filter(
          (node) => node.offsetParent !== null
        )
        const titleNode = document.querySelector('.manuscript-head-title')
        return {
          windowWidth: window.innerWidth,
          zoom: paper.width / paperLayout,
          paperLayout,
          paper,
          scroller: {
            clientWidth: scroller.clientWidth,
            scrollWidth: scroller.scrollWidth,
            left: scroller.getBoundingClientRect().left,
            right: scroller.getBoundingClientRect().left + scroller.clientWidth
          },
          touch: {
            left: scroller.getBoundingClientRect().left,
            right: scroller.getBoundingClientRect().left + scroller.clientWidth
          },
          headRow: box(document.querySelector('.manuscript-head-row')),
          headStyle: document.querySelector('.manuscript-head-row')?.getAttribute('style') ?? '',
          bands: {
            head: box(document.querySelector('.manuscript-head-row')),
            bar: box(document.querySelector('.we-bar')),
            foot: box(document.querySelector('.we-word-count'))
          },
          headFirst: box(document.querySelector('.manuscript-back')),
          headLast: box(document.querySelector('.manuscript-export')),
          barFirst: box(firstInBar),
          barRight: box(document.querySelector('.we-bar-right')),
          dock: box(document.querySelector('.note-dock')),
          count: glyphs(document.querySelector('.we-word-count')),
          title: titleNode
            ? (() => {
                const row = titleNode.parentElement
                const style = getComputedStyle(row)
                const gap = parseFloat(style.columnGap || '0') || 0
                const children = [...row.children].filter((node) => node.offsetParent !== null)
                const content =
                  row.getBoundingClientRect().width -
                  parseFloat(style.paddingLeft) -
                  parseFloat(style.paddingRight)
                const used =
                  children.reduce((sum, node) => sum + node.getBoundingClientRect().width, 0) +
                  gap * Math.max(0, children.length - 1)
                // How much of the row nothing is using: zero means the title took
                // everything left over, which is what makes an ellipsis honest.
                const slack = content - used
                // The whole sentence, laid out without the box's limit.
                const range = document.createRange()
                range.selectNodeContents(titleNode)
                return {
                  scrollWidth: titleNode.scrollWidth,
                  clientWidth: titleNode.clientWidth,
                  natural: range.getBoundingClientRect().width,
                  slack
                }
              })()
            : null,
          // The head's controls that are on the row. A narrow head folds
          // some of them away (`styles.css`'s container queries: the save line's
          // words, then the zoom's two steps), and a control that is not drawn
          // has no shape to judge.
          headShapes: [
            '.manuscript-back',
            '.manuscript-zoom .file-zoom-step',
            '.manuscript-outline',
            '.manuscript-history',
            '.manuscript-export'
          ].flatMap((selector) => [...document.querySelectorAll(selector)]).flatMap((node) => {
            if (!node.getClientRects().length) return []
            return [shape(node)]
          }),
          barShapes: barIcons.map(shape),
          columns: {
            rail: box(document.querySelector('[data-landmark="rail"]')),
            middle: box(document.querySelector('[data-landmark="middle"]')),
            right: box(document.querySelector('[data-landmark="right-pane"]'))
          }
        }
      }

      const geometry = read()
      const failures = []
      const fail = (message) => failures.push(`${label}：${message}`)
      const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance
      const empty = (value) => value === null || value === undefined

      // (a) A4, drawn at the scale the page says, whole inside the pane.
      if (!near(geometry.paperLayout, (21 * 96) / 2.54)) {
        fail(`纸面的版式宽 ${geometry.paperLayout} 不是 A4`)
      }
      if (!near(geometry.paper.width, geometry.paperLayout * geometry.zoom)) {
        fail(`纸面宽 ${geometry.paper.width} 不是 ${geometry.paperLayout}×${geometry.zoom}`)
      }
      if (!chosen && geometry.scroller.scrollWidth > geometry.scroller.clientWidth + 1) {
        fail(
          `适应宽度下滚动区还能横向滚 ${geometry.scroller.scrollWidth - geometry.scroller.clientWidth}px`
        )
      }
      if (!chosen) {
        if (geometry.paper.left < geometry.touch.left - 1 || geometry.paper.right > geometry.touch.right + 1) {
          fail(
            `纸面 ${Math.round(geometry.paper.left)}–${Math.round(geometry.paper.right)} 超出窗格 ${Math.round(geometry.touch.left)}–${Math.round(geometry.touch.right)}`
          )
        }
      }

      // (b) Three bands, one column: the paper's edges plus the band's inset.
      //
      // The head and the toolbar are the paper's own width, so their outer edges
      // are the paper's — as far as the paper is on screen. The foot is a status
      // line inside the editor and its box is as wide as the pane (the count
      // sits at its right end, the pen at the right edge of the page); what it
      // must not do is let anything inside it leave the column, which is why the
      // count and the pen are measured on their own below.
      //
      // The frame both bands are cut to is the paper and the pane together. At
      // the fit those are one box — the paper is inside the pane — and at a scale
      // the reader chose the paper can be wider, so the frame is the pane and the
      // page scrolls under the bands.
      // At the fit the bands are the paper's own width, so their frame is the
      // paper. At a scale the reader chose the page can be scrolled sideways
      // under them — the bands stay put while the paper moves — so there the
      // frame is the pane, which is the part of the page the reader can see.
      const frame = chosen ? geometry.touch : geometry.paper
      for (const [name, band] of Object.entries(geometry.bands)) {
        if (empty(band)) {
          fail(`没有${name === 'head' ? '页眉' : name === 'bar' ? '工具条' : '底栏'}`)
          continue
        }
        if (name === 'foot') continue
        if (band.left < frame.left - 1 || band.right > frame.right + 1) {
          fail(
            `${name} ${Math.round(band.left)}–${Math.round(band.right)} 越出 ${Math.round(frame.left)}–${Math.round(frame.right)}（纸 ${Math.round(geometry.paper.left)}–${Math.round(geometry.paper.right)}，窗格 ${Math.round(geometry.touch.left)}–${Math.round(geometry.touch.right)}，行内样式 ${geometry.headStyle}）`
          )
        }
      }
      // The two ends of the two bands. At a scale that paints the paper wider
      // than the pane, `equals: false` asks only that every control is inside
      // the window and that neither band runs past the pane: which box the two
      // bands are cut to there is its own case (`数值缩放` below).
      if (empty(geometry.headFirst) || empty(geometry.barFirst)) {
        fail('缺少页眉或工具条的第一个控件')
      } else if (equals) {
        if (!near(geometry.headFirst.left, geometry.barFirst.left)) {
          fail(`页眉第一个控件左 ${geometry.headFirst.left} ≠ 工具条第一个控件左 ${geometry.barFirst.left}`)
        }
      } else {
        for (const [name, control] of [
          ['页眉第一个控件', geometry.headFirst],
          ['工具条第一个控件', geometry.barFirst]
        ]) {
          if (control.left < 0 || control.right > geometry.windowWidth + 1) {
            fail(`${name}跑出了窗口：${Math.round(control.left)}–${Math.round(control.right)}`)
          }
        }
      }
      if (empty(geometry.headLast) || empty(geometry.barRight)) {
        fail('缺少页眉最后一个控件或工具条右段')
      } else if (equals) {
        if (!near(geometry.headLast.right, geometry.barRight.right)) {
          fail(`页眉最后一个控件右 ${geometry.headLast.right} ≠ 工具条右段右 ${geometry.barRight.right}`)
        }
      } else {
        for (const [name, control] of [
          ['页眉最后一个控件', geometry.headLast],
          ['工具条右段', geometry.barRight]
        ]) {
          if (control.left < 0 || control.right > geometry.windowWidth + 1) {
            fail(`${name}跑出了窗口：${Math.round(control.left)}–${Math.round(control.right)}`)
          }
        }
      }
      if (empty(geometry.dock) || empty(geometry.count)) {
        fail('缺少笔记浮钮或字数')
      } else {
        // The pen stands at the right edge of the page: the paper's own edge at
        // the fit, and the visible page's edge at a scale the reader chose.
        const dockEdge = chosen ? geometry.touch.right : geometry.paper.right
        if (!near(geometry.dock.right, dockEdge)) {
          fail(
            `笔记浮钮右 ${geometry.dock.right} ≠ ${chosen ? '窗格右' : '纸面右'} ${dockEdge}（纸面右 ${geometry.paper.right}、窗格右 ${geometry.touch.right}）`
          )
        }
        if (!near(geometry.count.right, geometry.dock.left - 8)) {
          fail(`字数右 ${geometry.count.right} 与浮钮左 ${geometry.dock.left} 的间距不是 8px`)
        }
        const countMiddle = (geometry.count.top + geometry.count.bottom) / 2
        const dockMiddle = (geometry.dock.top + geometry.dock.bottom) / 2
        if (!near(countMiddle, dockMiddle)) {
          fail(`字数中线 ${countMiddle} 与浮钮中线 ${dockMiddle} 不在一条线上`)
        }
        if (geometry.dock.left < geometry.paper.left - 1) fail('笔记浮钮越出纸面左沿')
      }

      // (c) One shape per band, both bands on one radius, quiet at rest.
      for (const band of ['headShapes', 'barShapes']) {
        const shapes = geometry[band]
        const where = band === 'headShapes' ? '页眉' : '工具条'
        if (!shapes.length) {
          fail(`${where}里没有量到图标按钮`)
          continue
        }
        const want = band === 'headShapes' ? 28 : 26
        for (const item of shapes) {
          if (!near(item.width, want) || !near(item.height, want)) {
            fail(`${where}的「${item.name}」是 ${item.width}×${item.height}，应为 ${want}×${want}`)
          }
          if (item.borderWidth !== '0px') {
            fail(`${where}的「${item.name}」静止时有 ${item.borderWidth} 边框`)
          }
          if (item.background !== 'rgba(0, 0, 0, 0)' && item.background !== 'none') {
            fail(`${where}的「${item.name}」静止时有底色 ${item.background}`)
          }
        }
        const radii = new Set(shapes.map((item) => item.radius))
        if (radii.size > 1) fail(`${where}里同一档按钮的圆角不一致：${[...radii].join(' / ')}`)
        // The two bands share one radius token.
        const other = geometry[band === 'headShapes' ? 'barShapes' : 'headShapes'][0]
        if (other && other.radius !== shapes[0].radius) {
          fail(`页眉与工具条的圆角不一致：${shapes[0].radius} / ${other.radius}`)
        }
      }

      // (d) The title takes the room it has. Two halves, and both matter: an
      // ellipsis is only honest when the row is out of room (nothing is left
      // unused beside it), and a sentence that does fit must be shown whole.
      if (!geometry.title) fail('没有标题')
      else {
        const { natural, clientWidth, scrollWidth, slack } = geometry.title
        if (natural <= clientWidth + 1) {
          if (scrollWidth > clientWidth + 1) {
            fail(`标题放得下却被截断：内容 ${natural} ≤ 可见 ${clientWidth}，滚动宽 ${scrollWidth}`)
          }
        } else if (slack > 1.5) {
          fail(
            `标题被截断，但页眉右侧还空着 ${Math.round(slack)}px（内容 ${Math.round(natural)} > 可见 ${Math.round(clientWidth)}）`
          )
        }
      }

      // (e) The bands and the pen never reach into the columns beside the page.
      const { rail, middle, right } = geometry.columns
      for (const [name, band] of [
        ['页眉', geometry.bands.head],
        ['工具条', geometry.bands.bar],
        ['底栏', geometry.bands.foot],
        ['笔记浮钮', geometry.dock]
      ]) {
        if (!band) continue
        if (right && band.right > right.left + 1) fail(`${name}压到了右栏（${band.right} > ${right.left}）`)
        if (rail && band.left < rail.right - 1) fail(`${name}压到了左栏（${band.left} < ${rail.right}）`)
        if (middle && (band.left < middle.left - 1 || band.right > middle.right + 1)) {
          fail(`${name} 越出中栏 ${Math.round(middle.left)}–${Math.round(middle.right)}`)
        }
      }

      return { geometry: JSON.parse(JSON.stringify(geometry)), failures }
    },
    { label: where, chosen: zoomed, equals }
  )
}

/**
 * Waits until each band sits where the page says it should.
 *
 * The bands are placed by the editor after it paints the sheet (`nav/zoom.ts` →
 * `bands()`), one frame after React has committed the head, and again when a
 * column moves: a read taken in between sees a band still on its own margin, a
 * few pixels off the paper. That intermediate is never what the reader looks at,
 * so this waits for every band to reach its frame (the paper, and the pane's
 * visible slice where the paper is wider) — every band against the paper, not
 * one band against another, because two bands can be wrong together.
 *
 * It does not give up quietly: a band that never arrives is a page that stays
 * misplaced, and the message names which band and by how much, so the failure
 * says what the reader would have seen instead of a bare timeout.
 */
async function awaitBands(page, where) {
  await page.waitForFunction(
    () => {
      const box = (node) => node.getBoundingClientRect()
      const paper = document.querySelector('.we-page')
      const scroller = document.querySelector('.we-scroll')
      const head = document.querySelector('.manuscript-head-row')
      const bar = document.querySelector('.we-bar')
      if (!paper || !scroller || !head || !bar) return false
      const page = box(paper)
      const view = { left: box(scroller).left, right: box(scroller).left + scroller.clientWidth }
      // Where the bands are cut to: the paper where it fits, the pane where it
      // is painted wider than the pane.
      const frame =
        page.width <= view.right - view.left + 1
          ? page
          : { left: Math.max(page.left, view.left), right: Math.min(page.right, view.right) }
      return [head, bar].every((band) => {
        const rect = box(band)
        return (
          Math.abs(rect.left - frame.left) <= 1 && Math.abs(rect.right - frame.right) <= 1
        )
      })
    },
    undefined,
    { timeout: 4000 }
  ).catch(async () => {
    const misplaced = await page.evaluate(() => {
      const box = (node) => node.getBoundingClientRect()
      const paper = box(document.querySelector('.we-page'))
      const scroller = document.querySelector('.we-scroll')
      const view = { left: box(scroller).left, right: box(scroller).left + scroller.clientWidth }
      const frame =
        paper.width <= view.right - view.left + 1
          ? paper
          : { left: Math.max(paper.left, view.left), right: Math.min(paper.right, view.right) }
      const describe = (name, node) => {
        const rect = box(node)
        return `${name} ${Math.round(rect.left)}–${Math.round(rect.right)}（应为 ${Math.round(frame.left)}–${Math.round(frame.right)}）`
      }
      return [
        describe('页眉', document.querySelector('.manuscript-head-row')),
        describe('工具条', document.querySelector('.we-bar'))
      ].join('；')
    })
    assert.fail(`${where}：两条带没有落到纸沿上 — ${misplaced}`)
  })
}

/**
 * Runs one window's checks and returns the numbers the report quotes.
 *
 * Read twice, and only the pair that agrees is judged: the bands are placed over
 * more than one frame after a column moves, and a read taken mid-placement mixes
 * two layouts — which reads as a broken edge that was never on screen. `settle`
 * decides when the page is still; this second read is the last of it.
 */
async function measure(page, where, options) {
  const edges = ({ geometry }) => [
    geometry.paper.left,
    geometry.paper.right,
    geometry.headRow?.left ?? 0,
    geometry.headRow?.right ?? 0
  ]
  let settled = null
  let previous = null
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await awaitBands(page, where)
    const reading = await check(page, where, options)
    if (previous && edges(previous).every((value, index) => Math.abs(value - edges(reading)[index]) <= 0.5)) {
      settled = reading
      break
    }
    previous = reading
    await settle(page)
  }
  const result = settled ?? previous
  assert.ok(result, `${where}：页面一直没有量到`)
  assert.deepEqual(result.failures, [], result.failures.join('\n'))
  return result.geometry
}

test('文稿页：一张 A4 与三条带，四种窗口都成立', { timeout: 240_000 }, async (t) => {
  const { page } = await boot(t, 'writing-page')
  await atWidth(page, 1900, 1000)
  await openManuscript(page)
  const seen = {}

  // 1900: the paper keeps a desk wide enough for the outline to stand beside it.
  await rightPane(page, true)
  seen['1900'] = await measure(page, '1900')
  await pressOutlineSwitch(page)
  const resident = await page.evaluate(() => {
    const panel = document.querySelector('[data-landmark="we-outline"]')
    const paper = document.querySelector('.we-page').getBoundingClientRect()
    if (!panel || panel.hidden) return null
    const rect = panel.getBoundingClientRect()
    return {
      mode: panel.dataset.mode,
      box: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      clearsPaper: !(Math.min(rect.right, paper.right) - Math.max(rect.left, paper.left) > 0.5)
    }
  })
  assert.ok(resident, '1900 宽时页头的大纲按钮没有画出常驻的树')
  assert.equal(resident.mode, 'resident', '1900 宽时大纲不是常驻形态')
  assert.equal(resident.clearsPaper, true, '1900 宽时常驻的大纲压在纸上')
  await pressOutlineSwitch(page)

  // 1280 with the conversation open: the paper's column is squeezed, the bands
  // follow it, and the outline can only be a one-off panel over the page.
  await atWidth(page, 1280)
  await rightPane(page, true)
  seen['1280 右栏'] = await measure(page, '1280 右栏')
  await pressOutlineSwitch(page)
  const overlay = await page.evaluate(() => {
    const panel = document.querySelector('[data-landmark="we-outline"]')
    const middle = document.querySelector('[data-landmark="middle"]').getBoundingClientRect()
    const right = document.querySelector('[data-landmark="right-pane"]')?.getBoundingClientRect() ?? null
    if (!panel || panel.hidden) return null
    const rect = panel.getBoundingClientRect()
    return {
      mode: panel.dataset.mode,
      box: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
      middle: { left: middle.left, right: middle.right },
      rightLeft: right ? right.left : null
    }
  })
  assert.ok(overlay, '1280 宽时点开大纲没有出现浮层')
  assert.equal(overlay.mode, 'overlay', '1280 宽时大纲不是浮层形态')
  assert.ok(
    overlay.box.left >= overlay.middle.left - 1 && overlay.box.right <= overlay.middle.right + 1,
    `大纲浮层 ${Math.round(overlay.box.left)}–${Math.round(overlay.box.right)} 越出中栏 ${Math.round(overlay.middle.left)}–${Math.round(overlay.middle.right)}`
  )
  if (overlay.rightLeft !== null) {
    assert.ok(overlay.box.right <= overlay.rightLeft + 1, '大纲浮层越过了右栏左沿')
  }
  await page.keyboard.press('Escape')
  await settle(page)

  // (g) The two menus the page opens, at the width where the right pane squeezes
  // the column: inside the middle column, clear of the conversation.
  const middle = await page.evaluate(() => {
    const box = document.querySelector('[data-landmark="middle"]').getBoundingClientRect()
    const right = document.querySelector('[data-landmark="right-pane"]')?.getBoundingClientRect() ?? null
    return { left: box.left, right: box.right, rightLeft: right ? right.left : null }
  })
  await act(page, 'click:toolbar control=插入')
  await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
  const insert = await menuBox(page, '.we-menu-insert')
  assert.ok(insert, '「插入」菜单没有打开')
  assert.ok(
    insert.left >= middle.left - 1 && insert.right <= middle.right + 1,
    `「插入」菜单 ${Math.round(insert.left)}–${Math.round(insert.right)} 越出中栏 ${Math.round(middle.left)}–${Math.round(middle.right)}`
  )
  if (middle.rightLeft !== null) {
    assert.ok(insert.right <= middle.rightLeft + 1, '「插入」菜单越过了右栏左沿')
  }
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.querySelector('.we-menu-insert')?.hidden !== false,
    undefined,
    { timeout: 5000 }
  )

  const para = await page.evaluate(() => {
    const block = document.querySelector('.we-prose p')
    const rect = block.getBoundingClientRect()
    return { x: Math.round(rect.left + rect.width * 0.5), y: Math.round(rect.top + rect.height / 2) }
  })
  await page.mouse.click(para.x, para.y, { button: 'right' })
  await page.waitForSelector('[data-landmark="we-context-menu"]:not([hidden])', { timeout: 5000 })
  const context = await menuBox(page, '[data-landmark="we-context-menu"]')
  assert.ok(context, '右键菜单没有打开')
  assert.ok(
    context.left >= middle.left - 1 && context.right <= middle.right + 1,
    `右键菜单 ${Math.round(context.left)}–${Math.round(context.right)} 越出中栏 ${Math.round(middle.left)}–${Math.round(middle.right)}`
  )
  if (middle.rightLeft !== null) {
    assert.ok(context.right <= middle.rightLeft + 1, '右键菜单越过了右栏左沿')
  }
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
    undefined,
    { timeout: 5000 }
  )

  // A scale the reader chose: the paper is painted wider than the pane, so the
  // bands stop at the pane instead of the paper — the controls stay inside the
  // window, and the two ends still agree.
  await page.keyboard.press('Meta+=')
  await settle(page)
  const mode = await page.evaluate(() => document.querySelector('.we')?.dataset.zoomMode ?? null)
  assert.equal(mode, 'number', '⌘= 之后还是适应宽度')
  // The two endings are their own case while the bands are cut by two different
  // boxes (`chosen scale: the two bands end together` below); what holds now is
  // that the paper scrolls under controls that stay in the window.
  seen['1280 数值缩放'] = await measure(page, '1280 数值缩放（⌘= 一次）', {
    zoomed: true,
    equals: false
  })
  await page.keyboard.press('Meta+0')
  await settle(page)

  // 900 with the conversation open. The narrowest page the app draws — 900 with
  // the rail unfolded by hand — has its own case below (`narrowest`), because the
  // head does not fit there yet.
  await atWidth(page, 900)
  await rightPane(page, true)
  seen['900 右栏'] = await measure(page, '900 右栏')

  // The numbers the report quotes, so a run says where the page stands now.
  for (const [where, geometry] of Object.entries(seen)) {
    const round = (value) => Math.round(value * 10) / 10
    console.log(
      [
        where,
        `纸 ${round(geometry.paper.left)}–${round(geometry.paper.right)}`,
        `缩放 ${geometry.zoom.toFixed(4)}`,
        `页眉 ${round(geometry.headFirst.left)}/${round(geometry.headLast.right)}`,
        `工具条 ${round(geometry.barFirst?.left ?? NaN)}/${round(geometry.barRight.right)}`,
        `浮钮右 ${round(geometry.dock.right)}`,
        `字数右 ${round(geometry.count.right)}`,
        `滚动 ${geometry.scroller.scrollWidth}/${geometry.scroller.clientWidth}`
      ].join(' · ')
    )
  }
})

/**
 * The narrowest page the app draws: 900 wide, the rail unfolded by hand and the
 * conversation open, which leaves the paper 336.7px.
 *
 * The head is the thing that gives way there, in a fixed order (`styles.css`'s
 * container queries on the head row): the save line's words become the dot, then
 * the zoom's − and + step out and the percentage stays, then the title shrinks.
 * Its seven controls still end on the toolbar's right segment, and nothing
 * leaves the paper.
 *
 * This is the window where the bands used to be left behind: unfolding the rail
 * here once held the head 4.8px left of the paper for as long as the page stayed
 * open, because `bands()` placed it from a rect taken before the column settled.
 * The bands are placed from the paper's rect every time it moves now, and the
 * case stays because nothing else measures the page at the width where two of its
 * columns are being asked to give way at once.
 */
test(
  '最窄的页：900 宽、左栏手动展开、右栏开着，页眉仍然收在纸内',
  { timeout: 120_000 },
  async (t) => {
    const { page } = await boot(t, 'writing-page-narrowest')
    await atWidth(page, 900)
    await openManuscript(page)
    await rightPane(page, true)
    await rail(page, true)
    await measure(page, '900 左栏展开')
  }
)

/**
 * A scale the reader chose, where the paper is painted wider than the pane.
 *
 * The bands stop being the paper's width there: they are cut to one box — the
 * paper's screen rect intersected with the scroller's visible slice (`nav/zoom.ts`
 * → `bands()`) — and the paper scrolls under them. That one cut is what keeps the
 * head's first control on the toolbar's first control and the head's last control
 * on the toolbar's right segment while the page moves sideways.
 */
test(
  '数值缩放：两条带的截断是同一个框，两端仍然对齐',
  { timeout: 120_000 },
  async (t) => {
    const { page } = await boot(t, 'writing-page-chosen')
    await atWidth(page, 1280)
    await openManuscript(page)
    await rightPane(page, true)
    await page.keyboard.press('Meta+=')
    await settle(page)
    assert.equal(
      await page.evaluate(() => document.querySelector('.we')?.dataset.zoomMode ?? null),
      'number',
      '⌘= 之后还是适应宽度'
    )
    await measure(page, '1280 数值缩放（⌘= 一次）', { zoomed: true })
  }
)

/**
 * Opens the comparison page on the long manuscript.
 *
 * The history panel lists revisions of what is on disk, so the page has to have
 * saved once for the panel to have a row to open: one character typed at the end
 * of the last paragraph is enough, and the save line says when it has landed.
 */
async function openCompare(page) {
  await page.locator('.we-page p').last().click({ timeout: 5000 })
  await page.keyboard.press('End')
  await page.keyboard.type('。')
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 10000 }
  )
  await page.locator('.manuscript-history').click({ timeout: 5000 })
  await page.waitForSelector('.history-panel', { timeout: 5000 })
  await page.locator('.history-row').first().click({ timeout: 5000 })
  await page.waitForSelector('.history-compare', { timeout: 10000 })
  await settle(page)
}

/**
 * The comparison page at the narrowest window there is.
 *
 * `docs/design.md`「历史比较」: the comparison is the same sheet read another way —
 * the same A4 at the same scale, the comparison bar standing in for the toolbar.
 * At 900 with the left rail unfolded and the conversation open the page has
 * 336.7px for a 793.7px sheet, and this is where "same sheet" stops being
 * cosmetic: the reader sees a slice of the page, and both bands have to hold to
 * the slice's edges, inset 12, exactly as they hold to the paper's at 1900.
 *
 * `返回` and `恢复此版本` are the comparison bar's two ends, and they are the two
 * ends of the same rule the editor's toolbar follows: the first thing on the row
 * starts where the paper starts, inset 12.
 */
test(
  '比较页 × 最窄：900 宽、左栏展开、右栏开着，比较条和页眉都收在纸沿',
  { timeout: 120_000 },
  async (t) => {
    const { page } = await boot(t, 'writing-page-compare-narrow')
    await atWidth(page, 900)
    await openManuscript(page)
    await rightPane(page, true)
    await rail(page, true)
    await openCompare(page)

    const seen = await page.evaluate(() => {
      const box = (node) => {
        if (!node) return null
        const rect = node.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }
      }
      const scroller = document.querySelector('.history-compare .we-scroll')
      const paper = document.querySelector('.history-compare .we-page')
      const row = document.querySelector('.manuscript-head-row')
      return {
        paper: box(paper),
        paperLayout: parseFloat(getComputedStyle(paper).width),
        view: box(scroller),
        viewport: { clientWidth: scroller.clientWidth, scrollWidth: scroller.scrollWidth },
        bar: box(document.querySelector('.history-compare-bar')),
        back: box(document.querySelector('.history-back')),
        restore: box(document.querySelector('.history-restore')),
        headFirst: box(document.querySelector('.manuscript-back')),
        headLast: box(document.querySelector('.manuscript-export')),
        headStyle: row?.getAttribute('style') ?? '',
        controls: [...row.children]
          .filter((node) => node.getClientRects().length)
          .map((node) => {
            const rect = node.getBoundingClientRect()
            return {
              name: node.className.split(' ').pop() || node.tagName,
              left: rect.left,
              right: rect.right
            }
          })
      }
    })

    // The sheet is the page: A4 at the scale the comparison was opened at, and
    // the reader is looking at the whole width of the page's column.
    const scale = seen.paper.width / seen.paperLayout
    assert.ok(Math.abs(seen.paperLayout - (21 * 96) / 2.54) <= 1, `比较页的版式宽 ${seen.paperLayout} 不是 A4`)
    assert.ok(scale > 0 && scale <= 1, `比较页的缩放是 ${scale}`)
    assert.ok(
      seen.viewport.scrollWidth <= seen.viewport.clientWidth + 1,
      `比较页还能横向滚 ${seen.viewport.scrollWidth - seen.viewport.clientWidth}px（纸 ${Math.round(seen.paper.width)}，窗格 ${seen.viewport.clientWidth}，行内样式 ${seen.headStyle}）`
    )
    // The frame the bands hold to is the paper, as far as it is on the pane.
    const frame = {
      left: Math.max(seen.paper.left, seen.view.left),
      right: Math.min(seen.paper.right, seen.view.right)
    }
    const near = (a, b) => Math.abs(a - b) <= 1
    assert.ok(
      near(seen.back.left, frame.left + 12),
      `返回 左沿 ${seen.back.left} 不是 ${frame.left + 12}（纸 ${Math.round(seen.paper.left)}–${Math.round(seen.paper.right)}，窗格 ${Math.round(seen.view.left)}–${Math.round(seen.view.right)}）`
    )
    assert.ok(
      near(seen.restore.right, frame.right - 12),
      `恢复此版本 右沿 ${seen.restore.right} 不是 ${frame.right - 12}`
    )
    assert.ok(near(seen.headFirst.left, frame.left + 12), `页眉第一个控件左 ${seen.headFirst.left} 不是 ${frame.left + 12}`)
    assert.ok(near(seen.headLast.right, frame.right - 12), `页眉最后一个控件右 ${seen.headLast.right} 不是 ${frame.right - 12}`)
    assert.ok(near(seen.bar.left, frame.left) && near(seen.bar.right, frame.right), `比较条 ${seen.bar.left}–${seen.bar.right} 没有落在 ${frame.left}–${frame.right}`)

    // Nothing overlaps: a row of controls that meet is a row the reader cannot
    // aim at, and at this width it is the first thing to happen.
    for (let index = 1; index < seen.controls.length; index += 1) {
      const previous = seen.controls[index - 1]
      const control = seen.controls[index]
      assert.ok(
        control.left >= previous.right - 0.5,
        `页眉的「${previous.name}」和「${control.name}」叠在一起（${Math.round(previous.right)} > ${Math.round(control.left)}）`
      )
    }
    assert.ok(
      seen.back.right <= seen.restore.left + 1,
      `返回 ${Math.round(seen.back.right)} 与 恢复此版本 ${Math.round(seen.restore.left)} 叠在一起`
    )
    console.log(
      `比较页 900 左栏展开 · 纸 ${Math.round(seen.paper.left)}–${Math.round(seen.paper.right)} · 缩放 ${scale.toFixed(4)} · 返回 ${Math.round(seen.back.left)} · 恢复 ${Math.round(seen.restore.right)} · 页眉 ${Math.round(seen.headFirst.left)}/${Math.round(seen.headLast.right)}`
    )
    if (SHOTS) {
      await page.screenshot({
        path: '/tmp/aside-e2e/shots/compare-narrowest.png',
        animations: 'disabled'
      })
    }
  }
)

/**
 * The bands right after a column moves — two frames in, not when the page is still.
 *
 * The bands are placed from the paper's screen rect, which moves when the
 * conversation opens or the rail unfolds, and the fix that made them share one
 * cut could pass every other test and still be one frame late: a read taken
 * after `settle` would never see it. So this reads where the reader would be
 * looking — two frames after the press — and asks for the same ±1.
 *
 * Six switches, one per press: the conversation closed and opened and closed,
 * then the rail folded and unfolded and folded again.
 */
test(
  '切栏之后立刻量：右栏、左栏各切三次，两条带两个帧内就落到纸沿',
  { timeout: 120_000 },
  async (t) => {
    const { page } = await boot(t, 'writing-page-switch')
    await atWidth(page, 1280)
    await openManuscript(page)
    await rightPane(page, true)

    const twoFrames = () =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          })
      )
    const edges = () =>
      page.evaluate(() => {
        const box = (node) => {
          const rect = node.getBoundingClientRect()
          return { left: rect.left, right: rect.right }
        }
        const paper = box(document.querySelector('.we-page'))
        const scroller = document.querySelector('.we-scroll')
        const view = {
          left: scroller.getBoundingClientRect().left,
          right: scroller.getBoundingClientRect().left + scroller.clientWidth
        }
        return {
          paper,
          view,
          head: box(document.querySelector('.manuscript-head-row')),
          bar: box(document.querySelector('.we-bar')),
          dock: box(document.querySelector('.note-dock'))
        }
      })

    // The presses alone: a wait for the layout to be still is exactly what this
    // test must not have, or it would pass a page that is right only once the
    // dust settles. Each press waits for its own state — the pane is there or
    // gone, the rail's class flipped — and then the clock starts.
    const fold = (open) =>
      page.locator(open ? '.rail-unfold' : '.rail-fold').click({ timeout: 5000 })
    const switches = [
      [
        '右栏 关上',
        async () => {
          await act(page, 'click:right-pane control=关闭对话')
          await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 5000 })
        }
      ],
      [
        '右栏 叫回',
        async () => {
          await page.locator('.manuscript-head .file-act').click({ timeout: 5000 })
          await page.waitForSelector('.margin', { timeout: 5000 })
        }
      ],
      [
        '右栏 再关上',
        async () => {
          await act(page, 'click:right-pane control=关闭对话')
          await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 5000 })
        }
      ],
      [
        '左栏 收起',
        async () => {
          await fold(false)
          await page.waitForFunction(
            () => document.querySelector('.shell').classList.contains('rail-folded'),
            undefined,
            { timeout: 5000 }
          )
        }
      ],
      [
        '左栏 展开',
        async () => {
          await fold(true)
          await page.waitForFunction(
            () => !document.querySelector('.shell').classList.contains('rail-folded'),
            undefined,
            { timeout: 5000 }
          )
        }
      ],
      [
        '左栏 再收起',
        async () => {
          await fold(false)
          await page.waitForFunction(
            () => document.querySelector('.shell').classList.contains('rail-folded'),
            undefined,
            { timeout: 5000 }
          )
        }
      ]
    ]

    for (const [where, press] of switches) {
      await press()
      await twoFrames()
      const seen = await edges()
      const frame =
        seen.paper.width <= seen.view.right - seen.view.left + 1
          ? seen.paper
          : { left: Math.max(seen.paper.left, seen.view.left), right: Math.min(seen.paper.right, seen.view.right) }
      for (const [name, band] of [
        ['页眉', seen.head],
        ['工具条', seen.bar]
      ]) {
        assert.ok(
          Math.abs(band.left - frame.left) <= 1,
          `${where} 后两帧：${name}左 ${band.left} ≠ ${frame.left}`
        )
        assert.ok(
          Math.abs(band.right - frame.right) <= 1,
          `${where} 后两帧：${name}右 ${band.right} ≠ ${frame.right}`
        )
      }
      // The foot has no frame of its own: the pen at its right end is the paper's
      // right edge, and the count rides 8px to its left.
      assert.ok(
        Math.abs(seen.dock.right - frame.right) <= 1,
        `${where} 后两帧：笔记浮钮右 ${seen.dock.right} ≠ ${frame.right}`
      )
      console.log(
        `${where} 后两帧 · 纸 ${Math.round(frame.left)}–${Math.round(frame.right)} · 页眉 ${Math.round(seen.head.left)}/${Math.round(seen.head.right)} · 工具条 ${Math.round(seen.bar.left)}/${Math.round(seen.bar.right)}`
      )
    }
  }
)
