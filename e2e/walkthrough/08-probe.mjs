import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from '../fixtures.mjs'
import { story, shot, seen, resize, consoleTail } from './lib.mjs'

/**
 * Narrow-window numbers, a PDF's selectable text, the empty model field, and a
 * half-written provider across closing the sheet.
 */
await story(
  'probe',
  {
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const folder = join(root, 'project')
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, 'notes.md'), '# 一\n\n矩阵的迹是特征值之和。\n')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: folder }))
      await writeSession(userData, makeSession({ id: 'conv-p', title: '探针', projectId: 'p1' }))
      fake.default({ text: '第一段回答，可以用来选中。\n\n第二段。', chunks: 4, delay: 5 })
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-item[data-session-id="conv-p"] .rail-open').click()
    await page.waitForTimeout(400)

    const box = page.locator('.composer-page textarea.composer-input')
    await box.click()
    await box.fill('什么是迹？')
    await box.press('Enter')
    await page.waitForFunction(
      () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
      undefined,
      { timeout: 30000 }
    )

    // (1) The composer's model chip at full width and at 900.
    const chip = async () =>
      page.evaluate(() => {
        const buttons = [...document.querySelectorAll('.composer-page .composer-picks .select-button')]
        return buttons.map((b) => ({
          label: b.innerText.trim(),
          aria: b.getAttribute('aria-label'),
          width: Math.round(b.getBoundingClientRect().width)
        }))
      })
    console.log('FULL WIDTH chips:', JSON.stringify(await chip()))
    await resize(app, 900, 700)
    await page.waitForTimeout(800)
    console.log('NARROW chips:', JSON.stringify(await chip()))
    console.log(await shot(page, 'probe-narrow-chips'))

    // (2) The middle column with the branch bar open at 900.
    await page.locator('.page .msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await page.waitForTimeout(700)
    console.log(
      'NARROW widths:',
      JSON.stringify(
        await page.evaluate(() => ({
          rail: Math.round(document.querySelector('.rail').getBoundingClientRect().width),
          page: Math.round(document.querySelector('.page').getBoundingClientRect().width),
          margin: Math.round(document.querySelector('.margin').getBoundingClientRect().width),
          window: innerWidth
        }))
      )
    )
    console.log(await shot(page, 'probe-narrow-columns'))

    // (3) Escape inside the branch composer: does the column close?
    await page.locator('.margin .composer-margin textarea').click()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(600)
    console.log('ESC in branch composer, column present:', await page.locator('.margin').count())
    console.log('focus after Esc:', await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className))

    // (4) x closed, then wait for the exit animation.
    const close = page.locator('.margin .close')
    if (await close.count()) await close.click()
    await page.waitForTimeout(1200)
    console.log('after ✕ + 1.2s, column present:', await page.locator('.margin').count())
    await page.waitForTimeout(2500)
    console.log('after ✕ + 3.7s, column present:', await page.locator('.margin').count())
    console.log(await shot(page, 'probe-after-close'))

    // (5) The PDF: any text in the DOM to select?
    await page.locator('.rail-entry', { hasText: '论文库' }).click()
    await page.waitForTimeout(400)
    await page.evaluate(async () => {
      const [meta] = await window.api.papers.list()
      document.title = String(meta?.id ?? '')
    })
    console.log('papers in library:', await page.evaluate(() => document.querySelectorAll('.library-row').length))
    await page.locator('.rail-item[data-session-id="conv-p"] .rail-open').click()
    await page.waitForTimeout(300)

    // (6) A new preset with no model: what does the model field show?
    await page.keyboard.press('Meta+,')
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
    await page.locator('button', { hasText: '添加预设' }).click()
    await page.waitForTimeout(700)
    const modelBtn = page.locator('.sheet .select-button[aria-label="新预设 的模型 id"]')
    console.log('empty preset model trigger:', JSON.stringify(await modelBtn.innerText().catch(() => 'n/a')))
    console.log('empty preset summary:', JSON.stringify(await page.locator('.fold-head', { hasText: '新预设' }).innerText()))
    console.log(await shot(page, 'probe-empty-model'))

    // (7) A half-written provider, sheet closed and reopened.
    await page.locator('.sheet-nav-item', { hasText: '供应商' }).click()
    await page.locator('button', { hasText: '添加供应商' }).click()
    const custom = page.locator('.template', { hasText: '自定义' })
    await custom.scrollIntoViewIfNeeded()
    await custom.click()
    await page.locator('.sheet input[aria-label="自定义 的地址"]').fill('http://127.0.0.1:9999/v1')
    await page.waitForTimeout(600)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    await page.keyboard.press('Meta+,')
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '供应商' }).click()
    await page.waitForTimeout(500)
    console.log('provider after reopen:', JSON.stringify(await page.locator('.fold-summary').allInnerTexts()))
    console.log(await shot(page, 'probe-provider-reopen'))
    console.log(consoleTail(app, 8))
  }
)
