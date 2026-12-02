import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot } from './lib.mjs'

/** Story 3C: a rewrite in flight when the reader presses Esc, switches, or leaves. */

const PARA = '本文提出了一种新的方法用于目标检测，实验在三个数据集上进行。'

async function openManuscript(page, folder) {
  await page.locator('.rail-entry[aria-label="文稿"]').click()
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (name) => Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
    folder,
    { timeout: 15000 }
  )
  await page.locator(`.manuscript-row[data-manuscript-folder="${folder}"] .library-main`).click()
  await page.waitForSelector('.we-prose', { timeout: 10000 })
}

async function selectParagraph(page) {
  const paragraph = page.locator('.we-prose p').first()
  const box = await paragraph.boundingBox()
  await page.mouse.move(box.x + box.width * 0.02, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.97, box.y + box.height / 2, { steps: 10 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
}

async function startRewrite(page) {
  await selectParagraph(page)
  await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
  await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
  await page.locator('.rewrite-preset', { hasText: '润色' }).click()
  await page.waitForSelector('.rewrite-run', { timeout: 5000 })
}

const hasMarks = async (page, dir) => {
  const raw = await readFile(join(dir, 'document.json'), 'utf8')
  return raw.includes('suggestion_insert') || raw.includes('suggestion_delete')
}

await story(
  's3-cancel',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      const a = await writeManuscript(project, '甲', manuscript('甲文稿', PARA))
      const b = await writeManuscript(project, '乙', manuscript('乙文稿', '乙的正文。'))
      fake.plan(
        { text: '本文提出了一种改进的方法用于目标检测。', chunks: 40, delay: 80 },
        { text: '本文提出了一种改进的方法用于目标检测。', chunks: 40, delay: 80 },
        { text: '本文提出了一种改进的方法用于目标检测。', chunks: 40, delay: 80 }
      )
      return { project, a, b }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openManuscript(page, '甲')
    await page.waitForTimeout(400)

    // Esc.
    await startRewrite(page)
    await shot(page, '03q-rewrite-running')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.rewrite-run'), undefined, { timeout: 5000 })
    await page.waitForTimeout(1200)
    console.log('ESC MARKS', await hasMarks(page, app.seed.a))
    await shot(page, '03r-after-esc')

    // Switch to another manuscript while it runs.
    await startRewrite(page)
    await page.locator('.manuscript-back').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await openManuscript(page, '乙')
    await page.waitForTimeout(1200)
    console.log('SWITCH MARKS', await hasMarks(page, app.seed.a))
    await shot(page, '03s-after-switch')

    // Close the view while it runs (back to the list), then wait there.
    await openManuscript(page, '甲')
    await startRewrite(page)
    await page.locator('.manuscript-back').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForTimeout(1500)
    console.log('CLOSE MARKS', await hasMarks(page, app.seed.a))
    await shot(page, '03t-after-close')
  }
)
