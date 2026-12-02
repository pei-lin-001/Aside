import { seen, shot, launch, consoleTail } from './lib.mjs'

/**
 * Story 1, the whole way: empty profile → point the app at a model that
 * answers → ask the first question.
 *
 * The endpoint is the harness's fake server on loopback, which is the shape of
 * "Ollama on my own machine": no key, no catalog entry, a typed address.
 */
const app = await launch({ label: 'walk-first-full' })
const page = app.page
const baseURL = app.fake.baseURL
try {
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.locator('.rail-settings').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.locator('.sheet-nav-item', { hasText: '供应商' }).click()
  await page.locator('button', { hasText: '添加供应商' }).first().click()
  await page.locator('.template', { hasText: '自定义' }).click()
  await page.waitForTimeout(300)
  console.log(await shot(page, '01d-custom-added'))

  const addr = page.locator('.sheet input[aria-label="自定义 的地址"]')
  await addr.fill(baseURL)
  await page.waitForTimeout(200)
  // Pick Ollama? No: leave the protocol as 自定义 ships it (OpenAI 兼容).
  console.log(await shot(page, '01d-address-typed'))

  // Now the preset must point at it, with a model id.
  await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
  await page.waitForTimeout(300)
  await page.locator('.preset-row, .fold-summary, button', { hasText: '主思考' }).first().click()
  await page.waitForTimeout(400)
  console.log('PRESET OPEN:', JSON.stringify(await seen(page), null, 2))
  console.log(await shot(page, '01d-preset-open'))
} catch (error) {
  console.log('FAILED:', error.message)
  console.log(await shot(page, '01d-fail'))
  console.log(consoleTail(app, 40))
  process.exitCode = 1
} finally {
  await app.close()
}
