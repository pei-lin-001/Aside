import { seen, shot, launch, consoleTail } from './lib.mjs'

/**
 * Story 1, second pass: what the error says and whether the reader can get out
 * of it. Same empty profile, one question, then 详情.
 */
const app = await launch({ label: 'walk-first-open-b' })
const page = app.page
try {
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  const box = page.locator('.composer-page textarea.composer-input')
  await box.click()
  await box.fill('什么是特征值？')
  await box.press('Enter')
  await page.waitForSelector('.msg-error', { timeout: 20000 })
  await page.waitForTimeout(800)
  console.log('ERROR BLOCK TEXT:', JSON.stringify(await page.locator('.msg-error').innerText()))
  const detail = page.locator('.msg-error button', { hasText: '详情' })
  console.log('detail buttons:', await detail.count())
  if (await detail.count()) {
    await detail.first().click()
    await page.waitForTimeout(600)
    console.log('AFTER 详情:', JSON.stringify(await page.locator('.msg-error').innerText()))
    console.log('BODY TEXT:', JSON.stringify((await page.locator('.msg-reply').last().innerText()).slice(0, 1200)))
    console.log(await shot(page, '01b-error-detail'))
  }
  console.log('SEEN:', JSON.stringify(await seen(page), null, 2))
} catch (error) {
  console.log('FAILED:', error.message)
  console.log(await shot(page, '01b-fail'))
  console.log(consoleTail(app, 40))
  process.exitCode = 1
} finally {
  await app.close()
}
