import { settingsFor, writeSettings, writeSession, makeSession } from '../fixtures.mjs'
import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 4: keep a passage of an answer in a note, find it, and follow its link
 * back to the answer.
 */
await story(
  'notes',
  {
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-note', title: '笔记测试' }))
      fake.default({
        text: '特征向量是被线性变换保持方向的那个向量。\n\n特征值就是它在那个方向上被拉伸的倍数。',
        chunks: 5,
        delay: 10
      })
    }
  },
  async (app) => {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-item[data-session-id="conv-note"] .rail-open').click()
    await page.waitForTimeout(500)
    const box = page.locator('.composer-page textarea.composer-input')
    await box.click()
    await box.fill('什么是特征向量？')
    await box.press('Enter')
    await page.waitForFunction(
      () => !document.querySelector('.caret') && !document.querySelector('.send-stop'),
      undefined,
      { timeout: 30000 }
    )
    await page.waitForTimeout(400)

    // Select the second sentence of the answer and keep it in a note.
    const reply = page.locator('.page .msg-reply .prose').last()
    const para = reply.locator('p').last()
    const pbox = await para.boundingBox()
    await page.mouse.move(pbox.x + 4, pbox.y + pbox.height / 2)
    await page.mouse.down()
    await page.mouse.move(pbox.x + pbox.width - 8, pbox.y + pbox.height / 2, { steps: 14 })
    await page.mouse.up()
    await page.waitForTimeout(600)
    console.log('selection:', JSON.stringify(await page.evaluate(() => window.getSelection()?.toString())))
    console.log('pick chip:', await page.locator('.pick-acts button').allInnerTexts())
    console.log(await shot(page, '04a-selected'))
    const keep = page.locator('.pick-acts button', { hasText: '存入笔记' })
    console.log('keep button count:', await keep.count())
    if (await keep.count()) await keep.click()
    await page.waitForTimeout(1200)
    console.log('after keep notice:', JSON.stringify((await seen(page)).notice))
    console.log(await shot(page, '04b-kept'))

    // Find the note: the floating pen at the bottom right.
    const pen = page.locator('.note-launch')
    console.log('pen box:', await pen.boundingBox())
    await pen.click()
    await page.waitForTimeout(700)
    console.log('STEP 3 notebook:', JSON.stringify(await seen(page)))
    console.log(await shot(page, '04c-notebook'))
    console.log('note rows:', JSON.stringify(await page.locator('.note-row').allInnerTexts()))

    // Open it.
    if (await page.locator('.note-row').count()) {
      await page.locator('.note-row').first().click()
      await page.waitForTimeout(800)
      console.log('STEP 4 note open:', JSON.stringify(await seen(page)))
      console.log(await shot(page, '04d-note-open'))
      // The excerpt carries a link line: what does it read as?
      console.log(
        'NOTE BODY:',
        JSON.stringify(await page.locator('.note-panel .cm-content').innerText().catch(() => 'n/a'))
      )
      console.log(await shot(page, '04e-note-body'))
      // Try to click the link back to the answer. In the live preview it is a
      // rendered link; select its text and click.
      const link = page.locator('.note-panel .cm-content a').first()
      console.log('rendered links:', await page.locator('.note-panel .cm-content a').count())
      if (await link.count()) {
        console.log('link text:', JSON.stringify(await link.innerText()), 'href:', await link.getAttribute('data-href'))
        await link.click({ timeout: 5000 }).catch((error) => console.log('link click failed:', error.message.split('\n')[0]))
        await page.waitForTimeout(900)
        console.log('STEP 5 after link:', JSON.stringify(await seen(page)))
        console.log(await shot(page, '04f-after-link'))
        console.log('jump wash?', await page.evaluate(() => Boolean(window.CSS?.highlights?.get('jump-wash'))))
      }
    }
    console.log(consoleTail(app, 8))
  }
)
