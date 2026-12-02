import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { launch, shot } from './lib.mjs'

/** Story 6B: close the app while the header says 保存中, then open it again. */

async function openManuscript(page) {
  await page.locator('.rail-entry[aria-label="文稿"]').click()
  await page.waitForSelector('.manuscript-row', { timeout: 15000 })
  await page.locator('.manuscript-row[data-manuscript-folder="开题"] .library-main').click()
  await page.waitForSelector('.we-prose', { timeout: 15000 })
}

let first
let second
try {
  first = await launch({
    label: 's6-quit-a',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      await writeManuscript(project, '开题', manuscript('开题', '原来的正文。'))
      return { project }
    }
  })
  const page = first.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await openManuscript(page)
  await page.waitForTimeout(400)

  await page.locator('.we-prose p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type('退出前的一句。')
  const save = await page.locator('.manuscript-save').innerText()
  console.log('SAVE LINE BEFORE QUIT', JSON.stringify(save))
  await shot(page, '06g-before-quit')

  // Close inside the 800 ms debounce: only the leaving flush can save this.
  await first.app.close().catch(() => undefined)
  const text = await readFile(join(first.seed.project, '文稿', '开题', 'document.json'), 'utf8')
  console.log('FILE AFTER QUIT', text.includes('退出前的一句'))

  second = await launch({
    label: 's6-quit-b',
    dataDir: first.userData,
    mineru: false,
    seed: async () => undefined
  })
  const page2 = second.page
  await page2.waitForSelector('.rail-mark', { timeout: 20000 })
  await openManuscript(page2)
  await page2.waitForFunction(
    () => document.querySelector('.we-prose')?.textContent?.includes('退出前的一句'),
    undefined,
    { timeout: 10000 }
  )
  console.log('REOPENED', await page2.locator('.we-prose').innerText())
  await shot(page2, '06h-reopened')
} finally {
  await second?.close().catch(() => undefined)
  await first?.close().catch(() => undefined)
}
