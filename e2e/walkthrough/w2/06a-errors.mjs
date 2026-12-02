import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot } from './lib.mjs'

/** Story 6A: a broken draft, an unwritable export, and the three model failures. */

const PARA = '本文提出了一种新的方法用于目标检测，实验在三个数据集上进行，结果优于现有方法。'

async function selectParagraph(page) {
  const paragraph = page.locator('.we-prose p').first()
  await paragraph.scrollIntoViewIfNeeded()
  const box = await paragraph.boundingBox()
  await page.mouse.move(box.x + box.width * 0.02, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.97, box.y + box.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
}

async function rewrite(page, preset = '润色') {
  await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
  await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
  await page.locator('.rewrite-preset', { hasText: preset }).click()
}

await story(
  's6-errors',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      await writeManuscript(project, '开题', manuscript('开题', PARA))
      const broken = join(project, '坏稿.docx')
      await writeFile(broken, Buffer.from('PK\u0003\u0004not really a zip'))
      fake.plan(
        { error: { status: 500, body: '{"error":{"message":"model exploded"}}' } },
        { text: '', chunks: 2 },
        { text: '本文提出了一种改进的方法用于目标检测，实验在四个数据集上完成。', chunks: 40, delay: 100 }
      )
      fake.default({ text: '收到。', chunks: 3 })
      return { project, broken }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })

    // 1. A broken .docx.
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), app.seed.broken)
    await page.locator('.manuscript-import-button').click()
    await page.waitForSelector('.manuscript-importing[data-import-state="failed"]', { timeout: 20000 })
    console.log('BROKEN IMPORT', await page.locator('.manuscript-importing').innerText())
    await shot(page, '06a-broken-import')
    await page.locator('.manuscript-importing .library-act').click()
    await page.waitForTimeout(300)

    // 2. The manuscript itself.
    await page.locator('.manuscript-row[data-manuscript-folder="开题"] .library-main').click()
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.waitForTimeout(400)

    // Unwritable export target.
    await page.evaluate(() => window.api.e2e.dialog({ filePath: '/System/开题.docx' }))
    await page.locator('.manuscript-export').click()
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.locator('.manuscript-export-menu .library-menu-row', { hasText: 'Word' }).click()
    await page.waitForSelector('.notice.is-error', { timeout: 30000 })
    console.log('EXPORT ERROR', await page.locator('.notice').innerText())
    await shot(page, '06b-export-unwritable')

    // 3. Model 500.
    await selectParagraph(page)
    await rewrite(page, '润色')
    await page.waitForSelector('.rewrite-state.is-failed', { timeout: 20000 })
    console.log('500 STATE', await page.locator('.chip-anchor .rewrite-status-row').innerText())
    await shot(page, '06c-rewrite-500')

    // 4. Empty answer.
    await selectParagraph(page)
    await rewrite(page, '精简')
    await page.waitForTimeout(1500)
    console.log('EMPTY CHIPS', JSON.stringify(await page.locator('.chip-anchor').allInnerTexts()))
    console.log('EMPTY STATUS', JSON.stringify(await page.locator('.rewrite-status-row').allInnerTexts()))
    await shot(page, '06d-rewrite-empty')

    // 5. Slow stream; look at it while it runs, then stop.
    await selectParagraph(page)
    await rewrite(page, '译成英文')
    await page.waitForSelector('.rewrite-run', { timeout: 5000 })
    await page.waitForTimeout(800)
    await shot(page, '06e-rewrite-slow')
    console.log('SLOW RUNNING', await page.locator('.chip-anchor .rewrite-status-row').innerText())
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.rewrite-run'), undefined, { timeout: 5000 })
    await shot(page, '06f-rewrite-canceled')
  }
)
