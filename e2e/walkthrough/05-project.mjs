import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { settingsFor, writeSettings } from '../fixtures.mjs'
import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 5: add a project folder, open a file in it, select a paragraph and ask
 * about it, then switch to another file: where did the question go?
 */
await story(
  'project',
  {
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const folder = join(root, 'project')
      await mkdir(folder, { recursive: true })
      await writeFile(
        join(folder, 'notes.md'),
        [
          '# 线性代数',
          '',
          '矩阵的迹是特征值之和：',
          '',
          '$$ \\operatorname{tr}(A) = \\sum_i \\lambda_i $$',
          '',
          '而一个方阵可对角化当且仅当 $A = P D P^{-1}$。',
          '',
          '## 二次型',
          '',
          '$$ Q(x) = x^{\\mathsf T} A x $$',
          '',
          '- 对称部分决定符号',
          '- 特征值决定定性',
          '',
          '结尾的一段普通文字，用来测试引用与滚动。'
        ].join('\n')
      )
      await writeFile(join(folder, 'second.md'), ['# 第二篇', '', '这是一个副文件。'].join('\n'))
      fake.default({ text: '二次型是对称矩阵给出的二次齐次函数。', chunks: 4, delay: 10 })
      return { folder }
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })

    await page.evaluate((folder) => window.api.e2e.dialog({ paths: [folder] }), app.seed.folder)
    await page.locator('.rail-section-add').click()
    await page.waitForTimeout(1500)
    console.log('STEP 1 project added:', JSON.stringify(await seen(page)))
    console.log('RAIL:', JSON.stringify(await page.locator('.rail-title').allInnerTexts()))
    console.log(await shot(page, '05a-project-added'))

    await page.locator('.rail-project-open').first().click()
    await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
    console.log('STEP 2 browser:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '05b-browser'))

    // Open notes.md.
    await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
    await page.waitForSelector('.file-head .file-name', { timeout: 8000 })
    await page.waitForTimeout(900)
    console.log('STEP 3 file open:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '05c-file-open'))

    // Select the paragraph around 二次型 (a display formula) and quote it.
    const formula = page.locator('.file-scroll .katex-display').last()
    await formula.scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    const box = await formula.boundingBox()
    await page.mouse.move(box.x + 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 })
    await page.mouse.up()
    await page.waitForTimeout(600)
    console.log('pick chip buttons:', JSON.stringify(await page.locator('.pick-acts button, .quote-pick').allInnerTexts()))
    console.log(await shot(page, '05d-selected'))
    const quote = page.locator('.quote-pick, .pick-acts button', { hasText: '引用' }).first()
    console.log('quote buttons:', await page.locator('.quote-pick, .pick-acts button', { hasText: '引用' }).count())
    if (await quote.count()) await quote.click()
    await page.waitForTimeout(700)
    console.log('STEP 4 quoted:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '05e-quoted'))
    console.log('quote tray:', JSON.stringify(await page.locator('.quote-tray').innerText().catch(() => 'none')))

    // Ask about it.
    const right = page.locator('.margin .composer-margin textarea, .page .composer-page textarea').first()
    console.log('composers:', await page.locator('textarea.composer-input').count())
    const input = page.locator('textarea.composer-input').last()
    await input.click()
    await input.fill('这段怎么理解？')
    await input.press('Enter')
    await page.waitForFunction(
      () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
      undefined,
      { timeout: 30000 }
    )
    await page.waitForTimeout(500)
    console.log('STEP 5 asked:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '05f-asked'))

    // Switch file from the browser; where is the question?
    await page.locator('.rail-project-open').first().click()
    await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
    await page.locator('.browser .doc-row', { hasText: 'second.md' }).first().click()
    await page.waitForTimeout(800)
    console.log('STEP 6 switched file:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '05g-switched'))
    // Close the file; the conversation should be back with the question.
    await page.locator('.file-head .close').click()
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 5000 })
    await page.waitForTimeout(500)
    console.log('STEP 7 file closed:', JSON.stringify(await seen(page)))
    console.log('messages:', JSON.stringify(await page.locator('.page .msg').allInnerTexts()))
    console.log(await shot(page, '05h-file-closed'))
    console.log(consoleTail(app, 8))
  }
)
