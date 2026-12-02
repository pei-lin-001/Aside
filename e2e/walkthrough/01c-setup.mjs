import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { seen, shot, launch, consoleTail } from './lib.mjs'

/**
 * Story 1, the real path: a reader with a local model endpoint sets it up from
 * an empty profile, through the settings sheet, and asks the first question.
 *
 * The address is the fake server (a loopback address, so no key is needed —
 * exactly the shape of Ollama or vLLM on the reader's own machine).
 */
const app = await launch({
  label: 'walk-first-setup',
  seed: async ({ fake }) => {
    console.log('fake base URL:', fake.baseURL)
    return { baseURL: fake.baseURL }
  }
})
const page = app.page
const baseURL = app.seed.baseURL
try {
  await page.waitForSelector('.rail-mark', { timeout: 20000 })

  // 1. The only model door a first-time reader sees: 设置, bottom left.
  await page.locator('.rail-settings').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.locator('.sheet-nav-item', { hasText: '供应商' }).click()
  await page.waitForTimeout(400)
  console.log('PROVIDERS PAGE:', JSON.stringify(await seen(page), null, 2))
  console.log(await shot(page, '01c-providers'))

  // 2. Add a custom endpoint.
  const addButtons = page.locator('.template-picker, button', { hasText: '添加供应商' })
  console.log('add candidates:', await addButtons.count())
  await page.locator('button', { hasText: '添加供应商' }).first().click()
  await page.waitForTimeout(300)
  console.log(await shot(page, '01c-provider-picker'))
  console.log('PICKER:', JSON.stringify(await seen(page), null, 2))
} catch (error) {
  console.log('FAILED:', error.message)
  console.log(await shot(page, '01c-fail'))
  console.log(consoleTail(app, 40))
  process.exitCode = 1
} finally {
  await app.close()
}
