import { settingsFor, writeSettings } from '../fixtures.mjs'
import { story, shot } from './lib.mjs'

/**
 * Repro: pressing 新对话 twice quickly makes two empty conversations.
 *
 * The second press is the same request as the first (the reader is now in an
 * empty conversation), but it creates another one instead of doing nothing.
 */
await story(
  'repro-new-chat-twice',
  {
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      fake.default({ text: '回答。', chunks: 2 })
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    const newChat = page.locator('.rail-new, button[aria-label="新对话"]').first()
    await newChat.click()
    await page.waitForTimeout(350)
    await newChat.click()
    await page.waitForTimeout(900)
    const rows = await page.locator('.rail-item[data-session-id]').allInnerTexts()
    console.log('rail rows:', rows.length, JSON.stringify(rows))
    console.log(
      'sessions on disk:',
      await page.evaluate(async () => (await window.api.listSessions()).length)
    )
    console.log(await shot(page, 'repro-new-chat-twice'))
  }
)
