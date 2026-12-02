import { settingsFor, writeSettings, writeSession, makeSession } from '../fixtures.mjs'
import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 6: change the model and the main prompt in settings, come back to the
 * conversation, and see whether the next answer uses them.
 */
await story(
  'settings',
  {
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-s', title: '设置生效' }))
      fake.default({ text: '旧模型/旧提示词的回答。', chunks: 3, delay: 0 })
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-item[data-session-id="conv-s"] .rail-open').click()
    await page.waitForTimeout(400)

    // First answer with the shipped preset (fake / e2e-model).
    const ask = async (text) => {
      const box = page.locator('.composer-page textarea.composer-input')
      await box.click()
      await box.fill(text)
      await box.press('Enter')
      await page.waitForFunction(
        () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
        undefined,
        { timeout: 30000 }
      )
      await page.waitForTimeout(300)
    }
    await ask('第一问')
    console.log('WIRE 1:', JSON.stringify(app.fake.chats().map((r) => r.body?.model)))
    console.log('SYSTEM 1:', JSON.stringify((app.fake.turns().at(-1)?.body?.messages?.[0]?.content ?? '').slice(0, 120)))

    // Settings → 模型预设: add a new preset pointing at the same provider but a
    // different model id, then make it the main one.
    await page.locator('.rail-settings').click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
    await page.waitForTimeout(300)
    await page.locator('button', { hasText: '添加预设' }).click()
    await page.waitForTimeout(500)
    console.log('AFTER ADD PRESET:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '06a-preset-added'))

    // The new preset's row is already unfolded by the add button; only open it
    // when it is not.
    console.log('fold rows:', JSON.stringify(await page.locator('.fold-head').allInnerTexts()))
    const nameBox = page.locator('.sheet input[aria-label="新预设 的名称"]')
    if (!(await nameBox.count())) {
      await page.locator('.fold-head', { hasText: '新预设' }).last().click()
      await page.waitForTimeout(400)
    }
    if (await nameBox.count()) {
      await nameBox.fill('第二模型')
      const modelSelect = page.locator('.sheet .select-button[aria-label="新预设 的模型 id"]')
      const modelInput = page.locator('.sheet input[aria-label="新预设 的模型 id"]')
      if (await modelSelect.count()) {
        await modelSelect.click()
        await page.waitForTimeout(300)
        console.log('model options:', JSON.stringify(await page.locator('.select-pop .select-option').allInnerTexts()))
        const opts = page.locator('.select-pop .select-option')
        if (await opts.count()) await opts.first().click()
      } else if (await modelInput.count()) {
        await modelInput.fill('e2e-model')
      }
      await page.waitForTimeout(400)
    }
    console.log(await shot(page, '06b-preset-filled'))

    // Make it the main preset.
    const main = page.locator('.sheet .select-button[aria-label="主对话所用预设"]')
    await main.click()
    await page.waitForTimeout(300)
    const mainOpts = page.locator('.select-pop .select-option')
    console.log('main options:', JSON.stringify(await mainOpts.allInnerTexts()))
    const pick = mainOpts.filter({ hasText: '第二模型' })
    if (await pick.count()) await pick.first().click()
    await page.waitForTimeout(400)
    console.log(await shot(page, '06c-main-preset'))

    // 指令: change the main prompt.
    await page.locator('.sheet-nav-item', { hasText: '指令' }).click()
    await page.waitForTimeout(400)
    console.log('STEP instruction page:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '06d-instruction'))
    const box = page.locator('.sheet textarea[aria-label="主对话的提示词"]')
    console.log('prompt boxes:', await box.count())
    await box.fill('你只回答一个词：收到。')
    await page.waitForTimeout(900)
    console.log(await shot(page, '06e-prompt-edited'))

    // Close settings with Escape and ask again.
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    await page.waitForTimeout(400)
    app.fake.default({ text: '收到。', chunks: 2, delay: 0 })
    await ask('第二问')
    const last = app.fake.turns().at(-1)
    console.log('WIRE 2:', JSON.stringify(app.fake.chats().map((r) => r.body?.model)))
    console.log('SYSTEM 2:', JSON.stringify((last?.body?.messages?.[0]?.content ?? '').slice(0, 200)))
    console.log('STEP back:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '06f-after'))

    // The composer's own model picker: does it name the new preset?
    console.log('composer model label:', JSON.stringify(await page.locator('.composer-page .select-button').first().innerText().catch(() => 'n/a')))
    console.log(consoleTail(app, 8))
  }
)
