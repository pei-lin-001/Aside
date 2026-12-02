import { join } from 'node:path'
import { settingsFor, writeSettings, writePdf } from '../fixtures.mjs'
import { story, shot, seen } from './lib.mjs'

/**
 * Repro: a paper whose translation never ran has no way to run it again.
 *
 * The model points at a closed port, so parsing succeeds and every translation
 * unit fails. The row then reads "12 段未译" and offers only 所属项目 / 删除:
 * the 重试 button exists only for status "failed", and there is no reading page
 * with per-block retry either.
 */
await story(
  'repro-paper-untranslated',
  {
    seed: async ({ root, fake, userData }) => {
      await writeSettings(userData, settingsFor({ baseURL: 'http://127.0.0.1:9/v1' }))
      const pdf = await writePdf(join(root, 'pdfs'), 'fixture.pdf', 'A fixture sentence.')
      fake.default({ text: 'unused', chunks: 1 })
      return { pdf }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-entry', { hasText: '论文库' }).click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), app.seed.pdf)
    await page.locator('.library-import').click()
    await page.waitForFunction(
      () => document.querySelector('.library-row .library-status')?.getAttribute('data-state') === 'ready',
      undefined,
      { timeout: 40000 }
    )
    await page.waitForFunction(
      () => /未译|失败/.test(document.querySelector('.library-row')?.innerText ?? ''),
      undefined,
      { timeout: 40000 }
    )
    await page.waitForTimeout(800)
    console.log('row:', JSON.stringify(await page.locator('.library-row').innerText()))
    console.log('row buttons:', JSON.stringify(await page.locator('.library-row button').allInnerTexts()))
    const meta = await page.evaluate(async () => (await window.api.papers.list())[0])
    console.log('status/failedUnits:', meta.status, meta.failedUnits)
    await page.locator('.library-row').first().click({ button: 'right' }).catch(() => undefined)
    await page.locator('.library-row .menu-btn, .library-row [aria-label="更多"]').first().click().catch(() => undefined)
    await page.waitForTimeout(400)
    console.log('row menu:', JSON.stringify(await page.locator('.menu, .menu-pop, .sheet .menu').allInnerTexts().catch(() => [])))
    console.log(await shot(page, 'repro-paper-untranslated'))
    console.log('notice:', JSON.stringify((await seen(page)).notice))
  }
)
