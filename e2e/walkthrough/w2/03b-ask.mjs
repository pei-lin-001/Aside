import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../../scripts/e2eWriting.mjs'
import { story, shot, consoleTail } from './lib.mjs'

/** Story 3B: 问 from the page, twice without editing, once after an edit, then a quote jump. */

const DOC = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
      { type: 'heading', attrs: { level: 1, id: 'h1', numbered: true }, content: [{ type: 'text', text: '研究内容' }] },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '本文提出了一种新的方法用于目标检测，实验在三个数据集上进行，结果优于现有方法。' }]
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '第二段说明实验设置与评价指标，包括交并比与平均精度。' }]
      }
    ]
  }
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

async function askWithQuote(page, index, question) {
  await selectParagraph(page, index)
  await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '问' }).click()
  await page.waitForSelector('.quote-tray .quote-chip', { timeout: 5000 })
  const composer = page.locator('textarea.composer-input')
  await composer.click()
  await composer.fill(question)
  await composer.press('Enter')
  await page.waitForFunction(
    () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
    undefined,
    { timeout: 20000 }
  )
  await page.waitForTimeout(300)
}

await story(
  's3-ask',
  {
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      await writeManuscript(project, '开题报告', DOC)
      fake.default({ text: '这段主张清楚，但实验范围还可以再限定。', chunks: 4 })
      return { project }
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

    await selectParagraph(page, 0)
    await shot(page, '03k-ask-selection')
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '问' }).click()
    await page.waitForSelector('.quote-tray .quote-chip', { timeout: 5000 })
    await shot(page, '03l-quote-tray')
    let composer = page.locator('textarea.composer-input')
    await composer.fill('这一段的主张是什么？')
    await composer.press('Enter')
    await page.waitForFunction(() => !document.querySelector('.caret') && !document.querySelector('.send-stop'), undefined, { timeout: 20000 })
    await page.waitForSelector('.msg-quotes .quote-jump', { timeout: 15000 })
    await shot(page, '03m-first-answer')

    await askWithQuote(page, 1, '这一段的实验设置合理吗？')
    await shot(page, '03n-second-answer')

    // Change the first paragraph, then ask about it again.
    await page.locator('.we-prose p').first().click({ position: { x: 8, y: 6 } })
    await page.keyboard.press('End')
    await page.keyboard.insertText('补充一句：结论仍需更多数据支持。')
    await page.waitForTimeout(1200)
    await askWithQuote(page, 0, '补充之后，这段还成立吗？')
    await shot(page, '03o-third-answer')
    console.log('QUOTES', await page.locator('.msg-quotes .quote-jump').count())

    // Jump back from the first quote (the words are still there) and from the
    // last (the paragraph now has an extra sentence).
    for (const index of [0, 2]) {
      const quote = page.locator('.msg-quotes .quote-jump').nth(index)
      await quote.scrollIntoViewIfNeeded()
      await quote.click()
      await page.waitForTimeout(600)
      console.log(
        'JUMP',
        index,
        JSON.stringify(await page.evaluate(() => (window.getSelection()?.toString() ?? '').slice(0, 60)))
      )
      await shot(page, `03p-jump-${index}`)
    }
    console.log('TURNS', app.fake.turns().length)
    console.log('LAST SENT', (app.fake.turns().at(-1)?.body?.messages ?? []).map((m) => m.content).join('\n').slice(0, 400))
    console.log('CONSOLE', consoleTail(app))
  }
)
