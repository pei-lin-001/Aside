import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import {
  makeSession,
  projectRow,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from '../../fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot } from './lib.mjs'

/**
 * Minimal reproductions for the three editor findings in the second walkthrough:
 * Enter makes a title, a citation lands at the paragraph's end, and a table
 * cannot be left. Each is one throwaway profile and a handful of real clicks.
 */

async function openManuscript(page, folder) {
  await page.locator('.rail-entry[aria-label="文稿"]').click()
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  await page.locator(`.manuscript-row[data-manuscript-folder="${folder}"] .library-main`).click()
  await page.waitForSelector('.we-prose', { timeout: 10000 })
  await page.waitForTimeout(400)
}

const blocks = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.we-prose > *')].map(
      (el) => `${el.tagName}(${el.textContent?.slice(0, 18)})`
    )
  )

await story(
  'repro-enter',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      const dir = await writeManuscript(project, '甲', manuscript('甲', '第一段。'))
      return { project, dir }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openManuscript(page, '甲')
    await page.locator('.we-prose p').last().click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('下一段。')
    console.log('AFTER ENTER', JSON.stringify(await blocks(page)))
    await shot(page, 'repro-enter-title')
  }
)

await story(
  'repro-citation',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      const dir = await writeManuscript(project, '甲', manuscript('甲', '第一段。'))
      await writePaper(userData, { id: 'feedfacecafebeef', title: '一篇论文库里的论文', authors: ['李明'], year: 2020 }, tinyPdf('x'))
      await writePaperIndex(userData, [
        { id: 'feedfacecafebeef', title: '一篇论文库里的论文', authors: ['李明'], year: 2020, status: 'ready', projectIds: [], addedAt: 1 }
      ])
      return { project, dir }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openManuscript(page, '甲')
    await page.locator('.we-prose p').last().click({ position: { x: 8, y: 6 } })
    await page.keyboard.press('Meta+ArrowDown')
    await page.keyboard.insertText('前文见')
    await page.locator('.we-bar-button[aria-label="引用文献"]').click()
    await page.waitForSelector('.reference-sheet', { timeout: 8000 })
    await page.waitForFunction(() => document.querySelectorAll('.reference-row').length > 0, undefined, { timeout: 8000 })
    await page.locator('.reference-row').first().click()
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, { timeout: 5000 })
    await page.keyboard.insertText('，后文。')
    await page.waitForTimeout(1200)
    const doc = JSON.parse(await readFile(join(app.seed.dir, 'document.json'), 'utf8'))
    console.log('CITATION DOC', JSON.stringify(doc.doc.content.at(-1)))
    await shot(page, 'repro-citation-tail')
  }
)

const cell = (type, text) => ({
  type,
  attrs: { colspan: 1, rowspan: 1, colwidth: null },
  content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }]
})
const TABLE_DOC = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '表格之后' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '表前一段。' }] },
      {
        type: 'table_block',
        attrs: { id: 't1' },
        content: [
          { type: 'table_caption' },
          {
            type: 'table',
            content: [
              { type: 'table_row', content: [cell('table_header', '甲'), cell('table_header', '乙'), cell('table_header', '丙')] },
              { type: 'table_row', content: [cell('table_cell', '1'), cell('table_cell', '2'), cell('table_cell', '3')] }
            ]
          }
        ]
      }
    ]
  }
}

const where = (page) =>
  page.evaluate(() => {
    const s = window.getSelection()
    const el = s?.anchorNode?.nodeType === 1 ? s.anchorNode : s?.anchorNode?.parentElement
    return {
      cell: el?.closest('td,th')?.textContent?.slice(0, 12) ?? null,
      block: el?.closest('.we-prose > *')?.tagName ?? null
    }
  })

await story(
  'repro-table',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      await writeManuscript(project, '甲', TABLE_DOC)
      return { project }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openManuscript(page, '甲')

    await page.locator('.we-prose figcaption[data-table-caption]').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('表后文字')
    console.log('CAPTION ENTER', JSON.stringify(await where(page)), JSON.stringify(await blocks(page)))

    const table = await page.locator('.we-prose table').boundingBox()
    await page.mouse.click(table.x + table.width / 2, table.y + table.height + 40)
    console.log('CLICK BELOW', JSON.stringify(await where(page)))
    await page.keyboard.insertText('点击表格下方后输入')
    console.log('AFTER BELOW TYPE', JSON.stringify(await where(page)))
    await shot(page, 'repro-table-escape')
  }
)
