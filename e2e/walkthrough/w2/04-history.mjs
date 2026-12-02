import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot, consoleTail } from './lib.mjs'

/** Story 4: a version before a chapter was deleted, the comparison, a restore, and undo. */

const DOC = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
      {
        type: 'heading',
        attrs: { level: 1, id: 'h-bg', numbered: true },
        content: [{ type: 'text', text: '研究背景' }]
      },
      { type: 'paragraph', content: [{ type: 'text', text: '长文档写作为什么需要增量排版？因为整篇重排会随篇幅线性变慢。' }] },
      {
        type: 'heading',
        attrs: { level: 2, id: 'h-state', numbered: true },
        content: [{ type: 'text', text: '研究现状' }]
      },
      { type: 'paragraph', content: [{ type: 'text', text: '现有工作把排版当作批处理，交互式编辑支持有限。' }] },
      { type: 'paragraph', content: [{ type: 'text', text: '本章要删掉的最后一段，恢复之后应该回来。' }] }
    ]
  }
}

async function setSnapshot(dir) {
  const at = new Date(Date.now() - 10 * 60 * 1000).toISOString()
  const id = `${at.replace(/:/g, '-')}-manual`
  const payload = {
    version: 1,
    at,
    reason: 'manual',
    manuscript: DOC,
    references: []
  }
  await mkdir(join(dir, '.history'), { recursive: true })
  await writeFile(join(dir, '.history', `${id}.json.gz`), gzipSync(JSON.stringify(payload)))
}

const textOf = (doc) => {
  const out = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.text === 'string') out.push(node.text)
    for (const child of node.content ?? []) visit(child)
  }
  visit(doc.doc)
  return out.join('')
}

async function stored(dir) {
  return JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
}

await story(
  's4-history',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      const dir = await writeManuscript(project, '开题报告', DOC)
      await setSnapshot(dir)
      fake.default({ text: '收到。', chunks: 3 })
      return { project, dir }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page.locator('.manuscript-row[data-manuscript-folder="开题报告"] .library-main').click()
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.waitForTimeout(600)

    console.log(
      'EDITOR HEADINGS',
      JSON.stringify(
        await page.evaluate(() =>
          [...document.querySelectorAll('.we-prose h2, .we-prose h3')].map((node) => ({
            text: node.textContent,
            number: node.dataset.number ?? null
          }))
        )
      )
    )
    await shot(page, '04a-before-delete')

    // Delete the second section: drag from its heading through the last paragraph.
    const heading = page.locator('.we-prose h3').first()
    const last = page.locator('.we-prose p').last()
    const a = await heading.boundingBox()
    const b = await last.boundingBox()
    await page.mouse.move(a.x + 4, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.9, b.y + b.height / 2, { steps: 16 })
    await page.mouse.up()
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(1200)
    console.log('AFTER DELETE', (await stored(app.seed.dir), textOf(await stored(app.seed.dir))).slice(0, 200))
    await shot(page, '04b-after-delete')

    // History → the manual version from before the deletion.
    await page.locator('.manuscript-history').click()
    await page.waitForSelector('.history-panel', { timeout: 5000 })
    await page.waitForSelector('.history-row', { timeout: 10000 })
    await shot(page, '04c-history-panel')
    const rows = await page.locator('.history-row').allInnerTexts()
    console.log('HISTORY ROWS', JSON.stringify(rows))
    const manual = page.locator('.history-row', { hasText: '手动' }).first()
    await manual.click()
    await page.waitForSelector('.history-compare', { timeout: 10000 })
    await page.waitForTimeout(500)
    await shot(page, '04d-compare')
    console.log(
      'COMPARE HEADINGS',
      JSON.stringify(
        await page.evaluate(() =>
          [...document.querySelectorAll('.history-prose h2, .history-prose h3')].map((node) => ({
            text: node.textContent,
            number: node.dataset.number ?? null
          }))
        )
      )
    )
    console.log('COMPARE TEXT', (await page.locator('.history-prose').innerText()).slice(0, 300))

    await page.locator('.history-restore').click()
    await page.waitForSelector('.history-compare', { state: 'detached', timeout: 15000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.waitForTimeout(1000)
    await shot(page, '04e-after-restore')
    console.log('AFTER RESTORE', textOf(await stored(app.seed.dir)).slice(0, 200))

    await page.locator('.we-prose p').last().click({ position: { x: 8, y: 6 } })
    await page.keyboard.press('Meta+z')
    await page.waitForTimeout(1500)
    await shot(page, '04f-after-undo')
    console.log('AFTER UNDO', textOf(await stored(app.seed.dir)).slice(0, 200))
    console.log('CONSOLE', consoleTail(app))
  }
)
