import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from '../fixtures.mjs'
import { story, shot, seen, resize, consoleTail } from './lib.mjs'

/**
 * The "midway" pass: the same screens at a narrow window, in dark mode, with
 * Escape and repeated presses, and with the model failing or hanging.
 */
await story(
  'midway',
  {
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const folder = join(root, 'project')
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, 'notes.md'), '# 线性代数\n\n矩阵的迹是特征值之和。\n\n一段普通文字。\n')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: folder }))
      await writeSession(userData, makeSession({ id: 'conv-m', title: '窄窗测试', projectId: 'p1' }))
      fake.default({ text: '第一段回答，用来选中文字。\n\n第二段回答。', chunks: 4, delay: 5 })
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-item[data-session-id="conv-m"] .rail-open').click()
    await page.waitForTimeout(500)

    // --- narrow window ---------------------------------------------------
    await resize(app, 900, 700)
    await page.waitForTimeout(600)
    console.log('NARROW 1 conversation:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07a-narrow-conversation'))

    // Ask, then fork: at 900 the right column has to share the width.
    const box = page.locator('.composer-page textarea.composer-input')
    await box.click()
    await box.fill('什么是迹？')
    await box.press('Enter')
    await page.waitForFunction(
      () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
      undefined,
      { timeout: 30000 }
    )
    await page.waitForTimeout(400)
    await page.locator('.page .msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await page.waitForTimeout(700)
    console.log('NARROW 2 branch open:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07b-narrow-branch'))
    const widths = await page.evaluate(() => {
      const rail = document.querySelector('.rail')?.getBoundingClientRect().width
      const page_ = document.querySelector('.page')?.getBoundingClientRect().width
      const margin = document.querySelector('.margin')?.getBoundingClientRect().width
      return { rail: Math.round(rail ?? -1), page: Math.round(page_ ?? -1), margin: Math.round(margin ?? -1), window: window.innerWidth }
    })
    console.log('WIDTHS:', JSON.stringify(widths))

    // Settings at 900: is the sheet usable?
    await page.keyboard.press('Meta+,')
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.waitForTimeout(400)
    console.log('NARROW 3 settings:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07c-narrow-settings'))
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })

    // --- dark mode -------------------------------------------------------
    await page.keyboard.press('Meta+,')
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '阅读' }).click()
    await page.waitForTimeout(400)
    await page.locator('.seg-pick', { hasText: '深色' }).click()
    await page.waitForTimeout(600)
    console.log('DARK 1 settings:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07d-dark-settings'))
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    await page.waitForTimeout(400)
    console.log('DARK 2 conversation:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07e-dark-conversation'))
    // The project file in dark mode: is the paper still paper?
    await page.locator('.rail-project-open').first().click()
    await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
    await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
    await page.waitForSelector('.file-head', { timeout: 5000 })
    await page.waitForTimeout(600)
    console.log(await shot(page, '07f-dark-file'))
    await page.locator('.file-head .close').click()
    await page.waitForTimeout(400)

    // --- Escape / repeated presses ---------------------------------------
    // Fork pressed twice quickly: one empty branch, not two.
    await page.locator('.page .msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await page.waitForTimeout(500)
    const countBefore = await page.locator('.margin .tree-count').innerText()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    console.log('ESC in branch column: column still there?', await page.locator('.margin').count())
    console.log('ESC focus:', await page.evaluate(() => document.activeElement?.className))
    await page.locator('.margin .close').click({ timeout: 3000 }).catch((error) => console.log('close failed:', error.message.split('\n')[0]))
    await page.waitForTimeout(400)
    console.log('after ✕:', await page.locator('.margin').count())

    // Error state: model returns 500.
    app.fake.plan({ error: { status: 500, body: JSON.stringify({ error: { message: 'internal' } }) } })
    await box.click()
    await box.fill('会失败的一问')
    await box.press('Enter')
    await page.waitForTimeout(2500)
    console.log('ERROR:', JSON.stringify((await seen(page)).notice))
    console.log(await shot(page, '07g-error'))
    // Retry from the failed answer's own action.
    const retry = page.locator('.page .msg-error, .page .msg-reply').last()
    console.log('error block:', JSON.stringify(await retry.innerText().catch(() => 'n/a')))

    // Timeout: no answer at all for 12 s. Does the app let the reader go?
    app.fake.default({ text: '很慢的回答。', chunks: 2, delay: 4000 })
    await box.click()
    await box.fill('慢问')
    await box.press('Enter')
    await page.waitForTimeout(1200)
    console.log('MID-STREAM:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07h-mid-stream'))
    // Leave the conversation mid-stream: does the rail row still spin?
    await page.locator('.rail-entry', { hasText: '论文库' }).click()
    await page.waitForTimeout(800)
    console.log('MID-STREAM library:', JSON.stringify(await seen(page)))
    console.log('rail spinners:', await page.locator('.rail-item .spinner').count())
    console.log(await shot(page, '07i-library-mid-stream'))
    await page.locator('.rail-item[data-session-id="conv-m"] .rail-open').click()
    await page.waitForTimeout(900)
    console.log('BACK mid-stream:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '07j-back-mid-stream'))
    console.log(consoleTail(app, 10))
  }
)
