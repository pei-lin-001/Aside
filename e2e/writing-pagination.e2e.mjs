/**
 * 逐页分页, end to end: pages shown one by one, breaks that never cut a line,
 * a caret that crosses a page in one keypress, a page break node, and what
 * typing into a long manuscript costs.
 *
 * The assertions are geometric and read from the page the reader sees: how many
 * pages, where the sheet's seam is, whether the two characters either side of a
 * break are on different lines of the manuscript's own continuous layout. The
 * page count is the pagination spike's (`experiments/pagination-spike`, 29 pages
 * for `tests/fixtures/writing/long.json` on a full A4 sheet).
 *
 *   ASIDE_E2E_OUT=out-e2e-pagination node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --test e2e/writing-pagination.e2e.mjs
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, frames, goto, launchApp, setWindowSize, waitUntil } from './harness.mjs'

const FIXTURES = new URL('../tests/fixtures/writing/', import.meta.url)
const LONG = JSON.parse(await readFile(new URL('long.json', FIXTURES), 'utf8'))
const REFERENCES = JSON.parse(await readFile(new URL('references-zh.json', FIXTURES), 'utf8'))

/** The window wide enough for a full A4 sheet: 16cm of measure plus its margins. */
const WIDE = [1700, 1000]
/** Where the screenshots land (`e2e/harness.mjs` writes its own beside them). */
const SHOTS = '/tmp/aside-e2e/shots'

async function boot(t, label, { seed, theme } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      if (theme) settings.preferences = { theme }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...((await seed?.({ userData, root: project })) ?? {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await setWindowSize(page, ...WIDE)
  return { app, page }
}

async function openManuscript(page, folder) {
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder })
  await page.waitForSelector('.we-prose', { timeout: 10000 })
}

/** The pagination plugin's own counters, read through the e2e bridge. */
async function paginated(page) {
  const state = await page.evaluate(() => {
    const hook = window.__asidePagination
    if (!hook) return null
    return {
      pages: hook.pages(),
      breaks: hook.breaks(),
      transactions: hook.transactions(),
      lastMs: hook.lastMs()
    }
  })
  return state
}

/**
 * Waits for the pages to be laid out and still: the same set of breaks on two
 * frames in a row, with at least `pages` of them.
 */
async function stablePages(page, { pages = 2, timeout = 30000 } = {}) {
  return waitUntil(
    async () => {
      const first = await paginated(page)
      if (!first || first.pages < pages) return false
      await frames(page, 3)
      const second = await paginated(page)
      if (!second || second.pages !== first.pages) return false
      return second.breaks.join(',') === first.breaks.join(',') ? second : false
    },
    { timeoutMs: timeout, intervalMs: 80, what: `分页稳定（至少 ${pages} 页）` }
  )
}

/** How many passes the plugin has run, and whether the last one changed anything. */
async function counters(page) {
  return page.evaluate(() => ({
    passes: window.__asidePagination.passes(),
    rounds: window.__asidePagination.rounds(),
    transactions: window.__asidePagination.transactions()
  }))
}

/**
 * Waits until the plugin has stopped working.
 *
 * Two reads a dozen frames apart with the same pass count mean nothing is
 * queued: the typing pause is 120 ms, and twelve frames is longer than that. A
 * read after a fixed sleep would be a guess about the same thing.
 */
async function quietPages(page, timeout = 20000) {
  return waitUntil(
    async () => {
      const before = await counters(page)
      await frames(page, 12)
      const after = await counters(page)
      return before.passes === after.passes && after.rounds === 0 ? after : false
    },
    { timeoutMs: timeout, intervalMs: 60, what: '分页不再重排' }
  )
}

/**
 * No page ends in the middle of a line.
 *
 * Read on the manuscript's *continuous* layout: pagination is switched off, the
 * page-break widgets leave, and every break's two neighbouring characters are
 * measured with their own DOM boxes. If they share a line, the widget was put
 * between two characters of one line — the spike's worst defect, and the one
 * that made a formula end a page while the rest of its sentence started the
 * next.
 *
 * The plugin's own line-box measurement is what places the breaks, so this
 * check would agree with it by construction if it used the same code; it does
 * not — it reads the boxes of single characters either side of the position in
 * the unpaginated layout instead.
 */
async function assertNoSplitLines(page, breaks) {
  await page.evaluate(() => window.__asidePagination.setEnabled(false))
  await waitUntil(
    async () => (await page.evaluate(() => document.querySelectorAll('.pg-break').length)) === 0,
    { timeoutMs: 10000, intervalMs: 50, what: '分页装饰撤掉' }
  )
  await frames(page, 3)
  const boxes = await page.evaluate(
    (positions) => window.__asidePagination.charBoxes(positions),
    breaks
  )
  const split = boxes
    .map((box, index) => ({ pos: breaks[index], box }))
    .filter(({ box }) => {
      if (!box.before || !box.after) return false
      return Math.abs(box.after.top - box.before.top) < 2
    })
  await page.evaluate(() => window.__asidePagination.setEnabled(true))
  await frames(page, 2)
  assert.deepEqual(
    split.map((item) => item.pos),
    [],
    '这些断点把一行劈成了两页'
  )
}

/**
 * Scrolls the pane so that a page-break widget sits at the top of it.
 *
 * The pane scrolls smoothly, and a smooth scroll read on the next frame is a
 * scroll that has not arrived yet; the style is turned off for the jump and back
 * on afterwards.
 */
async function scrollWidgetToTop(page, index) {
  const ok = await page.evaluate((at) => {
    const pane = document.querySelector('.we-scroll')
    const widget = [...document.querySelectorAll('.pg-break')][at]
    if (!pane || !widget) return false
    const behavior = pane.style.scrollBehavior
    pane.style.scrollBehavior = 'auto'
    pane.scrollTop += widget.getBoundingClientRect().top - pane.getBoundingClientRect().top
    pane.style.scrollBehavior = behavior
    return true
  }, index)
  await frames(page, 3)
  return ok
}

/** Scrolls the pane so that a page-break widget sits in the middle of it. */
async function scrollWidgetIntoView(page, index) {
  const ok = await page.evaluate((at) => {
    const pane = document.querySelector('.we-scroll')
    const widget = [...document.querySelectorAll('.pg-break')][at]
    if (!pane || !widget) return false
    const behavior = pane.style.scrollBehavior
    pane.style.scrollBehavior = 'auto'
    const view = pane.getBoundingClientRect()
    const rect = widget.getBoundingClientRect()
    pane.scrollTop += rect.top + rect.height / 2 - (view.top + view.height / 2)
    pane.style.scrollBehavior = behavior
    return true
  }, index)
  await frames(page, 3)
  return ok
}

/** The page-break widget's rectangle, in client px. */
async function widgetRects(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.pg-break')].map((element) => {
      const rect = element.getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height }
    })
  )
}

/**
 * Scrolls a document position to the middle of the pane, then reads the boxes
 * of the characters either side of it.
 *
 * The pane's own `scroll-behavior` is smooth, and a smooth scroll read on the
 * next frame is a scroll that has not arrived yet: the style is turned off for
 * the jump and back on afterwards, the way the editor's own `seek` does.
 */
async function charBoxesAt(page, pos) {
  await page.evaluate((at) => {
    const pane = document.querySelector('.we-scroll')
    const box = window.__asidePagination.charBoxes([at])[0]
    const target = box?.after ?? box?.before
    if (!pane || !target) return
    const behavior = pane.style.scrollBehavior
    pane.style.scrollBehavior = 'auto'
    const view = pane.getBoundingClientRect()
    pane.scrollTop += target.top - (view.top + view.height / 2)
    pane.style.scrollBehavior = behavior
  }, pos)
  await frames(page, 3)
  return page.evaluate((at) => window.__asidePagination.charBoxes([at])[0], pos)
}

test('长文按 A4 一页页断开：页数、页距，以及每个断点都落在行首', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-pages', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '长文')
    const state = await stablePages(page, { pages: 10 })
    // The spike measured 29 pages for this manuscript on a full A4 sheet; the
    // sheet here is the same 21cm, so the number is the evidence that the two
    // pages agree — ±1 for the fixtures' own line-rounding.
    assert.ok(
      Math.abs(state.pages - 29) <= 1,
      `页数是 ${state.pages}，试做实测 29`
    )
    console.log(JSON.stringify({ pages: state.pages, breaks: state.breaks.length }))

    // The sheet is the paper: 21cm wide, and one page tall per A4's ratio.
    const paper = await page.evaluate(() => {
      const rect = document.querySelector('.we-page').getBoundingClientRect()
      return { width: rect.width, height: rect.height }
    })
    assert.ok(Math.abs(paper.width - 793.7) <= 1.5, `纸宽 ${paper.width}，应约为 21cm`)

    await assertNoSplitLines(page, state.breaks)

    // Every seam is the same height below the content it ends, so the page tops
    // are exactly one page and one seam apart.
    await stablePages(page, { pages: 10 })
    await quietPages(page)
    const rects = await widgetRects(page)
    const pageTops = rects.map((rect) => rect.bottom)
    const pitch = pageTops.slice(1).map((top, index) => top - pageTops[index])
    // Page tops sit on one grid: a page is one content area and one seam. The
    // number is what the reader sees as "every page is the same height", and it
    // is the one thing a break placed from a line's text alone gets wrong.
    for (const distance of pitch) {
      assert.ok(Math.abs(distance - pitch[0]) <= 1, `页距 ${distance} 与 ${pitch[0]} 不一致`)
    }
    // The page below a break starts where the seam ends: no content above it.
    const heights = rects.map((rect) => Math.round(rect.height))
    assert.ok(heights.every((height) => height > 200), `缝隙高度 ${heights.join(',')}`)

    assert.ok(await scrollWidgetIntoView(page, 2), '找不到第三个分页')
    await app.screenshot('page-seam')
  } catch (error) {
    console.log(await app.screenshot('pagination-pages-fail'))
    throw error
  }
})

/**
 * Everything the paper is made of, read off the sheets the reader sees.
 *
 * The tokens are resolved by the browser itself (a probe element wearing the
 * variable), so this file never spells a colour or a radius of its own.
 */
async function sheetFacts(page) {
  return page.evaluate(() => {
    const probe = (property, token) => {
      const element = document.createElement('div')
      element.style.setProperty(property, `var(${token})`)
      document.body.append(element)
      const value = getComputedStyle(element).getPropertyValue(property)
      element.remove()
      return value
    }
    const column = document.querySelector('.we-page')
    const sheets = [...document.querySelectorAll('[data-landmark="we-page"]')].map((element, index) => {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      const number = element.querySelector('.pg-num')
      const numberStyle = number ? getComputedStyle(number) : null
      return {
        index,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
        background: style.backgroundColor,
        radius: style.borderRadius,
        shadow: style.boxShadow,
        number: number?.textContent?.trim() ?? null,
        numberColor: numberStyle?.color ?? null,
        numberSize: numberStyle?.fontSize ?? null,
        numberSelect: numberStyle?.userSelect ?? null,
        numberEditable: Boolean(number?.closest('[contenteditable="true"]'))
      }
    })
    const layer = document.querySelector('.pg-sheets')
    const columnRect = column.getBoundingClientRect()
    return {
      sheets,
      paper: probe('background-color', '--paper-raise'),
      ink3: probe('color', '--ink-3'),
      small: probe('font-size', '--fs-2xs'),
      radius: probe('border-radius', '--r-md'),
      desk: probe('background-color', '--paper'),
      seam: parseFloat(getComputedStyle(column).getPropertyValue('--sheet-gap')) || 0,
      column: {
        top: columnRect.top,
        bottom: columnRect.bottom,
        background: getComputedStyle(column).backgroundColor
      },
      layer: layer ? { pointer: getComputedStyle(layer).pointerEvents } : null
    }
  })
}

test('每页一张纸：互不重叠、等宽，页码连续，缝里不是纸', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-sheets', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '长文')
    const state = await stablePages(page, { pages: 10 })
    await quietPages(page)
    const facts = await sheetFacts(page)
    const { sheets } = facts

    // One sheet per page, numbered in order: the number is the page's, not the
    // manuscript's, and a reader can count pages on the screen now.
    assert.equal(sheets.length, state.pages, `纸有 ${sheets.length} 张，分页说有 ${state.pages} 页`)
    assert.deepEqual(
      sheets.map((sheet) => sheet.number),
      sheets.map((_, index) => String(index + 1)),
      '页码不是 1、2、3…'
    )

    // The page numbers are page furniture: not selectable, not editable, in the
    // small quiet rank.
    for (const sheet of sheets) {
      assert.equal(sheet.numberSelect, 'none', `第 ${sheet.index + 1} 页的页码可以被选中`)
      assert.equal(sheet.numberEditable, false, `第 ${sheet.index + 1} 页的页码在正文里`)
      assert.equal(sheet.numberColor, facts.ink3, '页码不是次要色')
      assert.equal(sheet.numberSize, facts.small, '页码不是小号字')
    }

    // Every page is the same sheet: equal width, one page tall, one seam apart,
    // and no two of them overlap anywhere.
    const widths = sheets.map((sheet) => sheet.width)
    const heights = sheets.map((sheet) => sheet.height)
    assert.ok(Math.max(...widths) - Math.min(...widths) <= 0.5, `纸宽不等：${widths.join('、')}`)
    assert.ok(Math.max(...heights) - Math.min(...heights) <= 1, `纸高不等：${heights.join('、')}`)
    for (let index = 1; index < sheets.length; index += 1) {
      const gap = sheets[index].top - sheets[index - 1].bottom
      assert.ok(gap > 0, `第 ${index} 张和第 ${index + 1} 张纸重叠了 ${(-gap).toFixed(1)}px`)
      assert.ok(
        Math.abs(gap - facts.seam) <= 1,
        `第 ${index} 张和第 ${index + 1} 张纸之间是 ${gap.toFixed(1)}px，设计里是 ${facts.seam}px`
      )
    }

    // The paper language of a file or a PDF: a surface above the desk, the same
    // corners, the same wide soft shadow — and the text column paints none of it.
    for (const sheet of sheets) {
      assert.equal(sheet.background, facts.paper, `第 ${sheet.index + 1} 张纸不是纸面色`)
      assert.equal(sheet.radius, facts.radius, `第 ${sheet.index + 1} 张纸的圆角和别的纸面不一致`)
      assert.notEqual(sheet.shadow, 'none', `第 ${sheet.index + 1} 张纸没有阴影`)
    }
    assert.equal(facts.paper === facts.desk, false, '纸色和桌面色是同一个值')
    assert.equal(facts.column.background, 'rgba(0, 0, 0, 0)', '文字栏自己还画着一层纸')
    assert.equal(facts.layer?.pointer, 'none', '纸壳层会挡住正文的指针')

    // What is under the last sheet belongs to the pane: the column ends with the
    // paper, and the ground above the first sheet and below the last is the
    // pane's own padding — unchanged from the one long sheet.
    const last = sheets[sheets.length - 1]
    assert.ok(Math.abs(facts.column.bottom - last.bottom) <= 1, `栏在 ${facts.column.bottom}，最后一张纸到 ${last.bottom}`)

    // The seam is the desk, not a sheet: nothing a reader can hit between two
    // pages belongs to a page.
    assert.ok(await scrollWidgetIntoView(page, 0), '找不到第一个分页')
    const seam = await page.evaluate(() => {
      const papers = [...document.querySelectorAll('[data-landmark="we-page"]')]
      const above = papers[0].getBoundingClientRect()
      const below = papers[1].getBoundingClientRect()
      const x = above.left + above.width / 2
      const y = (above.bottom + below.top) / 2
      const hit = document.elementFromPoint(x, y)
      return {
        x,
        y,
        hit: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className)}` : null,
        sheet: Boolean(hit?.closest?.('[data-landmark="we-page"]'))
      }
    })
    assert.ok(seam.hit, `缝里那一点 (${seam.x}, ${seam.y}) 不在屏幕上，没有量到`)
    assert.equal(seam.sheet, false, `缝里命中的是纸：${seam.hit}`)
    assert.match(seam.hit ?? '', /we-prose|we-doc|we-page/, `缝里命中的不是稿纸本身：${seam.hit}`)

    // Switching pagination off leaves one sheet, and turning it back on draws
    // them all again: the paper follows the breaks, it is not a second opinion.
    await page.evaluate(() => window.__asidePagination.setEnabled(false))
    await waitUntil(
      async () =>
        (await page.evaluate(() => document.querySelectorAll('[data-landmark="we-page"]').length)) === 1,
      { timeoutMs: 10000, intervalMs: 50, what: '关掉分页只剩一张纸' }
    )
    await page.evaluate(() => window.__asidePagination.setEnabled(true))
    const again = await stablePages(page, { pages: 10 })
    assert.equal(again.pages, state.pages, '再打开分页，页数和之前不一样')
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('[data-landmark="we-page"]').length),
      again.pages,
      '再打开分页，纸的张数没有跟着回来'
    )
  } catch (error) {
    console.log(await app.screenshot('pagination-sheets-fail'))
    throw error
  }
})

test('行内公式所在段落跨页：断在行首，那一句不会从半行开始', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-math', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '长文')
    const state = await stablePages(page, { pages: 10 })
    // Which breaks sit inside a paragraph that carries an inline formula.
    const inMath = await page.evaluate(() => {
      const widgets = [...document.querySelectorAll('.pg-break')]
      return widgets
        .map((widget, index) => ({
          index,
          math: Boolean(widget.parentElement?.closest('p')?.querySelector('.math-atom.is-inline'))
        }))
        .filter((item) => item.math)
        .map((item) => item.index)
    })
    assert.ok(inMath.length > 0, '长文里没有一处「含行内公式的段落跨页」，场景没测到点上')

    await assertNoSplitLines(page, state.breaks)

    // The picture: a page's foot and the next page's head inside a paragraph
    // with a formula on the line above the seam.
    await stablePages(page, { pages: 10 })
    assert.ok(await scrollWidgetIntoView(page, inMath[0]), '找不到含行内公式的分页')
    await app.screenshot('page-math-seam')
  } catch (error) {
    console.log(await app.screenshot('pagination-math-fail'))
    throw error
  }
})

test('在第 2 页中间真实打字 10 行：断点后移，仍然不劈行', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-typing', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '长文')
    const before = await stablePages(page, { pages: 10 })

    // The middle of page 2, between the first seam and the second.
    assert.ok(await scrollWidgetToTop(page, 0), '找不到第一个分页')
    const spot = await page.evaluate(() => {
      const widgets = [...document.querySelectorAll('.pg-break')]
      const first = widgets[0]?.getBoundingClientRect()
      const second = widgets[1]?.getBoundingClientRect()
      const paper = document.querySelector('.we-page').getBoundingClientRect()
      if (!first || !second) return null
      return {
        x: paper.left + paper.width * 0.4,
        y: first.bottom + (second.top - first.bottom) * 0.45
      }
    })
    assert.ok(spot, '找不到第 2 页')
    await page.mouse.click(spot.x, spot.y)
    await frames(page, 2)
    const caret = await page.evaluate(() => window.__asidePagination.caret())
    assert.ok(caret.from > before.breaks[0], '光标没有落在第 2 页')

    // Ten lines of real typing: a word and a newline, ten times.
    for (let line = 0; line < 10; line += 1) {
      await page.keyboard.type(`新写的一句${line + 1}。`)
      await page.keyboard.press('Enter')
    }
    const after = await stablePages(page, { pages: 11 })
    assert.ok(
      after.pages > before.pages || after.breaks.join(',') !== before.breaks.join(','),
      '打了十行，分页没有跟着动'
    )
    // Everything below the caret moved: the break that was on the edited page is
    // not where it was.
    assert.notDeepEqual(after.breaks.slice(1, 4), before.breaks.slice(1, 4))

    await assertNoSplitLines(page, after.breaks)
    await app.screenshot('page-after-typing')
  } catch (error) {
    console.log(await app.screenshot('pagination-typing-fail'))
    throw error
  }
})

test('方向键：一次越过分页，不用按两次', { timeout: 120_000 }, async (t) => {
  const { page } = await boot(t, 'pagination-arrows', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  await openManuscript(page, '长文')
  const state = await stablePages(page, { pages: 10 })
  // The first character of the page below the seam: the caret there is where a
  // reader is when the page turns, and the key has to cross the seam in one
  // press — the spike needed two, because the caret stopped inside the widget.
  const pos = state.breaks[1]
  const boxes = await charBoxesAt(page, pos)
  assert.ok(boxes.after, '断点后面没有字')

  await page.mouse.click(boxes.after.left + 2, (boxes.after.top + boxes.after.bottom) / 2)
  await frames(page, 2)
  const placed = await page.evaluate(() => window.__asidePagination.caret())
  assert.equal(placed.from, pos, '光标没有落在新页的第一字之前')

  await page.keyboard.press('ArrowLeft')
  await frames(page, 2)
  const left = await page.evaluate(() => window.__asidePagination.caret())
  assert.equal(left.from, pos - 1, '← 第一次没有退回上一页')

  await page.keyboard.press('ArrowRight')
  await frames(page, 2)
  const right = await page.evaluate(() => window.__asidePagination.caret())
  assert.equal(right.from, pos, '→ 第一次没有越过分页')

  // The vertical keys: one press up goes to the last line of the page above.
  await page.keyboard.press('ArrowUp')
  await frames(page, 2)
  const up = await page.evaluate(() => window.__asidePagination.caret())
  assert.ok(up.from < pos, `↑ 没有离开新页（${up.from}）`)
  await page.keyboard.press('ArrowDown')
  await frames(page, 2)
  const down = await page.evaluate(() => window.__asidePagination.caret())
  assert.ok(down.from >= pos, `↓ 没有回到新页（${down.from}）`)

  // Typing on the new page lands where the caret is, not inside the seam.
  await page.keyboard.type('跨页。')
  await frames(page, 2)
  const typed = await page.evaluate(() => document.querySelector('.we-prose').textContent)
  assert.ok(typed.includes('跨页。'), '过页之后打的字没有进文档')
})

test('分页符：一条虚线、后面一块从新页顶上开始，可选中可删', { timeout: 120_000 }, async (t) => {
  const document = {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '分页符' }] },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '一、前' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '这一页只有这一段。' }] },
        { type: 'page_break' },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '二、后' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '这一块应当在新页顶上。' }] }
      ]
    }
  }
  const { app, page } = await boot(t, 'pagination-break', {
    seed: async ({ root }) => {
      await writeManuscript(root, '分页符', document, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '分页符')
    const state = await waitUntil(
      async () => {
        const at = await paginated(page)
        return at && at.pages === 2 ? at : false
      },
      { timeoutMs: 20000, intervalMs: 100, what: '分页符把文稿分成两页' }
    )
    assert.equal(state.pages, 2)

    // The node is a state label and a rule, not a paragraph of words.
    const look = await page.evaluate(() => {
      const node = document.querySelector('.we-prose .page-break')
      if (!node) return null
      const style = getComputedStyle(node)
      const label = getComputedStyle(node, '::after').content
      return { border: style.borderTopStyle, label, height: node.getBoundingClientRect().height }
    })
    assert.ok(look, '分页符节点没有画出来')
    assert.equal(look.border, 'dashed')
    assert.match(look.label, /分页符/)
    assert.ok(look.height > 8, '分页符没有可点的高度')

    // The block after the break starts on the new page, at the head of it: the
    // seam ends, the block's own space before it (its margin) is the only thing
    // between the two, and nothing of the previous page is below the seam.
    const seam = await page.evaluate(() => {
      const widget = document.querySelector('.pg-break')
      const heading = [...document.querySelectorAll('.we-prose > *')].find((node) =>
        node.textContent.includes('二、后')
      )
      const before = [...document.querySelectorAll('.we-prose > *')].find((node) =>
        node.textContent.includes('这一页只有这一段')
      )
      if (!widget || !heading) return null
      const a = widget.getBoundingClientRect()
      const b = heading.getBoundingClientRect()
      return {
        seamTop: a.top,
        seamBottom: a.bottom,
        headingTop: b.top,
        marginTop: parseFloat(getComputedStyle(heading).marginTop) || 0,
        previousBottom: before ? before.getBoundingClientRect().bottom : null
      }
    })
    assert.ok(seam, '找不到分页后的块')
    assert.ok(
      seam.previousBottom !== null && seam.previousBottom <= seam.seamTop + 0.5,
      `分页符前的一段在 ${seam.previousBottom}，已经越过缝隙顶 ${seam.seamTop}`
    )
    assert.ok(
      Math.abs(seam.headingTop - (seam.seamBottom + seam.marginTop)) <= 1.5,
      `下一页的块顶在 ${seam.headingTop}，缝隙底 ${seam.seamBottom}，块前留白 ${seam.marginTop}`
    )

    await app.screenshot('page-break-node')

    // A press on the rule selects it; Delete takes the block out and the page
    // goes with it.
    const box = await page.locator('.we-prose .page-break').boundingBox()
    assert.ok(box)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await frames(page, 2)
    const selected = await page.evaluate(() =>
      document.querySelector('.we-prose .page-break')?.classList.contains('ProseMirror-selectednode')
    )
    assert.equal(selected, true, '点分页符没有选中它')
    await page.keyboard.press('Backspace')
    await waitUntil(
      async () =>
        (await page.evaluate(() => document.querySelectorAll('.we-prose .page-break').length)) === 0,
      { timeoutMs: 10000, intervalMs: 50, what: '分页符被删掉' }
    )
    const gone = await waitUntil(
      async () => {
        const at = await page.evaluate(() => window.__asidePagination.pages())
        return at === 1 ? at : false
      },
      { timeoutMs: 15000, intervalMs: 100, what: '删掉分页符后回到一页' }
    )
    assert.equal(gone, 1)
  } catch (error) {
    console.log(await app.screenshot('pagination-break-fail'))
    throw error
  }
})

/**
 * The pictures of the paper: two pages in both themes, a narrow window, and three
 * whole pages in one frame.
 *
 * Not assertions about the product (the scenario above measures it); these are
 * for a person to look at. Every one is taken with the pages settled, not
 * mid-layout.
 */
test('截图：两页交界（浅色、深色）、窄窗 900、整页三张', { timeout: 180_000 }, async (t) => {
  const long = async ({ root }) => {
    await writeManuscript(root, '长文', LONG, REFERENCES)
    return {}
  }

  const light = await boot(t, 'pagination-shots-light', { seed: long })
  await openManuscript(light.page, '长文')
  await stablePages(light.page, { pages: 3 })
  await quietPages(light.page)

  // The seam between page one and page two, in the middle of the pane.
  assert.ok(await scrollWidgetIntoView(light.page, 0), '找不到第一个分页')
  await light.app.screenshot('page-seam-light')

  // A selection that crosses the seam: the highlight is the browser's own, it
  // stays on the paper, and nothing in the paper layer cuts it.
  const lastLine = await light.page.evaluate(() => {
    const widget = document.querySelector('.pg-break')
    const rect = widget.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top - 12 }
  })
  await light.page.mouse.click(lastLine.x, lastLine.y)
  await frames(light.page, 2)
  for (let line = 0; line < 6; line += 1) await light.page.keyboard.press('Shift+ArrowDown')
  await frames(light.page, 3)
  await light.app.screenshot('page-selection')
  await light.page.keyboard.press('ArrowLeft')
  await frames(light.page, 2)

  // A narrow window: the sheet is pressed narrower, the page is still a page.
  await setWindowSize(light.page, 900, 1000)
  await stablePages(light.page, { pages: 3, timeout: 60000 })
  await quietPages(light.page)
  assert.ok(await scrollWidgetIntoView(light.page, 0), '窄窗里找不到第一个分页')
  await light.app.screenshot('page-narrow-900')

  // Three whole pages in one frame: the paper layer is scaled down as a whole
  // (`transform` on the sheet is painted, not laid out), so the pages still break
  // where they do at full size.
  await setWindowSize(light.page, ...WIDE)
  await stablePages(light.page, { pages: 3 })
  const overview = await threePageShot(light.app, 'page-overview')
  console.log(overview)

  const dark = await boot(t, 'pagination-shots-dark', { seed: long, theme: 'dark' })
  await openManuscript(dark.page, '长文')
  await stablePages(dark.page, { pages: 3 })
  await quietPages(dark.page)
  assert.ok(await scrollWidgetIntoView(dark.page, 0), '深色下找不到第一个分页')
  await dark.app.screenshot('page-seam-dark')
})

/**
 * Three whole pages in one picture: the sheet is scaled to fit the pane.
 *
 * The clip is written around the paper itself, so the picture is the three sheets
 * and the desk between them rather than a wall of empty desk.
 */
async function threePageShot(app, name) {
  const page = app.page
  await page.evaluate(() => {
    const sheet = document.querySelector('.we-sheet')
    const pane = document.querySelector('.we-scroll')
    sheet.style.transformOrigin = 'top center'
    sheet.style.transform = 'scale(0.27)'
    pane.style.scrollBehavior = 'auto'
    pane.scrollTop = 0
  })
  await stablePages(page, { pages: 3 })
  await frames(page, 4)
  const clip = await page.evaluate(() => {
    const papers = [...document.querySelectorAll('[data-landmark="we-page"]')].slice(0, 3)
    const first = papers[0].getBoundingClientRect()
    const last = papers[papers.length - 1].getBoundingClientRect()
    return {
      x: first.left - 24,
      y: first.top - 24,
      width: first.width + 48,
      height: last.bottom - first.top + 48
    }
  })
  mkdirSync(SHOTS, { recursive: true })
  const path = join(SHOTS, `${name}.png`)
  await page.screenshot({ path, clip })
  return path
}

/**
 * What typing costs on a fifty-page manuscript.
 *
 * The same 100 real keypresses, once with pagination on and once with it off, in
 * the middle of a document twice as long as `long.json` (57 pages in the spike).
 * `keydown` to the next animation frame is the number the reader feels; the
 * medians are what has to stay within 2 ms of each other, because that is the
 * difference between "the keystroke was handled" and "the page was laid out
 * under the keystroke".
 */
test('性能：57 页文稿连续按键 100 次，按键处理时长与关闭分页相差 ≤ 2 ms', { timeout: 180_000 }, async (t) => {
  const doubled = JSON.parse(JSON.stringify(LONG))
  const [title, ...rest] = doubled.doc.content
  const copy = JSON.parse(JSON.stringify(rest))
  const renumber = (nodes, suffix) => {
    for (const node of nodes) {
      if (node.attrs && typeof node.attrs.id === 'string' && node.attrs.id) node.attrs.id += suffix
      if (node.content) renumber(node.content, suffix)
    }
  }
  renumber(copy, '-b')
  doubled.doc.content = [title, ...rest, ...copy]

  const { app, page } = await boot(t, 'pagination-perf', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', doubled, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '长文')
    const state = await stablePages(page, { pages: 50, timeout: 60000 })
    assert.ok(state.pages >= 50, `页数只有 ${state.pages}`)

    /**
     * 100 real keystrokes in the middle of the manuscript, timed keydown→frame.
     *
     * The place is a fraction of the scroll range, not a page-break widget: the
     * off run has no widgets at all, and the same keystrokes have to land in the
     * same part of the same manuscript to be comparable.
     */
    const typeAndMeasure = async (text, fraction) => {
      await page.evaluate((where) => {
        const pane = document.querySelector('.we-scroll')
        const paper = document.querySelector('.we-page')
        const behavior = pane.style.scrollBehavior
        pane.style.scrollBehavior = 'auto'
        pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * where
        pane.style.scrollBehavior = behavior
        window.__spot = {
          x: paper.getBoundingClientRect().left + 200,
          y: pane.getBoundingClientRect().top + pane.clientHeight / 2
        }
        return true
      }, fraction)
      await frames(page, 3)
      const point = await page.evaluate(() => window.__spot)
      await page.mouse.click(point.x, point.y)
      await frames(page, 2)

      // A warm-up burst at the same place, unmeasured: the first keystrokes in a
      // fresh window pay for compiling the editor's own listeners, and both
      // configurations must be measured warm for the difference to mean anything.
      await page.keyboard.type('warm up the editor before the measurement;', { delay: 24 })
      await quietPages(page)
      await page.evaluate(() => {
        const paper = document.querySelector('.we-page')
        const pane = document.querySelector('.we-scroll')
        return { x: paper.getBoundingClientRect().left + 200, y: pane.getBoundingClientRect().top + pane.clientHeight / 2 }
      })

      await page.evaluate(() => {
        window.__keySamples = []
        window.__keyListener = () => {
          const started = performance.now()
          requestAnimationFrame(() => window.__keySamples.push(performance.now() - started))
        }
        document.addEventListener('keydown', window.__keyListener, true)
      })
      const before = await paginated(page)
      await page.keyboard.type(text, { delay: 24 })
      const samples = await page.evaluate(() => {
        document.removeEventListener('keydown', window.__keyListener, true)
        return window.__keySamples.slice()
      })
      // The hand stops here: the passes that follow are the ones the typing asked
      // for, and nothing may still be running afterwards.
      const settled = await quietPages(page)
      const after = await paginated(page)
      await frames(page, 12)
      const later = await paginated(page)
      const grew = later.transactions - after.transactions
      // A run whose keys went elsewhere times nothing: the keystroke has to have
      // reached the manuscript.
      const landed = await page.evaluate(
        (needle) => document.querySelector('.we-prose').textContent.includes(needle),
        text.slice(0, 12)
      )
      assert.ok(landed, '这一百次按键没有进文稿，计时没有意义')
      return {
        median: median(samples),
        pressMs: after.lastMs,
        transactions: after.transactions - before.transactions,
        pages: after.pages,
        counters: settled,
        grew
      }
    }

    // ASCII on purpose: a Chinese character goes in through `insertText` (no
    // keydown at all), and the cost being measured is the keystroke's.
    const typing = 'the quick brown fox jumps over the lazy dog and the page keeps the caret on its line;'
    // `setEnabled(false)` is the plugin's own switch: the same editor, the same
    // document, the same keystrokes, no page layout at all. Off first, so the
    // paginated run is the warmer of the two — the difference must not be the
    // window getting up to speed.
    await page.evaluate(() => window.__asidePagination.setEnabled(false))
    await waitUntil(
      async () => (await page.evaluate(() => document.querySelectorAll('.pg-break').length)) === 0,
      { timeoutMs: 10000, intervalMs: 50, what: '关闭分页' }
    )
    const off = await typeAndMeasure('without pagination the same hundred keys type the same words into the same page;', 0.5)
    await page.evaluate(() => window.__asidePagination.setEnabled(true))
    await stablePages(page, { pages: 50, timeout: 60000 })
    await quietPages(page)
    const on = await typeAndMeasure(typing, 0.5)

    console.log(
      JSON.stringify({
        pages: state.pages,
        on,
        off,
        diff: Math.round((on.median - off.median) * 100) / 100
      })
    )
    // A re-layout can take two or three passes to land every page exactly on the
    // grid (the first one measures a column with no breaks in it); what must not
    // happen is one per keystroke.
    assert.ok(
      on.transactions <= 6,
      `打字期间发生了 ${on.transactions} 次分页事务，应当远少于 100 次按键`
    )
    assert.ok(on.pressMs <= 25, `停手后的那次重排 ${on.pressMs.toFixed(1)} ms，应 ≤ 25 ms`)
    assert.ok(
      on.median - off.median <= 2,
      `按键中位数：开 ${on.median.toFixed(2)} ms，关 ${off.median.toFixed(2)} ms`
    )
  } catch (error) {
    console.log(await app.screenshot('pagination-perf-fail'))
    throw error
  }
})

function median(values) {
  const sorted = [...values].sort((a = 0, b = 0) => a - b)
  if (!sorted.length) return 0
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** One cell of the fixture table, as `document.json` holds it. */
function cell(text, header = false) {
  return {
    type: header ? 'table_header' : 'table_cell',
    content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }]
  }
}

/**
 * A manuscript whose table is taller than a page: a head row and `rows` body
 * rows, each labelled with its own number so a typed character can be traced
 * back to the row it landed in.
 */
function tableDoc(rows = 60) {
  const body = []
  for (let index = 0; index < rows; index += 1) {
    body.push({
      type: 'table_row',
      content: [cell(`行 ${index + 1}`), cell(`值 ${index + 1}`), cell(`注 ${index + 1}`)]
    })
  }
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '表格跨页' }] },
        // Enough text above it that the table starts part-way down a page: the
        // break has to fall inside the table, not at its top.
        { type: 'paragraph', content: [{ type: 'text', text: '表格前面的一段正文。'.repeat(24) }] },
        {
          type: 'table_block',
          attrs: { id: 'tbl-long' },
          content: [
            { type: 'table_caption', content: [{ type: 'text', text: '表 1 一页放不下的表' }] },
            {
              type: 'table',
              content: [{ type: 'table_row', content: [cell('行', true), cell('值', true), cell('注', true)] }, ...body]
            }
          ]
        },
        { type: 'paragraph', content: [{ type: 'text', text: '表格之后的一段。' }] }
      ]
    }
  }
}

/** The table's page breaks and the heads repeated under them, read off the DOM. */
async function tableBreaks(page) {
  return page.evaluate(() => {
    const sheets = [...document.querySelectorAll('[data-landmark="we-page"]')].map((sheet) => {
      const rect = sheet.getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom }
    })
    const breaks = [...document.querySelectorAll('.pg-table-break')].map((spacer) => {
      const rect = spacer.getBoundingClientRect()
      const heads = []
      for (let next = spacer.nextElementSibling; next; next = next.nextElementSibling) {
        if (!next.classList.contains('pg-table-head')) break
        const box = next.getBoundingClientRect()
        heads.push({
          top: box.top,
          bottom: box.bottom,
          height: box.height,
          editable: next.isContentEditable,
          select: getComputedStyle(next).userSelect,
          pointer: getComputedStyle(next).pointerEvents,
          cells: [...next.children].map((cell) => cell.textContent.trim())
        })
      }
      return { spacer: { top: rect.top, bottom: rect.bottom, height: rect.height }, heads }
    })
    const column = document.querySelector('.we-page')
    const caption = document.querySelector('[data-table-caption]')?.getBoundingClientRect()
    const head = document.querySelector('.we-prose [data-table-block] tr')?.getBoundingClientRect()
    return {
      sheets,
      breaks,
      caption: caption ? { top: caption.top, bottom: caption.bottom } : null,
      tableHeadRow: head ? { top: head.top, bottom: head.bottom } : null,
      marginTop: parseFloat(getComputedStyle(column).paddingTop) || 0,
      // Rows a reader could type into: the document's own, not the copies.
      rows: document.querySelectorAll('.we-prose tr:not(.pg-table-break):not(.pg-table-head)').length
    }
  })
}

/** The text a saved cell node holds. */
function cellText(cellNode) {
  return (cellNode.content ?? [])
    .map((block) => (block.content ?? []).map((run) => run.text ?? '').join(''))
    .join('')
}

/** The rows of the table in a saved `document.json`. */
function tableRowsOf(file) {
  const table = file.doc.content
    .find((node) => node.type === 'table_block')
    ?.content?.find((node) => node.type === 'table')
  return table?.content ?? []
}

test('表格跨页：在行间断开，下一页重复表头，行数不变', { timeout: 150_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-table', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '表格', tableDoc(), REFERENCES)
      return { dir }
    }
  })
  const dir = app.seed.dir
  const saved = join(dir, 'document.json')
  try {
    await openManuscript(page, '表格')
    await stablePages(page, { pages: 2 })
    await quietPages(page)
    const facts = await tableBreaks(page)

    // The table is one table in the document and several rows of it on the
    // paper: a break inside it is a row break, not a page of its own.
    assert.ok(facts.breaks.length >= 1, '表格没有跨页')
    for (const [index, item] of facts.breaks.entries()) {
      const head = item.heads[0]
      assert.ok(head, `第 ${index + 1} 个表格断点下面没有重复表头`)
      // The repeated head is the table's own head row, in order, at the very top
      // of the page the table continues on.
      assert.deepEqual(head.cells, ['行', '值', '注'], `第 ${index + 1} 个表头克隆不是原表头`)
      assert.ok(
        Math.abs(head.top - item.spacer.bottom) <= 1,
        `第 ${index + 1} 个表头克隆没有紧接在占位行下：${head.top - item.spacer.bottom}px`
      )
      const sheet = facts.sheets.find((box) => box.top <= head.top + 1 && box.bottom > head.top)
      assert.ok(sheet, `第 ${index + 1} 个表头克隆不在任何一张纸上`)
      // At the top of the page's content, give or take the few pixels the page
      // grid is anchored above the line it starts on (`pagination/index.ts`,
      // `anchorOf`): nothing of the table may be above the copy.
      const drop = head.top - (sheet.top + facts.marginTop)
      assert.ok(
        drop >= -1 && drop <= 8,
        `第 ${index + 1} 个表头克隆不在这页的版心顶：低了 ${drop.toFixed(1)}px`
      )
      // Page furniture: not editable, not selectable, and no pointer.
      assert.equal(head.editable, false, `第 ${index + 1} 个表头克隆可以编辑`)
      assert.equal(head.select, 'none', `第 ${index + 1} 个表头克隆可以被选中`)
      assert.equal(head.pointer, 'none', `第 ${index + 1} 个表头克隆会挡住指针`)
    }
    // Every page the table runs onto has a head: one clone per break, and breaks
    // are ordered down the paper.
    const pages = new Set(facts.breaks.map((item) => facts.sheets.findIndex((box) => box.top <= item.heads[0].top + 1 && box.bottom > item.heads[0].top)))
    assert.equal(pages.size, facts.breaks.length, '两处表格断点落在同一页')
    // The caption stays with the table's first row: the block is only ever cut
    // between two rows, never between the caption and the head.
    const onSheet = (box) => facts.sheets.find((sheet) => sheet.top <= box.top + 1 && sheet.bottom > box.top)
    assert.ok(facts.caption && facts.tableHeadRow, '找不到表题或表格首行')
    assert.equal(onSheet(facts.caption)?.top, onSheet(facts.tableHeadRow)?.top, '表题和表格首行分在了两页')
    assert.ok(facts.caption.bottom <= facts.tableHeadRow.top + 1, '表题跑到了表格下面')

    // The copies are not rows of the document.
    assert.equal(facts.rows, 61, `正文里的表格行是 ${facts.rows}，应是 60 行加一个表头`)
    assert.equal(tableRowsOf(JSON.parse(await readFile(saved, 'utf8'))).length, 61, '表格行数在文档里变了')

    // Typing into the first body row of a continued page lands in that row.
    const target = await page.evaluate(() => {
      const head = document.querySelector('.pg-table-head')
      const row = head?.nextElementSibling
      const cellEl = row?.children[0]
      if (!(cellEl instanceof HTMLElement)) return null
      const pane = document.querySelector('.we-scroll')
      const box = cellEl.getBoundingClientRect()
      const behavior = pane.style.scrollBehavior
      pane.style.scrollBehavior = 'auto'
      pane.scrollTop += box.top + box.height / 2 - (pane.getBoundingClientRect().top + pane.clientHeight / 2)
      pane.style.scrollBehavior = behavior
      return { label: cellEl.textContent.trim(), left: box.left + box.width / 2, top: box.top + box.height / 2 }
    })
    assert.ok(target, '第二页的表格里找不到可以打字的单元格')
    await frames(page, 3)
    const point = await page.evaluate((label) => {
      const cell = [...document.querySelectorAll('.we-prose td')].find((element) => element.textContent.trim() === label)
      const box = cell.getBoundingClientRect()
      return { left: box.left + box.width / 2, top: box.top + box.height / 2 }
    }, target.label)
    await page.mouse.click(point.left, point.top)
    await frames(page, 2)
    await page.keyboard.type('typed')
    await quietPages(page)

    // The evidence is the file: the character is in the cell that was pressed, it
    // did not land in a copy of the head, and no row was added or lost.
    // Where that row lives in the document, before anything is typed.
    const before = tableRowsOf(JSON.parse(await readFile(saved, 'utf8')))
    const expectedIndex = before.findIndex((row) => cellText(row.content[0]) === target.label)
    assert.ok(expectedIndex > 1, `按下的单元格是第 ${expectedIndex} 行，不在表格跨页后的那一页`)

    const after = await waitUntil(
      async () => {
        const rows = tableRowsOf(JSON.parse(await readFile(saved, 'utf8')))
        const typed = []
        rows.forEach((row, index) => {
          row.content.forEach((cellNode, column) => {
            if (cellText(cellNode).includes('typed')) typed.push({ index, column, text: cellText(cellNode) })
          })
        })
        return typed.length ? { rows: rows.length, typed } : false
      },
      { timeoutMs: 15000, intervalMs: 100, what: '打进去的字出现在保存的文档里' }
    )
    assert.deepEqual(
      after.typed,
      [{ index: expectedIndex, column: 0, text: `${target.label}typed` }],
      '打的字没有落在按下的那个单元格'
    )
    assert.equal(after.rows, 61, '打字后表格行数变了')
    console.log(JSON.stringify({ pages: facts.sheets.length, tableBreaks: facts.breaks.length, typed: after.typed }))

    // The pictures of the seam a table breaks on, in both themes.
    assert.ok(await scrollWidgetIntoView(page, 0), '找不到表格的跨页处')
    await app.screenshot('table-break-light')
    await page.evaluate(() => {
      const spacer = document.querySelector('.pg-table-break')
      const pane = document.querySelector('.we-scroll')
      const behavior = pane.style.scrollBehavior
      pane.style.scrollBehavior = 'auto'
      pane.scrollTop += spacer.getBoundingClientRect().top - pane.getBoundingClientRect().top - 260
      pane.style.scrollBehavior = behavior
    })
    await frames(page, 3)
    await app.screenshot('table-break-seam-light')

    const dark = await boot(t, 'pagination-table-dark', {
      theme: 'dark',
      seed: async ({ root }) => ({ dir: await writeManuscript(root, '表格', tableDoc(), REFERENCES) })
    })
    await openManuscript(dark.page, '表格')
    await stablePages(dark.page, { pages: 2 })
    await quietPages(dark.page)
    await dark.page.evaluate(() => {
      const spacer = document.querySelector('.pg-table-break')
      const pane = document.querySelector('.we-scroll')
      const behavior = pane.style.scrollBehavior
      pane.style.scrollBehavior = 'auto'
      pane.scrollTop += spacer.getBoundingClientRect().top - pane.getBoundingClientRect().top - 260
      pane.style.scrollBehavior = behavior
    })
    await frames(dark.page, 3)
    await dark.app.screenshot('table-break-dark')
  } catch (error) {
    console.log(await app.screenshot('pagination-table-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})

/**
 * Where the paper is in the pane, and whether both of its edges can be reached.
 *
 * The scroll box is driven to both of its ends: a page wider than the pane is
 * only honest if the reader can scroll from its left edge to its right one, and
 * a centred box that overflows in both directions leaves the left edge
 * unreachable from any scroll position.
 */
async function paperFacts(page) {
  return page.evaluate(() => {
    const pane = document.querySelector('.we-scroll')
    const column = document.querySelector('.we-page')
    const read = () => {
      const rect = column.getBoundingClientRect()
      const box = pane.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width, paneLeft: box.left, paneRight: box.left + pane.clientWidth }
    }
    const style = getComputedStyle(column)
    // The paper's *layout* width: a zoom paints it larger by transform, and the
    // A4 check is about the layout, not about the reader's scale.
    const layoutWidth = parseFloat(style.width) || 0
    pane.style.scrollBehavior = 'auto'
    const keep = pane.scrollLeft
    pane.scrollLeft = 0
    const atStart = read()
    pane.scrollLeft = pane.scrollWidth
    const atEnd = read()
    const maxScroll = pane.scrollLeft
    pane.scrollLeft = keep
    // The sheet a reader sees as a page: the column is one continuous document
    // and holds every page, so A4's ratio is the page drawn in the layer behind.
    const paper = document.querySelector('[data-landmark="we-page"]')
    const sheetBox = paper.getBoundingClientRect()
    return {
      width: atStart.width,
      layoutWidth,
      sheetWidth: sheetBox.width,
      sheetHeight: sheetBox.height,
      margin: parseFloat(style.paddingLeft) || 0,
      marginTop: parseFloat(style.paddingTop) || 0,
      panePadding: parseFloat(getComputedStyle(pane).paddingLeft) || 0,
      panePaddingRight: parseFloat(getComputedStyle(pane).paddingRight) || 0,
      // The sheet's own side padding: the pane keeps a strip, the sheet keeps the
      // page's pad, and the paper starts after both.
      sheetPadding: parseFloat(getComputedStyle(document.querySelector('.we-sheet')).paddingLeft) || 0,
      pane: { clientWidth: pane.clientWidth, scrollWidth: pane.scrollWidth, maxScroll: Math.round(maxScroll) },
      overflowX: getComputedStyle(pane).overflowX,
      atStart,
      atEnd,
      // How much of the paper no scroll position shows. Both zero, always.
      leftCut: Math.max(0, Math.round(atStart.paneLeft - atStart.left)),
      rightCut: Math.max(0, Math.round(atEnd.right - atEnd.paneRight)),
      zoom: document.querySelector('[data-zoom]')?.dataset.zoom ?? null
    }
  })
}

/** The paper is A4, and neither of its edges is ever out of reach. */
function assertPaper(where, item, reference) {
  const A4 = 297 / 210
  assert.ok(Math.abs(item.layoutWidth - 793.7) <= 1.5, `${where}：纸宽 ${item.layoutWidth.toFixed(1)}，A4 应是 793.7`)
  // The sheet layer draws the paper the reader sees; a zoom paints both, and the
  // ratio is what has to hold.
  const zoom = Number(item.zoom ?? 1) || 1
  assert.ok(
    Math.abs(item.sheetWidth - item.layoutWidth * zoom) <= 0.5 * zoom,
    `${where}：纸壳宽 ${item.sheetWidth.toFixed(1)} 与文字栏 ${(item.layoutWidth * zoom).toFixed(1)} 不一致`
  )
  assert.ok(
    Math.abs(item.sheetHeight / item.sheetWidth - A4) <= A4 * 0.01,
    `${where}：纸的宽高比是 ${(item.sheetHeight / item.sheetWidth).toFixed(4)}，A4 是 ${A4.toFixed(4)}`
  )
  assert.ok(Math.abs(item.margin - 94.5) <= 1, `${where}：纸的印刷边距是 ${item.margin.toFixed(1)}px，应是 2.5cm`)
  // Nothing of the paper is clipped: a pane narrower than A4 scrolls, and the
  // reader can reach both of its edges.
  assert.equal(item.leftCut, 0, `${where}：纸的左沿在窗格左边之外 ${item.leftCut}px，滚不过去`)
  assert.equal(item.rightCut, 0, `${where}：纸的右沿超出窗格的滚动范围 ${item.rightCut}px，滚不过去`)
  if (item.pane.scrollWidth > item.pane.clientWidth + 1) {
    assert.equal(item.overflowX, 'auto', `${where}：窗格宽 ${item.pane.clientWidth} 装不下纸，overflow-x 却是 ${item.overflowX}`)
  }
  if (reference) {
    assert.equal(item.pages, reference.pages, `${where}：页数 ${item.pages}，宽窗下是 ${reference.pages}`)
    assert.deepEqual(item.breaks, reference.breaks, `${where}：断点的文档位置与宽窗下不同`)
  }
}

test('纸永远是 A4：窄窗、宽窗、有右栏与无右栏，纸的比例与断点都不变', { timeout: 150_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-paper', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  try {
    await openManuscript(page, '长文')
    const base = await stablePages(page, { pages: 10 })
    const readings = []
    const measure = async (label, width) => {
      await setWindowSize(page, width, 1000)
      const state = await stablePages(page, { pages: 10, timeout: 60000 })
      await quietPages(page)
      readings.push({ label, width, pages: state.pages, breaks: state.breaks, ...(await paperFacts(page)) })
    }

    await measure('宽窗', WIDE[0])
    await measure('1280', 1280)
    await measure('900', 900)
    // The conversation column folded away: the pane's width is not the paper's.
    await setWindowSize(page, 1280, 1000)
    await stablePages(page, { pages: 10, timeout: 60000 })
    await act(page, 'click:right-pane control=关闭对话')
    await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 10000 })
    await measure('1280 无右栏', 1280)

    const first = readings[0]
    for (const item of readings) assertPaper(`${item.label} @${item.width}`, item, first)
    // A pane that can hold the paper centres it on its own column; one that
    // cannot shows it from the content's own start (the left edge is where a
    // page begins, and the rest is a scroll to the right until the fit-to-width
    // zoom lands).
    for (const item of readings) {
      const where = `${item.label} @${item.width}`
      if (item.pane.clientWidth < item.width + item.panePadding + item.panePaddingRight) {
        const start = item.atStart.paneLeft + item.panePadding + item.sheetPadding
        assert.ok(
          Math.abs(item.atStart.left - start) <= 1.5,
          `${where}：窄窗下纸的左沿在 ${item.atStart.left}，内容起点是 ${start}`
        )
      } else {
        const middle = item.atStart.paneLeft + item.pane.clientWidth / 2
        assert.ok(
          Math.abs(item.atStart.left + item.width / 2 - middle) <= 1,
          `${where}：纸没有在窗格里居中（差 ${(item.atStart.left + item.width / 2 - middle).toFixed(1)}px）`
        )
      }
    }
    // The reader's own zoom: the page is painted smaller or larger by a
    // transform, and where its lines fall is a layout fact, so the breaks must
    // not move. They did once — the measurement read painted pixels, and the
    // transform's rounding pushed the line at a page's foot onto the next one.
    await setWindowSize(page, 1280, 1000)
    await page.locator('.we-prose').click()
    await page.keyboard.press('Meta+0')
    await stablePages(page, { pages: 10, timeout: 60000 })
    await quietPages(page)
    const zoomed = []
    const atZoom = async (label, presses) => {
      for (const key of presses) await page.keyboard.press(key)
      await stablePages(page, { pages: 10, timeout: 60000 })
      await quietPages(page)
      const state = await paginated(page)
      zoomed.push({ label, zoom: (await paperFacts(page)).zoom, breaks: state.breaks, pages: state.pages })
    }
    await atZoom('67%', ['Meta+0', 'Meta+-', 'Meta+-'])
    await atZoom('150%', ['Meta+0', 'Meta+=', 'Meta+='])
    await atZoom('100%', ['Meta+0'])
    for (const item of zoomed) {
      assert.deepEqual(item.breaks, first.breaks, `${item.label}：断点随缩放变了（${item.breaks.join(',')}）`)
      assert.equal(item.pages, first.pages, `${item.label}：页数 ${item.pages}，宽窗下是 ${first.pages}`)
    }
    assert.deepEqual(zoomed.map((item) => item.zoom), ['0.67', '1.5', '1'], '缩放的档位不是 67%、150%、100%')

    console.log(
      JSON.stringify({
        pages: base.pages,
        readings: readings.map((item) => ({
          label: item.label,
          width: Math.round(item.sheetWidth),
          height: Math.round(item.sheetHeight),
          pane: item.pane.clientWidth,
          scroll: item.pane.scrollWidth,
          maxScroll: item.pane.maxScroll,
          zoom: item.zoom,
          breaks: item.breaks
        })),
        zoomed: zoomed.map((item) => ({ label: item.label, zoom: item.zoom, breaks: item.breaks, pages: item.pages }))
      })
    )
  } catch (error) {
    console.log(await app.screenshot('pagination-paper-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})

/**
 * The paper is never cut off, in any state the reader can put the pane in.
 *
 * A page wider than its pane is a scroll, not a crop: the scroll box has to have
 * a sideways range, and the whole paper has to sit inside it — from its left edge
 * at the start of the range to its right edge at the end. Every one of these
 * states was reachable before this rule (a rail unfolded by hand, the right
 * column dragged wide, the page zoomed in), and every one of them is a way to
 * lose the right-hand half of a page with nothing the reader can do about it.
 */
test('纸不被裁：左栏展开、右栏拉宽、放大之后，纸的两沿都滚得到', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, 'pagination-unclipped', {
    seed: async ({ root }) => {
      await writeManuscript(root, '长文', LONG, REFERENCES)
      return {}
    }
  })
  try {
    // The rail unfolded by the reader at a window too narrow for it (900px): the
    // columns are squeezed and the paper keeps its width.
    await setWindowSize(page, 900, 900)
    await openManuscript(page, '长文')
    await stablePages(page, { pages: 10, timeout: 60000 })
    await quietPages(page)
    await page.locator('.page-head .rail-unfold').click()
    await stablePages(page, { pages: 10, timeout: 60000 })
    await quietPages(page)
    const narrow = []
    for (const width of [900, 840, 780, 720]) {
      await setWindowSize(page, width, 900)
      await stablePages(page, { pages: 10, timeout: 60000 })
      await quietPages(page)
      narrow.push({ width, ...(await paperFacts(page)) })
    }
    for (const item of narrow) {
      assertPaper(`左栏展开 @${item.width}`, item)
      // Nothing of the paper is off the pane: either the fit-to-width zoom has
      // painted it small enough to fit, or the pane scrolls to it — never a crop.
      const fits = Number(item.zoom) < 1 || item.pane.scrollWidth <= item.pane.clientWidth + 1
      assert.ok(
        fits,
        `${item.width} 宽、左栏展开：纸比窗格宽（zoom ${item.zoom}，${JSON.stringify(item.pane)}），装不下又没有滚动`
      )
    }

    // The right column dragged as wide as it goes, and the page zoomed in: the
    // paper is painted larger than its layout box, and the scroll box follows.
    await setWindowSize(page, 1280, 900)
    await stablePages(page, { pages: 10, timeout: 60000 })
    // The rail comes back on its own at 1280 (it is the 900px window that has to
    // fold it), so there is no unfold button left to press here.
    assert.equal(await page.locator('.page-head .rail-unfold').count(), 0, '1280 宽时还有展开左栏的按钮')
    // The conversation column is opened the way the reader opens it: it is the
    // column whose width is dragged below.
    if (!(await page.locator('.margin').count())) {
      await page.locator('.manuscript-head .file-act', { hasText: '对话' }).click({ timeout: 10000 })
      await page.waitForSelector('.margin', { timeout: 10000 })
    }
    await quietPages(page)
    const grip = await page.locator('.margin-grip').boundingBox()
    assert.ok(grip, '右栏的分隔条不在')
    const y = Math.round(grip.y + Math.min(300, grip.height - 10))
    await page.mouse.move(grip.x + grip.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2 + 260, y, { steps: 12 })
    await page.mouse.up()
    await quietPages(page)
    const dragged = await paperFacts(page)
    assertPaper('右栏拉宽 @1280', dragged)

    await page.locator('.we-prose').click()
    await page.keyboard.press('Meta+0')
    // The stop list is the reader's (100 → 125 → 150), and a keypress that lands
    // while the page is still re-anchoring is dropped: step until the head says
    // 150% rather than assuming how many presses reach it.
    for (let press = 0; press < 4 && (await page.evaluate(() => document.querySelector('[data-zoom]')?.dataset.zoom)) !== '1.5'; press += 1) {
      await page.keyboard.press('Meta+=')
      await quietPages(page)
    }
    const zoomed = await paperFacts(page)
    assert.equal(zoomed.zoom, '1.5', `放大到不了 150%（${zoomed.zoom}）`)
    assertPaper('150% @1280', zoomed)
    assert.ok(
      zoomed.pane.scrollWidth > zoomed.pane.clientWidth,
      `150% 时窗格没有横向滚动：${JSON.stringify(zoomed.pane)}`
    )
    // And the proxy for what the reader actually does: the scroll wheel over the
    // page moves it sideways to its end.
    await page.evaluate(() => {
      const pane = document.querySelector('.we-scroll')
      pane.scrollLeft = 0
    })
    await page.mouse.move(zoomed.atStart.paneLeft + 200, zoomed.atStart.paneLeft + 200)
    await page.mouse.wheel(600, 0)
    await page.waitForFunction(
      () => document.querySelector('.we-scroll').scrollLeft > 0,
      undefined,
      { timeout: 10000 }
    )
    const wheeled = await page.evaluate(() => {
      const pane = document.querySelector('.we-scroll')
      const paper = document.querySelector('.we-page').getBoundingClientRect()
      const box = pane.getBoundingClientRect()
      return {
        scrollLeft: Math.round(pane.scrollLeft),
        rightGap: Math.round(box.left + pane.clientWidth - paper.right)
      }
    })
    assert.ok(wheeled.scrollLeft > 0, '滚轮没有把纸横向滚动')
    console.log(JSON.stringify({ narrow: narrow.map((item) => item.pane), dragged: dragged.pane, zoomed: zoomed.pane, wheeled }))
    await page.keyboard.press('Meta+0')
    await quietPages(page)
  } catch (error) {
    console.log(await app.screenshot('pagination-unclipped-fail'))
    console.log(app.consoleLines.slice(-20).join('\n'))
    throw error
  }
})
