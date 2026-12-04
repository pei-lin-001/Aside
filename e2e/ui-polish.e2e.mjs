/**
 * The writing surfaces' geometry and states, end to end — the things a spec
 * argues about in pixels, asserted on the real window.
 *
 * Every case here was chosen because a unit test cannot see it: whether the
 * toolbar, the head and the paper share one left edge; whether the rewrite band
 * covers a line of the passage it is about; whether the selected passage moves
 * when that band opens; whether the comparison page is the same paper as the
 * editor. The clicks are real (`click()`, real drags for selections), and the
 * numbers come from `getBoundingClientRect` and `getComputedStyle`.
 */
import assert from 'node:assert/strict'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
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
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, launchApp, settle } from './harness.mjs'

const ROOT = join(import.meta.dirname, '..')
const SPIKE = join(ROOT, 'experiments', 'docx-spike', 'fixtures')
const SHOTS = '/tmp/aside-e2e/shots/ui-polish'

/** Title, contents, two numbered headings, an unnumbered one, three paragraphs. */
const PROPOSAL = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '增量排版方法研究' }] },
      { type: 'toc' },
      {
        type: 'heading',
        attrs: { level: 1, id: 'h0', numbered: false },
        content: [{ type: 'text', text: '摘要' }]
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '本文研究面向长文档的增量排版方法，把一次改动的重新排版开销限制在它影响的范围内。'
          }
        ]
      },
      { type: 'heading', attrs: { level: 1, id: 'h1' }, content: [{ type: 'text', text: '研究背景与意义' }] },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '长文档的排版长期依赖人工逐段调整，费时且容易前后不一致。增量排版把一次改动限制在它影响到的范围内，使重新排版的开销与改动的规模相关，而不是与文档长度相关。'
          }
        ]
      },
      { type: 'heading', attrs: { level: 2, id: 'h2' }, content: [{ type: 'text', text: '国内外研究现状' }] },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '批处理排版每次重新生成整份文档，增量排版只重排受影响的块。' }]
      },
      {
        type: 'bullet_list',
        content: [
          {
            type: 'list_item',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: '批处理：每次重新生成整份文档。' }]
              }
            ]
          },
          {
            type: 'list_item',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: '增量：只重排受影响的块。' }] }
            ]
          }
        ]
      }
    ]
  }
}

async function boot(t, label, { unready = false, seed } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme: 'light' }
      if (unready) {
        // A preset naming a provider the file no longer has: the composer's
        // 未配置模型, its disabled disc and its one door.
        settings.presets = [
          {
            id: 'main',
            name: '主思考',
            providerId: 'gone',
            model: 'e2e-model',
            temperature: 0,
            contextLimit: 0,
            thinking: ''
          }
        ]
        settings.mainPresetId = 'main'
        settings.branchPresetId = 'main'
      }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, '开题报告', PROPOSAL)
      if (seed) await seed({ userData, project, folder, fake })
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function shot(app, name) {
  await mkdir(SHOTS, { recursive: true })
  await app.page.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(() => undefined)
}

/** The window at one width, quiet: `settle` waits for the layout a resize starts. */
async function atWidth(app, width) {
  await app.page.setViewportSize({ width, height: 900 })
  await app.page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 10000 })
  await settle(app.page)
}

/** 文稿 → the manuscript → its sheet is drawn. */
async function openManuscript(page, folder = '开题报告') {
  await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  await page
    .locator(`.manuscript-row[data-manuscript-folder="${folder}"] .library-main`)
    .click({ timeout: 10000 })
  await page.waitForSelector('.we-page', { timeout: 20000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.we-page p')), undefined, {
    timeout: 10000
  })
}

/** A real drag over one paragraph; `mouseup` is what asks for the chips. */
async function selectParagraph(page, index) {
  const paragraph = page.locator('.we-page p').nth(index)
  await paragraph.scrollIntoViewIfNeeded()
  const box = await paragraph.boundingBox()
  assert.ok(box, '段落没有盒子')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.05, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.9, y, { steps: 12 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
}

/** The paragraph's top on screen, for "it did not move". */
function paragraphTop(page, index) {
  return page.evaluate((i) => {
    const el = document.querySelectorAll('.we-page p')[i]
    return el ? el.getBoundingClientRect().top : null
  }, index)
}

test('几何：工具条、页眉、纸面同一条左沿；900 宽页眉收成图标、纸面不被裁', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-geometry')
  try {
    await atWidth(app, 1280)
    await openManuscript(page)

    const edges = await page.evaluate(() => {
      const box = (selector) => {
        const el = document.querySelector(selector)
        return el ? el.getBoundingClientRect() : null
      }
      const bar = box('.we-bar')
      const firstGroup = box('.we-bar-left > .we-bar-group')
      const paper = box('.we-page')
      return {
        bar: bar?.left ?? null,
        first: firstGroup?.left ?? null,
        head: box('.manuscript-back')?.left ?? null,
        paper: paper?.left ?? null,
        column: box('.manuscript-body')?.right ?? null
      }
    })
    // One inset on both bands: the head's back chevron and the toolbar's first
    // control start on the same column, and both sit inside the paper's left
    // edge — the bands are the paper's width, inset by the interface's own 12px,
    // not by the printed margin (`--we-band-pad`, docs/ui-assets.md 七之十四).
    assert.ok(
      Math.abs(edges.bar - edges.paper) <= 1,
      `工具条外沿与纸面左沿差 ${(edges.bar - edges.paper).toFixed(1)}px`
    )
    assert.ok(
      Math.abs(edges.head - edges.first) <= 1,
      `页眉与工具条的第一个控件左沿差 ${(edges.head - edges.first).toFixed(1)}px`
    )
    assert.ok(
      edges.first - edges.paper >= 8,
      `工具条的第一个控件没有内缩，离纸沿只有 ${(edges.first - edges.paper).toFixed(1)}px`
    )

    await atWidth(app, 900)
    const narrow = await page.evaluate(() => {
      const title = document.querySelector('.manuscript-head-title').getBoundingClientRect()
      const labels = [...document.querySelectorAll('.manuscript-head-row .manuscript-act-label')]
      const paper = document.querySelector('.we-page').getBoundingClientRect()
      const column = document.querySelector('.manuscript-body').getBoundingClientRect()
      return {
        titleWidth: title.width,
        labelsHidden: labels.length > 0 && labels.every((el) => getComputedStyle(el).display === 'none'),
        paperOverflow: paper.right - column.right
      }
    })
    assert.ok(narrow.titleWidth >= 56, `页眉标题只有 ${narrow.titleWidth}px`)
    assert.ok(narrow.labelsHidden, '900 宽时 历史/导出 应该只剩图标')
    // The sheet narrows with the column instead of being clipped by it.
    assert.ok(narrow.paperOverflow <= 1, `纸面右沿超出列 ${narrow.paperOverflow}px`)
  } catch (error) {
    await shot(app, 'geometry-fail')
    throw error
  }
})

test('文稿列表：页眉标题、筛选词、行内标题同一条左沿', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-list-edge')
  try {
    await atWidth(app, 1280)
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })

    // Every width the shots use: a narrow pane, the design width, and a wide
    // window where the sheet's own centring is the only thing placing it.
    for (const width of [900, 1280, 1728]) {
      await atWidth(app, width)
      const edges = await page.evaluate(() => {
        const left = (selector) => {
          const el = document.querySelector(selector)
          return el ? el.getBoundingClientRect().left : null
        }
        // The first glyph of a word, not its button's box: the filter's fill
        // bleeds 8px into the page's margin so the *word* lines up with the
        // title, which is what the eye reads down the page.
        const ink = (selector) => {
          const el = document.querySelector(selector)
          if (!el) return null
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          let node = walker.nextNode()
          while (node && !node.textContent.trim()) node = walker.nextNode()
          if (!node) return null
          const range = document.createRange()
          range.selectNodeContents(node)
          return range.getBoundingClientRect().left
        }
        return {
          sheet: left('.library-sheet'),
          title: left('.library-title'),
          filter: ink('.library-filter button'),
          filterBox: left('.library-filter button'),
          row: left('.manuscript-row .library-paper-title')
        }
      })
      for (const [name, value] of Object.entries(edges)) {
        assert.ok(value !== null, `${width} 宽时${name}没有盒子`)
      }
      // The head, the filter row and the sheet share one column and one step, so
      // the title, the first filter word and the first row's title stand on one
      // line — the page reads as one column, not three.
      for (const [name, value] of [
        ['页眉标题', edges.title],
        ['筛选词', edges.filter],
        ['行标题', edges.row]
      ]) {
        assert.ok(
          Math.abs(value - edges.row) <= 1,
          `${width} 宽时${name}与行标题左沿差 ${(value - edges.row).toFixed(1)}px`
        )
      }
      // ...and the fill bleeds out of the column by exactly its own padding, so
      // the word can line up without the chip looking indented.
      assert.ok(
        Math.abs(edges.row - edges.filterBox - 8) <= 1,
        `${width} 宽时筛选词的底色比字左出 ${(edges.row - edges.filterBox).toFixed(1)}px，应为 8`
      )
      assert.ok(
        Math.abs(edges.row - (edges.sheet + 16)) <= 1,
        `${width} 宽时行标题距纸面 ${(edges.row - edges.sheet).toFixed(1)}px，应为 16`
      )
    }
    await atWidth(app, 1280)
  } catch (error) {
    await shot(app, 'list-edge-fail')
    throw error
  }
})

test('改写操作带：不盖住选段的行，选段不移位，Esc 之后也不动', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-band')
  try {
    await atWidth(app, 1280)
    await openManuscript(page)
    await selectParagraph(page, 1)
    const before = await paragraphTop(page, 1)

    // The chip's 改写 is the `quote-pick` landmark: `act` presses its centre once
    // nothing covers it, then waits for the band to stop moving.
    await act(page, 'click:quote-pick')
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    const after = await paragraphTop(page, 1)
    assert.ok(
      before !== null && after !== null && Math.abs(after - before) <= 2,
      `选段下移了 ${(after - before).toFixed(1)}px`
    )

    const covered = await page.evaluate(() => {
      const paragraph = document.querySelectorAll('.we-page p')[1]
      const band = document.querySelector('.rewrite-bar').getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(paragraph)
      let area = 0
      for (const line of range.getClientRects()) {
        const width = Math.min(line.right, band.right) - Math.max(line.left, band.left)
        const height = Math.min(line.bottom, band.bottom) - Math.max(line.top, band.top)
        if (width > 0 && height > 0) area += width * height
      }
      return area
    })
    assert.equal(covered, 0, `操作带盖住了选段的字：${covered}px²`)

    // The band is a row of the page, above the toolbar, not a card over the paper.
    const order = await page.evaluate(() => ({
      band: document.querySelector('.rewrite-bar').getBoundingClientRect().bottom,
      bar: document.querySelector('.we-bar').getBoundingClientRect().top
    }))
    assert.ok(order.band <= order.bar + 1, `操作带在工具条之下（${order.band} > ${order.bar}）`)

    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.rewrite-bar'), undefined, {
      timeout: 5000
    })
    // The band leaves through the page's own layout; Esc is a key, not a press
    // on a landmark, so the wait is `settle` rather than `act`.
    await settle(page)
    const closed = await paragraphTop(page, 1)
    assert.ok(
      Math.abs(closed - before) <= 2,
      `关闭后选段位移 ${(closed - before).toFixed(1)}px`
    )
  } catch (error) {
    await shot(app, 'band-fail')
    throw error
  }
})

/**
 * The comparison view's head, as a row.
 *
 * With the editor's sheet hidden the page head is the only band the page draws
 * (`nav/zoom.ts`: a hidden sheet clears the cut, and the head row goes back to
 * what its own stylesheet says). Its controls are then a row of their own inside
 * the middle column: side by side, and clear of the columns beside it.
 *
 * Where the row ends — the paper's own edges, inset 12 — is the next test's
 * subject, because that is where the comparison page is not yet the page it will
 * be (`docs/design.md`「历史比较」).
 */
test(
  '比较页：页眉的一行控件不叠在一起，也不越出中栏',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'polish-compare-head')
    try {
      await atWidth(app, 1280)
      await openManuscript(page)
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

      const head = await page.evaluate(() => {
        const row = document.querySelector('.manuscript-head-row')
        const rowBox = row.getBoundingClientRect()
        const middle = document.querySelector('[data-landmark="middle"]').getBoundingClientRect()
        const rail = document.querySelector('[data-landmark="rail"]')?.getBoundingClientRect() ?? null
        const right = document.querySelector('[data-landmark="right-pane"]')?.getBoundingClientRect() ?? null
        const controls = [...row.children]
          .filter((node) => node.getClientRects().length)
          .map((node) => {
            const box = node.getBoundingClientRect()
            return {
              name: node.className.split(' ').pop() || node.tagName,
              left: box.left,
              right: box.right,
              top: box.top,
              bottom: box.bottom
            }
          })
        return {
          row: { left: rowBox.left, right: rowBox.right },
          middle: { left: middle.left, right: middle.right },
          railRight: rail ? rail.right : null,
          rightLeft: right ? right.left : null,
          controls
        }
      })

      assert.ok(head.controls.length >= 6, `页眉只画了 ${head.controls.length} 个控件`)
      for (let index = 1; index < head.controls.length; index += 1) {
        const previous = head.controls[index - 1]
        const control = head.controls[index]
        assert.ok(
          control.left >= previous.right - 0.5,
          `页眉的「${previous.name}」和「${control.name}」叠在一起（${Math.round(previous.right)} > ${Math.round(control.left)}）`
        )
      }
      for (const control of head.controls) {
        assert.ok(
          control.left >= head.middle.left - 1 && control.right <= head.middle.right + 1,
          `页眉的「${control.name}」${Math.round(control.left)}–${Math.round(control.right)} 越出中栏 ${Math.round(head.middle.left)}–${Math.round(head.middle.right)}`
        )
        if (head.railRight !== null) {
          assert.ok(control.left >= head.railRight - 1, `页眉的「${control.name}」压到了左栏`)
        }
        if (head.rightLeft !== null) {
          assert.ok(control.right <= head.rightLeft + 1, `页眉的「${control.name}」压到了右栏`)
        }
      }

    } catch (error) {
      await shot(app, 'compare-head-fail')
      throw error
    }
  }
)

/**
 * The comparison page as the page it is meant to be.
 *
 * `docs/design.md`「历史比较」: the comparison is the same sheet read another way —
 * the same A4 at the same scale, with the comparison bar standing in for the
 * toolbar and the head following the paper. So the comparison page fits its pane
 * with no sideways scroll, the bar's two buttons are the paper's edges inset 12,
 * and the head's first and last control are the same two lines.
 *
 * The scale compared against is the comparison page's own: it is the reader's
 * scale, the one the editor was at when the panel opened, but it lives on the
 * comparison's element, not on the editor the panel has hidden.
 */
test(
  '比较页：同一张 A4、同一个缩放，比较条与页眉都内缩在纸沿 12',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'polish-compare-sheet')
    try {
      await atWidth(app, 1280)
      await openManuscript(page)
      await page.locator('.we-page p').last().click({ timeout: 5000 })
      await page.keyboard.press('End')
      await page.keyboard.type('。')
      await page.waitForFunction(
        () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
        undefined,
        { timeout: 10000 }
      )
      const editorZoom = await page.evaluate(() => ({
        mode: document.querySelector('.we')?.dataset.zoomMode ?? null,
        zoom: Number(document.querySelector('.we')?.dataset.zoom ?? 0)
      }))
      await page.locator('.manuscript-history').click({ timeout: 5000 })
      await page.waitForSelector('.history-panel', { timeout: 5000 })
      await page.locator('.history-row').first().click({ timeout: 5000 })
      await page.waitForSelector('.history-compare', { timeout: 10000 })
      await settle(page)

      const seen = await page.evaluate(() => {
        const box = (node) => {
          if (!node) return null
          const rect = node.getBoundingClientRect()
          return { left: rect.left, right: rect.right, width: rect.width }
        }
        const scroller = document.querySelector('.history-compare .we-scroll')
        const paper = document.querySelector('.history-compare .we-page')
        const bar = document.querySelector('.history-compare-bar')
        const barStyle = getComputedStyle(bar)
        const inset = parseFloat(barStyle.paddingLeft)
        const barInsetRight = parseFloat(barStyle.paddingRight)
        return {
          mode: document.querySelector('.history-compare')?.dataset.zoomMode ?? null,
          scroll: { clientWidth: scroller.clientWidth, scrollWidth: scroller.scrollWidth },
          paper: box(paper),
          // `offsetWidth` is the layout width the sheet was built at; the rect is
          // what the scale painted it to (design.md, 「坐标」).
          paperLayout: paper.offsetWidth,
          paperScale: paper.getBoundingClientRect().width / paper.offsetWidth,
          bar: box(bar),
          barInset: inset,
          barInsetRight,
          back: box(document.querySelector('.history-back')),
          restore: box(document.querySelector('.history-restore')),
          headFirst: box(document.querySelector('.manuscript-back')),
          headLast: box(document.querySelector('.manuscript-export'))
        }
      })

      // Same sheet, same scale: the comparison's paper is the A4 the page was
      // reading, painted at the scale the page was at — read off the comparison's
      // own sheet, and then held against the editor's scale.
      assert.ok(
        Math.abs(seen.paper.width - seen.paperLayout * (editorZoom.zoom || 1)) <= 1,
        `比较页的纸 ${seen.paper.width} 不是版式 ${seen.paperLayout} 乘上页面的缩放 ${editorZoom.zoom}（比较页自己的缩放 ${seen.paperScale}）`
      )
      assert.ok(
        seen.scroll.scrollWidth <= seen.scroll.clientWidth + 1,
        `比较页还能横向滚 ${seen.scroll.scrollWidth - seen.scroll.clientWidth}px`
      )
      // The comparison bar takes the toolbar's place and holds to the same rule.
      assert.ok(
        Math.abs(seen.back.left - (seen.paper.left + 12)) <= 1,
        `返回 左沿 ${seen.back.left} 不是纸沿 + 12（${seen.paper.left + 12}）`
      )
      assert.ok(
        Math.abs(seen.restore.right - (seen.paper.right - 12)) <= 1,
        `恢复此版本 右沿 ${seen.restore.right} 不是纸沿 − 12（${seen.paper.right - 12}）`
      )
      assert.ok(
        Math.abs(seen.headFirst.left - (seen.paper.left + 12)) <= 1,
        `页眉第一个控件左 ${seen.headFirst.left} 不是纸沿 + 12（${seen.paper.left + 12}）`
      )
      assert.ok(
        Math.abs(seen.headLast.right - (seen.paper.right - 12)) <= 1,
        `页眉最后一个控件右 ${seen.headLast.right} 不是纸沿 − 12（${seen.paper.right - 12}）`
      )

      // 返回 hands the editor back and the bands are placed again on the paper
      // that had been hidden — the reader never scrolled to make it happen.
      await page.locator('.history-back').click({ timeout: 5000 })
      await page.waitForSelector('.manuscript-mount:not([hidden])', { timeout: 10000 })
      await settle(page)
      const back = await page.evaluate(() => {
        const box = (selector) => {
          const rect = document.querySelector(selector).getBoundingClientRect()
          return { left: rect.left, right: rect.right }
        }
        const scroller = document.querySelector('.we-scroll')
        return {
          scrollTop: scroller.scrollTop,
          scrollLeft: scroller.scrollLeft,
          paper: box('.we-page'),
          headFirst: box('.manuscript-back'),
          headLast: box('.manuscript-export'),
          barFirst: box('.we-bar-left > .we-bar-group'),
          barRight: box('.we-bar-right')
        }
      })
      assert.ok(back.scrollTop <= 1 && back.scrollLeft <= 1, `返回之后页面滚到了 ${back.scrollTop} / ${back.scrollLeft}`)
      assert.ok(
        Math.abs(back.headFirst.left - (back.paper.left + 12)) <= 1,
        `返回后页眉第一个控件左 ${back.headFirst.left} 不是纸沿 + 12（${back.paper.left + 12}）`
      )
      assert.ok(
        Math.abs(back.headLast.right - (back.paper.right - 12)) <= 1,
        `返回后页眉最后一个控件右 ${back.headLast.right} 不是纸沿 − 12（${back.paper.right - 12}）`
      )
      assert.ok(
        Math.abs(back.headFirst.left - back.barFirst.left) <= 1,
        `返回后页眉与工具条的第一个控件没有对齐（${back.headFirst.left} / ${back.barFirst.left}）`
      )
      assert.ok(
        Math.abs(back.headLast.right - back.barRight.right) <= 1,
        `返回后页眉与工具条的右端没有对齐（${back.headLast.right} / ${back.barRight.right}）`
      )
    } catch (error) {
      await shot(app, 'compare-sheet-fail')
      throw error
    }
  }
)

test('比较页：标题是标题块，编号与目录来自文档，两条按钮落在比较条的两端', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-compare')
  try {
    await atWidth(app, 1280)
    await openManuscript(page)
    // One save first, so the panel has a version to compare against.
    await page.locator('.we-page p').last().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.type('。')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 10000 }
    )
    // The comparison reader is the editor's paper: its block rhythm must come
    // from the same `.we-prose` rules, so the same paragraph, heading and list
    // step is measured on both.
    const editorSpacing = await page.evaluate(() => {
      const find = (tag) => [...document.querySelectorAll(`.we-prose:not(.history-prose) > ${tag}`)][0] ?? null
      const margin = (el) => (el ? parseFloat(getComputedStyle(el).marginTop) : null)
      const li = document.querySelector('.we-prose:not(.history-prose) li')
      return {
        p: margin(find('p')),
        h2: margin(find('h2')),
        ul: margin(find('ul')),
        li: li ? parseFloat(getComputedStyle(li).marginTop) : null
      }
    })

    await page.locator('.manuscript-history').click({ timeout: 5000 })
    await page.waitForSelector('.history-panel', { timeout: 5000 })
    assert.ok((await page.locator('.history-row').count()) > 0, '历史面板里应该有版本')
    // A history row carries no aria-label, so this stays a locator press; what
    // the 400 ms stood for is the panel's exit and the comparison page's own
    // layout, which is the page being quiet.
    await page.locator('.history-row').first().click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { timeout: 10000 })
    await settle(page)

    const page1 = await page.evaluate(() => {
      const first = document.querySelector('.history-prose > *')
      const numbered = [...document.querySelectorAll('.history-prose h2')]
      const toc = document.querySelector('.history-prose .toc-atom')
      const bar = document.querySelector('.history-compare-bar')
      const barBox = bar.getBoundingClientRect()
      const barStyle = getComputedStyle(bar)
      const back = document.querySelector('.history-back').getBoundingClientRect()
      const restore = document.querySelector('.history-restore').getBoundingClientRect()
      return {
        firstTag: first?.tagName,
        firstClass: first?.className ?? '',
        numbers: numbered.map((el) => el.getAttribute('data-number')),
        headings: numbered.map((el) => el.textContent),
        tocEntries: toc ? toc.querySelectorAll('.toc-entry').length : 0,
        backLeft: back.left,
        restoreRight: restore.right,
        // The comparison's own band, inset by its padding: the two ends the
        // viewer's buttons line up with (docs/design.md「文稿页」— a band's
        // content starts 12px inside the paper, and here the paper's own
        // printed margin is what the bar keeps).
        barLeft: barBox.left + parseFloat(barStyle.paddingLeft),
        barRight: barBox.right - parseFloat(barStyle.paddingRight)
      }
    })
    assert.equal(page1.firstTag, 'H1', '比较页的第一块应该是标题')
    assert.match(page1.firstClass, /manuscript-title/)
    // 摘要 is a section without a number; the numbered heading carries its own.
    const summary = page1.headings.indexOf('摘要')
    assert.ok(summary >= 0, `没有找到摘要：${page1.headings.join(' / ')}`)
    assert.equal(page1.numbers[summary], null, '摘要 不应该有编号')
    assert.ok(page1.numbers.includes('1'), `编号 1 没有写进比较页：${page1.numbers}`)
    assert.ok(page1.tocEntries >= 3, `目录条目只有 ${page1.tocEntries} 条`)
    // The comparison's two ends are its own band's, not the prose's column: the
    // page's rule is that a band's controls start and end on the band, inset by
    // its padding (`docs/design.md`「文稿页：一张 A4 与三条带」).
    assert.ok(
      Math.abs(page1.backLeft - page1.barLeft) <= 1,
      `返回 左沿 ${page1.backLeft} 与比较条内缩左沿 ${page1.barLeft} 差 ${(page1.backLeft - page1.barLeft).toFixed(1)}px`
    )
    assert.ok(
      Math.abs(page1.restoreRight - page1.barRight) <= 1,
      `恢复此版本 右沿 ${page1.restoreRight} 与比较条内缩右沿 ${page1.barRight} 差 ${(page1.restoreRight - page1.barRight).toFixed(1)}px`
    )

    const compareSpacing = await page.evaluate(() => {
      const root = '.history-prose'
      const find = (tag) => [...document.querySelectorAll(`${root} > ${tag}`)][0] ?? null
      const margin = (el) => (el ? parseFloat(getComputedStyle(el).marginTop) : null)
      const li = document.querySelector(`${root} li`)
      return {
        p: margin(find('p')),
        h2: margin(find('h2')),
        ul: margin(find('ul')),
        li: li ? parseFloat(getComputedStyle(li).marginTop) : null
      }
    })
    for (const key of ['p', 'h2', 'ul', 'li']) {
      assert.ok(
        editorSpacing[key] !== null && compareSpacing[key] !== null,
        `${key} 没有量到：编辑器 ${JSON.stringify(editorSpacing)} 比较页 ${JSON.stringify(compareSpacing)}`
      )
      assert.ok(
        Math.abs(compareSpacing[key] - editorSpacing[key]) <= 0.5,
        `比较页的 ${key} 上间距 ${compareSpacing[key]}px，编辑器是 ${editorSpacing[key]}px`
      )
    }

    await page.locator('.history-back').click({ timeout: 5000 })
    await page.waitForSelector('.we-page', { timeout: 10000 })
  } catch (error) {
    await shot(app, 'compare-fail')
    throw error
  }
})

test('导入失败行有危险色的左沿，× 清掉它；拖放点亮纸的边缘', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-import')
  try {
    await atWidth(app, 1280)
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })

    const broken = join(app.folder, 'broken.docx')
    await writeFile(broken, Buffer.from('PK\u0003\u0004not really a zip'))
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), broken)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-importing[data-import-state="failed"]', {
      timeout: 20000
    })
    // The copy is the main process's (a shorter line is a change there); what
    // this file owns is the mark: a 2px danger edge on the row.
    const failed = await page.evaluate(() => {
      const row = document.querySelector('.manuscript-importing')
      const edge = getComputedStyle(row, '::before')
      return { width: edge.width, position: edge.position, background: edge.backgroundColor }
    })
    assert.equal(failed.position, 'absolute', '失败行没有左沿的记号')
    assert.equal(failed.width, '2px', `左沿宽 ${failed.width}`)
    assert.notEqual(failed.background, 'rgba(0, 0, 0, 0)', '失败行的左沿没有颜色')
    // The second line is the error itself: one short line, not a sentence.
    const reason = await page
      .locator('.manuscript-importing-reason')
      .innerText({ timeout: 5000 })
    assert.ok(reason.trim().length > 0 && reason.trim().length <= 20, `失败原因是 ${reason}`)
    assert.ok(!/[。（]/.test(reason), `失败原因写成了一句话：${reason}`)

    await page.locator('.manuscript-importing .library-act').click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.manuscript-importing'), undefined, {
      timeout: 5000
    })

    // A drag over the list lifts the sheet and lights its edge; leaving puts it
    // back. The same real `dragover` the import suite uses.
    const shadow = () =>
      page.evaluate(
        () => getComputedStyle(document.querySelector('.library-sheet')).boxShadow
      )
    const resting = await shadow()
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'e2e-drop-input'
      input.style.position = 'fixed'
      input.style.left = '-9999px'
      document.body.append(input)
    })
    await page.setInputFiles('#e2e-drop-input', join(SPIKE, 'tracked.docx'))
    await page.evaluate(() => {
      const input = document.querySelector('#e2e-drop-input')
      const transfer = new DataTransfer()
      transfer.items.add(input.files[0])
      document
        .querySelector('.library-scroll')
        .dispatchEvent(
          new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer })
        )
    })
    await page.waitForSelector('.library-scroll.is-dropping', { timeout: 5000 })
    await settle(page)
    const dragging = await shadow()
    assert.notEqual(dragging, resting, '拖放时纸的边缘没有变化')

    await page.evaluate(() => {
      document
        .querySelector('.library-scroll')
        ?.dispatchEvent(new DragEvent('dragleave', { bubbles: true }))
      document.querySelector('#e2e-drop-input')?.remove()
    })
    await page.waitForFunction(
      () => !document.querySelector('.library-scroll.is-dropping'),
      undefined,
      { timeout: 5000 }
    )
    await settle(page)
    assert.equal(await shadow(), resting, '离开后纸的边缘没有还原')
  } catch (error) {
    await shot(app, 'import-fail')
    throw error
  }
})

test('建议数同源：芯片、审阅徽标、导出菜单读的是同一个数', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-counts')
  try {
    await atWidth(app, 1280)
    await openManuscript(page)
    app.fake.plan({ text: '本文提出了一种改进的方法用于目标检测。', chunks: 2 })
    await selectParagraph(page, 1)
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await page.locator('.rewrite-preset', { hasText: '润色' }).click()

    await page.waitForSelector('.rewrite-state', { timeout: 20000 })
    await page.waitForFunction(
      () => /\d+ 处建议/.test(document.querySelector('.rewrite-state')?.textContent ?? ''),
      undefined,
      { timeout: 20000 }
    )
    const fromBand = await page.evaluate(() => {
      const text = document.querySelector('.rewrite-state').textContent
      return Number(/(\d+) 处建议/.exec(text)?.[1] ?? -1)
    })
    assert.ok(fromBand > 0, `改写没有落下建议：${fromBand}`)

    const fromBadge = await page.evaluate(
      () => document.querySelector('.we-bar-badge')?.textContent ?? ''
    )
    assert.equal(Number(fromBadge), fromBand, `审阅徽标是 ${fromBadge}，芯片是 ${fromBand}`)

    // The band's count leaves by itself after a few seconds; the badge does not.
    await page.keyboard.press('Escape')
    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    // The same wording as the band (处建议), so the same count reads as one
    // number wherever it is written.
    const fromMenu = await page.evaluate(() => {
      const text = document.querySelector('.manuscript-export-pending')?.textContent ?? ''
      return Number(/(\d+) 处建议/.exec(text)?.[1] ?? -1)
    })
    assert.equal(fromMenu, fromBand, `导出菜单是 ${fromMenu}，芯片是 ${fromBand}`)

    // The menu's own way into the same list: 先审阅 opens the 审阅 panel, which
    // is the toolbar's, so the two doors lead to one place.
    await page.locator('.manuscript-export-review').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-review:not([hidden])', { timeout: 5000 })
    await page.keyboard.press('Escape')
  } catch (error) {
    await shot(app, 'counts-fail')
    throw error
  }
})

test('未配置模型：没有可按的盘，状态和门在统计行', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-unready', { unready: true })
  try {
    await atWidth(app, 1280)
    await page.waitForSelector('.composer textarea.composer-input', { timeout: 15000 })
    const state = await page.evaluate(() => {
      const send = document.querySelector('.send')
      const line = document.querySelector('.stats-line.composer-unready')
      const foot = document.querySelector('.composer-foot')
      return {
        send: Boolean(send),
        inStatsLine: Boolean(line),
        belowFoot: line && foot
          ? line.getBoundingClientRect().top >= foot.getBoundingClientRect().bottom
          : null
      }
    })
    // No disc to press while there is nothing that could send: the state stands
    // in the stats row instead, and the foot does not change shape.
    assert.equal(state.send, false, '没有模型时不应该有发送盘')
    assert.ok(state.inStatsLine, '未配置模型 应该在统计行里')
    assert.equal(state.belowFoot, true, '状态行应该在输入框下方')

    await page.locator('.composer-unready .btn-quiet').click({ timeout: 5000 })
    await page.waitForSelector('.sheet', { timeout: 10000 })
    // The preset page is what this gap asks for: one door per kind of gap.
    await page.waitForSelector('.sheet-nav-item.is-current', { timeout: 5000 })
  } catch (error) {
    await shot(app, 'unready-fail')
    throw error
  }
})

test('同名两行：第二行末段是时刻，两行读得出不同', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-duplicates', {
    seed: async ({ project }) => {
      // The same document title in two folders — what importing one file twice
      // leaves behind. The word counts differ, so the rows are not twins even
      // before the clock is read.
      await writeManuscript(project, '开题报告-2', manuscript('开题报告', '多出来的这一句让字数不同。'))
      await writeManuscript(project, '开题报告-3', manuscript('开题报告', '短。'))
      // The default manuscript keeps a different title, so it stays untouched.
      await writeManuscript(project, '另一篇', manuscript('另一篇', '正文'))
    }
  })
  try {
    await atWidth(app, 1280)
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    const rows = await page.evaluate(() => {
      const wanted = [...document.querySelectorAll('.manuscript-row')]
        .filter((row) => row.querySelector('.library-paper-title')?.textContent === '开题报告')
        .map((row) => ({
          title: row.querySelector('.library-paper-title').textContent,
          meta: row.querySelector('.manuscript-meta')?.textContent ?? ''
        }))
      const other = [...document.querySelectorAll('.manuscript-row')]
        .filter((row) => row.querySelector('.library-paper-title')?.textContent === '另一篇')
        .map((row) => row.querySelector('.manuscript-meta')?.textContent ?? '')
      return { wanted, other }
    })
    assert.equal(rows.wanted.length, 2, `同名行应该有两条：${JSON.stringify(rows.wanted)}`)
    for (const row of rows.wanted) {
      assert.match(row.meta, /\d{2}:\d{2}$/, `同名行末段不是时刻：${row.meta}`)
    }
    assert.notEqual(rows.wanted[0].meta, rows.wanted[1].meta, '两行看起来一样')
    // A title that appears once keeps the relative stamp.
    assert.ok(rows.other.length === 1 && !/\d{2}:\d{2}$/.test(rows.other[0]), '唯一标题不需要时刻')
  } catch (error) {
    await shot(app, 'duplicates-fail')
    throw error
  }
})

test('文稿列表行与论文库行同一规则：四边等距内缩、同心圆角、右端一个槽位', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-row-fill')
  try {
    await atWidth(app, 1280)
    // 论文库 is rail-entry[0] and 文稿 is [1]; `act` presses the entry's own
    // centre and settles, so the sheet is drawn before anything on it is measured.
    await act(page, { kind: 'click', landmark: 'rail-entry', index: 1 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })

    const card = await page.evaluate(() => {
      const sheet = document.querySelector('.library-sheet').getBoundingClientRect()
      const rows = document.querySelectorAll('.manuscript-row')
      const first = rows[0].getBoundingClientRect()
      const last = rows[rows.length - 1].getBoundingClientRect()
      const row = rows[0].getBoundingClientRect()
      return {
        inset: {
          top: Math.round(first.top - sheet.top),
          bottom: Math.round(sheet.bottom - last.bottom),
          left: Math.round(row.left - sheet.left),
          right: Math.round(sheet.right - row.right)
        },
        radius: parseFloat(getComputedStyle(rows[0]).borderTopLeftRadius),
        sheetRadius: parseFloat(
          getComputedStyle(document.querySelector('.library-sheet')).borderTopLeftRadius
        )
      }
    })
    for (const [side, value] of Object.entries(card.inset)) {
      assert.ok(Math.abs(value - 4) <= 1, `文稿行离纸的${side}是 ${value}px，四边应同为 4`)
    }
    assert.ok(
      Math.abs(card.radius - (card.sheetRadius - 4)) <= 0.5,
      `文稿行圆角 ${card.radius}，纸圆角 ${card.sheetRadius}，应差 4（同心）`
    )

    // The row's own data and its 更多 share one slot, as a paper's status and
    // its actions do.
    const rest = await page.evaluate(() => {
      const row = document.querySelector('.manuscript-row')
      const slot = row.querySelector('.library-tail').getBoundingClientRect()
      const acts = row.querySelector('.library-row-acts').getBoundingClientRect()
      return {
        slotWidth: Math.round(slot.width),
        actsWidth: Math.round(acts.width),
        idle: getComputedStyle(row.querySelector('.library-tail-idle')).opacity,
        actsOpacity: getComputedStyle(row.querySelector('.library-row-acts')).opacity
      }
    })
    assert.ok(rest.slotWidth >= rest.actsWidth, `槽位 ${rest.slotWidth} 比操作 ${rest.actsWidth} 窄`)
    assert.equal(rest.idle, '1', '静止时行数据在')
    assert.equal(rest.actsOpacity, '0', '静止时 更多 不可见')
    // `:hover` on `.library-row` is what fades the tail, so the pointer goes on
    // the row itself; `act` hovers its centre and waits for the crossfade.
    await act(page, { kind: 'hover', landmark: 'manuscript-row', index: 0 })
    const hovered = await page.evaluate(() => {
      const row = document.querySelector('.manuscript-row')
      return {
        idle: getComputedStyle(row.querySelector('.library-tail-idle')).opacity,
        acts: getComputedStyle(row.querySelector('.library-row-acts')).opacity
      }
    })
    assert.equal(hovered.idle, '0', '悬停时行数据淡出')
    assert.equal(hovered.acts, '1', '悬停时 更多 淡入')

    // The head's pair: one box, one radius, one baseline, 8px apart, and the
    // filter's first word on the title's own line.
    const head = await page.evaluate(() => {
      const box = (selector) => {
        const el = document.querySelector(selector)
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        return {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          height: r.height,
          padding: s.padding,
          radius: s.borderTopLeftRadius
        }
      }
      const ink = (selector) => {
        const el = document.querySelector(selector)
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        let node = walker.nextNode()
        while (node && !node.textContent.trim()) node = walker.nextNode()
        const range = document.createRange()
        range.selectNodeContents(node)
        const r = range.getBoundingClientRect()
        return { left: r.left, top: r.top, bottom: r.bottom }
      }
      return {
        newBtn: box('.library-import'),
        importBtn: box('.manuscript-import-button'),
        newInk: ink('.library-import'),
        importInk: ink('.manuscript-import-button'),
        titleInk: ink('.library-title'),
        filterInk: ink('.library-filter button'),
        filterBox: box('.library-filter button'),
        rowInk: box('.manuscript-row .library-paper-title')
      }
    })
    const pairs = [
      ['高', head.newBtn.height, head.importBtn.height],
      ['内边距', head.newBtn.padding, head.importBtn.padding],
      ['圆角', head.newBtn.radius, head.importBtn.radius],
      ['顶', head.newBtn.top, head.importBtn.top],
      ['底', head.newBtn.bottom, head.importBtn.bottom],
      ['字顶', head.newInk.top, head.importInk.top]
    ]
    for (const [name, a, b] of pairs) assert.equal(a, b, `两个按钮的${name}不同：${a} vs ${b}`)
    assert.ok(
      Math.abs(head.importBtn.left - head.newBtn.right - 8) <= 0.5,
      `两个按钮相距 ${(head.importBtn.left - head.newBtn.right).toFixed(1)}px，应为 8`
    )
    // 全部's word stands where the title and the first row's title do; its fill
    // bleeds the 8px of its own padding into the page's margin.
    assert.ok(
      Math.abs(head.filterInk.left - head.titleInk.left) <= 1,
      `筛选词左沿 ${head.filterInk.left}，标题左沿 ${head.titleInk.left}`
    )
    assert.ok(
      Math.abs(head.rowInk.left - head.filterInk.left) <= 1,
      `筛选词 ${head.filterInk.left}，行标题 ${head.rowInk.left}`
    )
    assert.ok(
      Math.abs(head.filterBox.left - (head.filterInk.left - 8)) <= 1,
      `筛选词的底色比字左出 ${(head.filterInk.left - head.filterBox.left).toFixed(1)}px，应为 8`
    )
  } catch (error) {
    await shot(app, 'row-fill-fail')
    throw error
  }
})
