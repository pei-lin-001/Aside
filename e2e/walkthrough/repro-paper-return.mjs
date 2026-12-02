import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { settingsFor, writeSettings } from '../fixtures.mjs'
import { story, shot, seen } from './lib.mjs'
import { multiPagePdf } from './multipagePdf.mjs'

/**
 * Story 2, second half: leave a paper on page 3, go back to the conversation,
 * open the paper again — does it come back to page 3?
 */
await story(
  'paper-return',
  {
    seed: async ({ root, fake, userData }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      fake.default({ text: '这是译文。', chunks: 2, delay: 0 })
      const path = join(root, 'pdfs', 'three.pdf')
      await mkdir(join(root, 'pdfs'), { recursive: true })
      await writeFile(path, multiPagePdf())
      return { path }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-entry', { hasText: '论文库' }).click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), app.seed.path)
    await page.locator('.library-import').click()
    await page.waitForFunction(
      () => document.querySelector('.library-row .library-status')?.getAttribute('data-state') === 'ready',
      undefined,
      { timeout: 40000 }
    )
    await page.locator('.library-main').first().click()
    await page.waitForSelector('.pdf-page', { timeout: 15000 })
    await page.waitForTimeout(1500)
    console.log('head at open:', JSON.stringify(await page.locator('.file-pages').innerText()))
    console.log('pages in DOM:', await page.locator('.pdf-page').count())

    // Jump to page 3 through the head's own control.
    await page.locator('.file-pages-now').click()
    const input = page.locator('.file-page-input')
    await input.fill('3')
    await input.press('Enter')
    await page.waitForTimeout(1500)
    console.log('head after jump:', JSON.stringify(await page.locator('.file-pages').innerText()))
    console.log(await shot(page, 'repro-paper-return-page3'))

    // Back to the conversation the way a reader would try first: the rail row.
    await page.locator('.rail-item[data-session-id]:not([data-session-id=""]) .rail-open').first().click()
    await page.waitForTimeout(1200)
    console.log('after rail click, paper still open:', await page.locator('.pdf-page').count())
    console.log(await shot(page, 'repro-paper-return-rail'))

    // Close (Esc) and reopen from the library.
    await page.keyboard.press('Escape')
    await page.waitForTimeout(900)
    console.log('after Esc, paper pages:', await page.locator('.pdf-page').count())
    await page.locator('.rail-entry', { hasText: '论文库' }).click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.locator('.library-main').first().click()
    await page.waitForSelector('.pdf-page', { timeout: 15000 })
    await page.waitForTimeout(1800)
    console.log('head after reopen:', JSON.stringify(await page.locator('.file-pages').innerText()))
    console.log(await shot(page, 'repro-paper-return-reopened'))
    console.log('seen:', JSON.stringify(await seen(page)))
  }
)
