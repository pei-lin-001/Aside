import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot } from './lib.mjs'

/** Story 5B: the 44k-character fixture, a rewrite, three widths and dark. */

const LONG = JSON.parse(
  readFileSync(new URL('../../../tests/fixtures/writing/long.json', import.meta.url).pathname, 'utf8')
)

async function settled(page) {
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 30000 }
  )
  await page.waitForTimeout(400)
}

async function openHistory(page) {
  await page.locator('.manuscript-history').click()
  await page.waitForSelector('.history-panel', { timeout: 5000 })
}

async function closeHistory(page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

async function openExport(page) {
  await page.locator('.manuscript-export').click()
  await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
}

async function closeOverlay(page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(250)
}

async function moreOpen(page) {
  await page.locator('.we-bar-more button').click()
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
}

await story(
  's5-narrow',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      const dir = await writeManuscript(project, '长稿', LONG)
      fake.default({ text: '这是长稿中的改写结果。', chunks: 3 })
      return { project, dir }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    const openStart = Date.now()
    await page.locator('.manuscript-row[data-manuscript-folder="长稿"] .library-main').click()
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    console.log('OPEN MS', Date.now() - openStart)
    await settled(page)
    console.log(
      'BLOCKS',
      await page.evaluate(() => ({
        top: document.querySelectorAll('.we-prose > *').length,
        chars: document.querySelector('.we-prose')?.textContent?.length ?? 0
      }))
    )
    await shot(page, '05e-long-top')

    // Input latency on a middle paragraph.
    await page.evaluate(() => {
      window.__lat = []
      let start = 0
      const prose = document.querySelector('.we-prose')
      prose.addEventListener('beforeinput', () => {
        start = performance.now()
      }, true)
      const observer = new MutationObserver(() => {
        if (!start) return
        const t = start
        start = 0
        requestAnimationFrame(() => window.__lat.push(Math.round((performance.now() - t) * 10) / 10))
      })
      observer.observe(prose, { subtree: true, childList: true, characterData: true })
    })
    const count = await page.locator('.we-prose > p').count()
    console.log('TOP PARAGRAPHS', count)
    const middle = page.locator('.we-prose > p').nth(Math.floor(count / 2))
    await middle.scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    await middle.click({ position: { x: 8, y: 6 } })
    await page.keyboard.press('End')
    for (let i = 0; i < 5; i += 1) await page.keyboard.type('测')
    await page.waitForTimeout(400)
    console.log('LONG INPUT LATENCY', await page.evaluate(() => window.__lat))
    await shot(page, '05f-long-middle')

    // Wheel through the middle, then back to the top.
    const wheelStart = Date.now()
    await page.mouse.move(700, 500)
    for (let i = 0; i < 8; i += 1) await page.mouse.wheel(0, 4000)
    await page.waitForTimeout(500)
    console.log('LONG WHEEL', Date.now() - wheelStart, 'top', await page.evaluate(() => document.querySelector('.we-scroll')?.scrollTop))
    await shot(page, '05g-long-scrolled')

    // Rewrite a middle paragraph and time the landing.
    const para = page.locator('.we-prose > p').nth(Math.floor(count / 2) + 1)
    await para.scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const box = await para.boundingBox()
    await page.mouse.move(box.x + box.width * 0.02, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 12 })
    await page.mouse.up()
    await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    const rewriteStart = Date.now()
    await page.locator('.rewrite-preset', { hasText: '精简' }).click()
    await page.locator('.chip-anchor', { hasText: '处建议' }).waitFor({ timeout: 30000 })
    console.log('LONG REWRITE MS', Date.now() - rewriteStart)
    await shot(page, '05h-long-rewrite')
    // Put it back: 审阅 → 全部拒绝, at whatever width we are.
    await page.locator('.we-bar-button[aria-label="审阅"]').click()
    await page.waitForSelector('.we-menu-review:not([hidden])', { timeout: 5000 })
    await page.locator('.we-menu-review .we-review-head .we-review-action.is-reject').click()
    await page.waitForTimeout(500)

    // 900 wide: the bar folds, the surfaces still fit.
    await page.setViewportSize({ width: 900, height: 800 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await page.waitForTimeout(500)
    await shot(page, '05i-900-editor')
    const more = await page.evaluate(() => {
      const node = document.querySelector('.we-bar-more')
      return { hidden: node?.hidden, folded: document.querySelectorAll('.we-bar-group.is-folded').length }
    })
    console.log('MORE AT 900', more)
    await moreOpen(page)
    await shot(page, '05j-900-more')
    await closeOverlay(page)

    // Rewrite bar at 900.
    const first = page.locator('.we-prose > p').first()
    await first.scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const firstBox = await first.boundingBox()
    await page.mouse.move(firstBox.x + firstBox.width * 0.02, firstBox.y + firstBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(firstBox.x + firstBox.width * 0.6, firstBox.y + firstBox.height / 2, { steps: 10 })
    await page.mouse.up()
    await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await shot(page, '05k-900-rewrite-bar')
    await closeOverlay(page)

    await openHistory(page)
    await shot(page, '05l-900-history')
    await closeHistory(page)
    await openExport(page)
    await shot(page, '05m-900-export')
    await closeOverlay(page)

    // 1280.
    await page.setViewportSize({ width: 1280, height: 860 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await page.waitForTimeout(500)
    await shot(page, '05n-1280-editor')

    // Dark: settings → 阅读 → 深色, then the same surfaces at 900.
    await page.setViewportSize({ width: 900, height: 800 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await page.locator('.rail-settings').click()
    await page.waitForSelector('.sheet', { timeout: 10000 })
    await page.locator('.sheet-nav-item', { hasText: '阅读' }).click()
    await page.locator('.seg-pick', { hasText: '深色' }).click()
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, { timeout: 5000 })
    await page.locator('[aria-label="关闭设置"]').click()
    await page.waitForTimeout(500)
    await shot(page, '05o-dark-900-editor')
    await moreOpen(page)
    await shot(page, '05p-dark-900-more')
    await closeOverlay(page)
    await openHistory(page)
    await shot(page, '05q-dark-900-history')
    await closeHistory(page)
    await openExport(page)
    await shot(page, '05r-dark-900-export')
    await closeOverlay(page)

    await page.setViewportSize({ width: 1280, height: 860 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await page.waitForTimeout(500)
    await shot(page, '05s-dark-1280-editor')
  }
)
