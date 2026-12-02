import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from '../../fixtures.mjs'
import { makeFolder } from '../../../scripts/e2eWriting.mjs'
import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 2: a reader already has a Word proposal. Import it, look at what came
 * in, then drag the same file again.
 */

const HERE = new URL('.', import.meta.url).pathname
const SOURCE = '/tmp/aside-e2e/walk2-fixtures/proposal.docx'

async function blocks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.we-prose > *')].map((el) => ({
      tag: el.tagName,
      text: el.textContent?.replace(/\s+/g, ' ').slice(0, 40),
      lists: el.querySelectorAll('li').length,
      rows: el.querySelectorAll('tr').length
    }))
  )
}

async function stored(app) {
  const folders = await app.page.evaluate(
    (dir) => window.api.e2e.dir(dir),
    join(app.seed.project, '文稿')
  )
  const out = []
  for (const folder of folders.sort()) {
    const raw = await readFile(join(app.seed.project, '文稿', folder, 'document.json'), 'utf8')
    const doc = JSON.parse(raw)
    const top = doc.doc.content.map((node) => ({
      type: node.type,
      level: node.attrs?.level,
      numbered: node.attrs?.numbered,
      text: (node.content ?? [])
        .map((child) => child.text ?? child.type)
        .join('')
        .slice(0, 50)
    }))
    out.push({ folder, top })
  }
  return out
}

await story(
  's2-import',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, '开题')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      execFileSync('python3', [join(HERE, 'make-proposal.py'), join(project, 'proposal.docx')])
      fake.default({ text: '收到。', chunks: 3 })
      return { project, source: join(project, 'proposal.docx') }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await shot(page, '02a-empty-list')

    // 导入 Word, with the native dialog answered by the harness.
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), app.seed.source)
    await page.locator('.manuscript-import-button').click()
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    await page.waitForTimeout(500)
    await shot(page, '02b-imported-editor')
    await page.locator('.we-prose table').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await shot(page, '02b2-imported-table')
    await page.locator('.we-prose h2', { hasText: '研究方法' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await shot(page, '02b3-imported-chapters')
    console.log('IMPORTED BLOCKS', JSON.stringify(await blocks(page)))
    console.log('IMPORTED STORED', JSON.stringify(await stored(app)))

    // The list: one row for the imported draft.
    await page.locator('.manuscript-back').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.manuscript-row').length === 1,
      undefined,
      { timeout: 15000 }
    )
    await shot(page, '02c-imported-list')

    // Drop the same file on the list, the way Finder would.
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'e2e-drop'
      input.style.position = 'fixed'
      input.style.left = '-9999px'
      document.body.append(input)
    })
    await page.setInputFiles('#e2e-drop', app.seed.source)
    await page.evaluate(() => {
      const input = document.querySelector('#e2e-drop')
      const target = document.querySelector('.library-scroll')
      const files = [...input.files]
      const transfer = new DataTransfer()
      for (const file of files) transfer.items.add(file)
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: transfer }))
      target.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
      )
      input.remove()
    })
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    await page.waitForTimeout(800)
    await shot(page, '02d-second-import')

    await page.locator('.manuscript-back').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForTimeout(1000)
    await shot(page, '02e-two-rows')
    console.log('ROWS', await page.locator('.manuscript-row').allInnerTexts())
    console.log('STORED', JSON.stringify(await stored(app)))
    console.log('SEEN', JSON.stringify(await seen(page)))
    console.log('CONSOLE', consoleTail(app))
  }
)
