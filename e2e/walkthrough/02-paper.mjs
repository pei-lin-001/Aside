import { join } from 'node:path'
import { settingsFor, writeSettings, writePdf } from '../fixtures.mjs'
import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 2: import a paper, open it, try to read the translation, select a
 * passage, ask about it, go back to the conversation, then back to the paper.
 *
 * The model is configured (as it would be after story 1) so the translation
 * pass has somewhere to go.
 */
await story(
  'paper',
  {
    seed: async ({ root, fake, userData }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const pdf = await writePdf(join(root, 'pdfs'), 'fixture.pdf', 'A fixture sentence.')
      fake.default({ text: '这是译文：关于合成模型的一小段。', chunks: 4, delay: 0 })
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
    await page.waitForTimeout(600)
    console.log('STEP 1 ready row:', JSON.stringify(await page.locator('.library-row').innerText()))
    console.log(await shot(page, '02a-ready-row'))

    // What is actually on disk: the parsed blocks and their translation.
    const record = await page.evaluate(async () => {
      const [meta] = await window.api.papers.list()
      const full = await window.api.papers.get(meta.id)
      return {
        title: meta.title,
        status: meta.status,
        failedUnits: meta.failedUnits,
        blocks: full?.doc.blocks.length,
        translated: Object.values(full?.translation?.blocks ?? {}).filter((b) => b.text).length
      }
    })
    console.log('DISK:', JSON.stringify(record))

    // Open the paper: what the reader gets.
    await page.locator('.library-main').first().click()
    await page.waitForSelector('.pdf-page', { timeout: 15000 })
    await page.waitForTimeout(1500)
    console.log('STEP 2 opened:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '02b-opened'))

    // Try to select a sentence with a real drag across the page image.
    const box = await page.locator('.pdf-page').first().boundingBox()
    await page.mouse.move(box.x + 200, box.y + 130)
    await page.mouse.down()
    await page.mouse.move(box.x + 420, box.y + 130, { steps: 12 })
    await page.mouse.up()
    await page.waitForTimeout(600)
    const selection = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    console.log('TEXT SELECTED FROM PDF:', JSON.stringify(selection))
    console.log('chip?', await page.locator('.pick-acts, .fork-pick').count())
    console.log(await shot(page, '02c-select-attempt'))

    // Back to the conversation: the rail row.
    await page.locator('.rail-item .rail-open').first().click()
    await page.waitForTimeout(800)
    console.log('STEP 3 back to conversation:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '02d-back-conversation'))

    // And back to the paper: does the reader land where they were?
    await page.locator('.rail-entry', { hasText: '论文库' }).click()
    await page.waitForSelector('.library-row', { timeout: 5000 })
    await page.locator('.library-main').first().click()
    await page.waitForSelector('.pdf-page', { timeout: 15000 })
    await page.waitForTimeout(1200)
    console.log('STEP 4 reopened:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '02e-reopened'))
    console.log(consoleTail(app, 10))
  }
)
