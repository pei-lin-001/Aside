import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { launchApp } from './harness.mjs'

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

    // 对话
    await page.waitForSelector('.composer-page textarea.composer-input', { timeout: 20000 })
    await page.waitForSelector('.attach-single', { timeout: 10000 })
    reports.push(await scan(page, '对话'))

    // 附件查看器
    await page.locator('.attach-single').click()
    await page.waitForSelector('.attach-viewer', { timeout: 5000 })
    reports.push(await scan(page, '附件查看器'))
    await page.locator('.attach-viewer-close').click()
    await page.waitForFunction(() => !document.querySelector('.attach-viewer'), undefined, {
      timeout: 5000
    })

    // 分支栏 (⌘⇧B)
    await page.keyboard.press('Meta+Shift+B')
    await page.waitForSelector('.branch-bar-title', { timeout: 5000 })
    await page.waitForTimeout(300)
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
    await page.waitForTimeout(300)
    reports.push(await scan(page, '文件'))

    // 论文库
    await page.locator('.rail-entry[aria-label="论文库"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    reports.push(await scan(page, '论文库'))

    // 笔记
    await page.locator('.rail-entry[aria-label="笔记"]').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    reports.push(await scan(page, '笔记'))
    await page.locator('.rail-entry[aria-label="笔记"]').click()
    await page.waitForFunction(() => !document.querySelector('.note-panel.is-open'), undefined, {
      timeout: 5000
    })

    // 文稿列表
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    reports.push(await scan(page, '文稿列表'))

    // 文稿编辑
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 10000 })
    await page.waitForTimeout(400)
    reports.push(await scan(page, '文稿编辑'))

    // 导出菜单
    await page.locator('.manuscript-export').click()
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    reports.push(await scan(page, '导出菜单'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.manuscript-export-menu'), undefined, {
      timeout: 5000
    })

    // 文献浮层, whose button folds into 更多 when the bar is narrow.
    const cite = page.locator('.we-bar-button[aria-label="引用文献"]')
    if (await cite.isVisible()) {
      await cite.click()
    } else {
      await page.locator('.we-bar-more button').click()
      await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
      await page.locator('.we-menu-more .we-menu-item', { hasText: '引用文献' }).click()
    }
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    reports.push(await scan(page, '文献浮层'))
    await page.locator('.reference-close').click()
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
      timeout: 5000
    })

    // 设置面板
    await page.locator('.rail-settings').click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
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
