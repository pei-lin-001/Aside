import { settingsFor, writeSettings } from '../fixtures.mjs'
import { story, shot, seen } from './lib.mjs'

/**
 * Repro: a preset whose stored model is empty shows a model in its field.
 *
 * 设置 → 模型预设 → 添加预设. The new preset's 模型 control reads "e2e-model"
 * (the provider's first catalog model) while the preset itself still stores
 * `model: ""`. Make it the main preset, ask: the app refuses with
 * "还没有填写模型 id" and sends nothing.
 */
await story(
  'repro-model-empty',
  {
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      fake.default({ text: '收到。', chunks: 2 })
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-settings').click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
    await page.locator('button', { hasText: '添加预设' }).click()
    await page.waitForTimeout(800)

    const model = page.locator('.sheet .select-button[aria-label="新预设 的模型 id"]')
    console.log('model control shows:', JSON.stringify(await model.innerText().catch(() => 'n/a')))
    console.log('row summary:', JSON.stringify(await page.locator('.fold-head', { hasText: '新预设' }).innerText()))
    const preset = await page.evaluate(async () => (await window.api.getSettings()).presets.at(-1))
    console.log('stored model:', JSON.stringify(preset.model))
    console.log(await shot(page, 'repro-model-empty'))

    // Make it the main preset.
    await page.locator('.sheet .select-button[aria-label="主对话所用预设"]').click()
    await page.locator('.select-pop .select-option', { hasText: '新预设' }).first().click()
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    console.log('composer preset label:', JSON.stringify(await page.locator('.composer-page .select-button').first().innerText()))

    const box = page.locator('.composer-page textarea.composer-input')
    await box.click()
    await box.fill('问题')
    await box.press('Enter')
    await page.waitForTimeout(1500)
    console.log('notice:', JSON.stringify((await seen(page)).notice))
    console.log('chat requests:', app.fake.chats().length)
    console.log(await shot(page, 'repro-model-empty-send'))
  }
)
