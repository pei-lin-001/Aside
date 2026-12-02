import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot, consoleTail } from './lib.mjs'

/**
 * Story 3A: rewrite a passage, look at the suggestions, accept one, accept the
 * rest, undo, then ask for a rewrite in the reader's own words and reject it.
 */

const PARA = '本文提出了一种新的方法用于目标检测，实验在三个数据集上进行，结果优于现有方法。'
const REPLY = '本文提出了一种改进的方法用于目标检测，实验在四个数据集上完成，结果优于现有方法。'
const FREEREPLY = '本文提出一种改进的方法用于目标检测，并在四个数据集上验证其有效性。'

const DOC = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
      { type: 'heading', attrs: { level: 1, id: 'h1', numbered: true }, content: [{ type: 'text', text: '研究内容' }] },
      { type: 'paragraph', content: [{ type: 'text', text: PARA }] },
      { type: 'paragraph', content: [{ type: 'text', text: '第二段说明实验设置与评价指标。' }] }
    ]
  }
}

const docPath = (app) => join(app.seed.dir, 'document.json')

async function saved(page) {
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 10000 }
  )
}

async function selectParagraph(page, index = 0) {
  const paragraph = page.locator('.we-prose p').nth(index)
  await paragraph.scrollIntoViewIfNeeded()
  const box = await paragraph.boundingBox()
  await page.mouse.move(box.x + box.width * 0.02, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.97, box.y + box.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
}

async function barAction(page, name) {
  const onRow = await page.evaluate(
    (label) => Boolean(document.querySelector(`.we-bar-button[aria-label="${label}"]`)?.offsetParent),
    name
  )
  if (onRow) return page.locator(`.we-bar-button[aria-label="${name}"]`).click({ timeout: 5000 })
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  return page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
}

async function settleAll(page, decision) {
  await barAction(page, '审阅')
  await page.waitForSelector('.we-menu-review:not([hidden])', { timeout: 5000 })
  await page
    .locator(`.we-menu-review .we-review-head .we-review-action.${decision === 'accept' ? 'is-accept' : 'is-reject'}`)
    .click()
  await page.waitForTimeout(800)
}

const count = (page, selector) => page.locator(selector).count()

await story(
  's3-rewrite',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      const dir = await writeManuscript(project, '开题报告', DOC)
      fake.plan({ text: REPLY, chunks: 4 }, { text: FREEREPLY, chunks: 4 })
      fake.default({ text: '这段可以更具体一些。', chunks: 3 })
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
    await page.waitForTimeout(500)

    await selectParagraph(page)
    await shot(page, '03a-selection-chip')
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await shot(page, '03b-rewrite-bar')
    await page.locator('.rewrite-preset', { hasText: '润色' }).click()

    // The suggestions land as marks; the count is the state at the passage.
    await page.locator('.chip-anchor', { hasText: '处建议' }).waitFor({ timeout: 15000 })
    await shot(page, '03c-suggestions')
    console.log('BEFORE', 'insert', await count(page, '.suggestion-insert'), 'delete', await count(page, '.suggestion-delete'))

    // One decision at the words: click the inserted text to show the pair.
    await page.locator('.we-prose .suggestion-insert').first().click()
    await page.waitForSelector('.we-bubble:not([hidden])', { timeout: 5000 })
    await shot(page, '03d-suggestion-bubble')
    const beforeAccept = await count(page, '.suggestion-insert')
    await page.locator('.we-bubble .we-bubble-button.is-accept').click()
    await page.waitForTimeout(600)
    console.log('ACCEPTED ONE', beforeAccept, '->', await count(page, '.suggestion-insert'))
    await shot(page, '03e-one-accepted')

    // One individual rejection of what is left.
    await page.locator('.we-prose .suggestion-insert').first().click()
    await page.waitForSelector('.we-bubble:not([hidden])', { timeout: 5000 })
    const beforeReject = await count(page, '.suggestion-insert')
    await page.locator('.we-bubble .we-bubble-button.is-reject').click()
    await page.waitForTimeout(600)
    console.log('REJECTED ONE', beforeReject, '->', await count(page, '.suggestion-insert'))
    await shot(page, '03e2-one-rejected')

    // The batch: 审阅 → 全部接受.
    await settleAll(page, 'accept')
    await shot(page, '03f-all-accepted')
    await saved(page)
    console.log('ACCEPTED ALL', await page.locator('.we-prose p').first().innerText())
    console.log('FILE AFTER ACCEPT', (await readFile(docPath(app), 'utf8')).includes('suggestion_insert'))

    // ⌘Z after the batch: what does one undo take away?
    await page.locator('.we-prose p').first().click()
    await page.keyboard.press('Meta+z')
    await page.waitForTimeout(800)
    await shot(page, '03g-after-undo')
    console.log('AFTER UNDO', await page.locator('.we-prose p').first().innerText())
    console.log('UNDO MARKS', 'insert', await count(page, '.suggestion-insert'), 'delete', await count(page, '.suggestion-delete'))

    // Put the page back to the original before the free-form request.
    if ((await count(page, '.suggestion-insert')) || (await count(page, '.suggestion-delete'))) {
      await settleAll(page, 'reject')
    }
    await page.waitForTimeout(500)

    // Free-form instruction.
    await selectParagraph(page)
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await page.locator('.rewrite-input').fill('改得更学术，保留全部信息')
    await shot(page, '03h-free-instruction')
    await page.keyboard.press('Enter')
    await page.locator('.chip-anchor', { hasText: '处建议' }).waitFor({ timeout: 15000 })
    await shot(page, '03i-free-suggestions')
    await settleAll(page, 'reject')
    await saved(page)
    await shot(page, '03j-after-reject')
    console.log('REJECTED TEXT', await page.locator('.we-prose p').first().innerText())
    console.log(
      'SENT INSTRUCTION',
      JSON.stringify(app.fake.turns().at(-1)?.body?.messages?.find((m) => m.role === 'user')?.content?.slice(-80))
    )
    console.log('CONSOLE', consoleTail(app))
  }
)
