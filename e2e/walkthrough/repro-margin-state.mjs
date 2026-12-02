import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { settingsFor, writeSettings, writeSession, makeSession } from '../fixtures.mjs'
import { launch, shot, seen } from './lib.mjs'

/**
 * Repro: a branch bar opened by the ⑂ glyph is not remembered across a restart.
 *
 * `fork()` turns the bar on by writing `marginOpen` directly, so `study-margin`
 * is never set. A reader who quits with the bar visible reopens to a closed bar,
 * although docs/interaction.md says the bar's open state is remembered per
 * window. Opening the bar from its header toggle does write the key.
 */
const first = await launch({
  label: 'repro-margin-state-a',
  seed: async ({ userData, fake }) => {
    await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
    await writeSession(userData, makeSession({ id: 'c', title: '分支开关' }))
    fake.default({ text: '回答。', chunks: 2 })
  }
})
try {
  const page = first.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.locator('.rail-item[data-session-id="c"] .rail-open').click()
  const box = page.locator('.composer-page textarea.composer-input')
  await box.click()
  await box.fill('一层问题')
  await box.press('Enter')
  await page.waitForFunction(
    () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
    undefined,
    { timeout: 20000 }
  )
  await page.waitForTimeout(300)
  await page.locator('.page .msg-reply .fork-glyph').last().click()
  await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
  const follow = page.locator('.margin .composer-margin textarea')
  await follow.click()
  await follow.fill('二层问题')
  await follow.press('Enter')
  await page.waitForFunction(
    () => !document.querySelector('.margin .caret') && !document.querySelector('.margin .send-stop'),
    undefined,
    { timeout: 20000 }
  )
  await page.waitForTimeout(500)
  console.log('bar open:', await page.locator('.margin').count())
  console.log('study-margin after ⑂:', JSON.stringify(await page.evaluate(() => localStorage.getItem('study-margin'))))
  console.log(await shot(page, 'repro-margin-state-open'))
} finally {
  await first.close().catch(() => undefined)
}

const second = await launch({
  label: 'repro-margin-state-b',
  dataDir: first.userData,
  seed: async ({ userData, fake }) => {
    const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'))
    for (const provider of settings.providers) provider.baseURL = fake.baseURL
    await writeSettings(userData, settings)
    fake.default({ text: '回答。', chunks: 2 })
  }
})
try {
  const page = second.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForTimeout(900)
  console.log('after restart, bar open:', await page.locator('.margin').count())
  console.log('after restart:', JSON.stringify(await seen(page)))
  console.log(await shot(page, 'repro-margin-state-restart'))
} finally {
  await second.close().catch(() => undefined)
}
