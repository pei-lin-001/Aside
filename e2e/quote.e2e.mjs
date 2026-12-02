import assert from 'node:assert/strict'
import test from 'node:test'
import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { hasJumpWash, launchApp, settled, switchTo, waitForIdle } from './harness.mjs'

/**
 * Quoting a passage of a project file into the conversation.
 *
 * The chain is long and every link is invisible: the drag has to resolve to a
 * file offset, the chip has to carry the markdown of the selection, the composer
 * has to hold it as one collapsed row, the send has to put the path, the lines
 * and the passage on the wire, and a later click on that quote has to land the
 * file view on the same lines — washed, and only briefly.
 */

const MARK = '$$ Q(x) = x^{\\mathsf T} A x $$'

async function boot(t) {
  const folder = await makeProjectFolder('quote')
  const app = await launchApp({
    label: 'quote',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(userData, makeSession({ id: 'proj-1', title: '项目对话', projectId: 'p1' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await switchTo(page, 'proj-1')
  // Open the file through the rail's browser, as a reader would.
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head .file-name', { timeout: 5000 })
  // The right column is still widening into its place; a drag measured now would
  // be aimed at where the page is about to stop being.
  await settled(page)
  return { app, page, folder }
}

/** Drags across the paragraph that holds the display formula. */
async function selectParagraph(page) {
  const paragraph = page.locator('.file-scroll .prose p', { hasText: '二次型' }).last()
  return paragraph
}

test('引用一段带公式的正文：折叠行、展开、发送、点回文件', async (t) => {
  const { app, page, folder } = await boot(t)
  try {
    // Quote the display formula's paragraph, which is where the math lives.
    const block = page.locator('.file-scroll .katex-display').first()
    const blockBox = await block.boundingBox()
    assert.ok(blockBox, '公式块已渲染')
    await page.mouse.move(blockBox.x + 2, blockBox.y + blockBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(blockBox.x + blockBox.width - 2, blockBox.y + blockBox.height / 2, { steps: 10 })
    await page.mouse.up()

    const chip = page.locator('.quote-pick')
    await chip.waitFor({ timeout: 5000 })
    await chip.click()

    // While a file is open the conversation is the right column, so the quote
    // lands in that composer. Closing the file puts the same conversation — and
    // the same draft — back in the middle column.
    await page.locator('.file-head .close').click()
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 5000 })

    // One collapsed row in the composer, showing where it came from.
    const tray = page.locator('.composer-page .quote-tray .quote-chip')
    await tray.first().waitFor({ timeout: 5000 })
    assert.equal(await tray.count(), 1, '引用托盘里只有一行')
    assert.equal(
      await page.locator('.composer-page .quote-chip.is-open').count(),
      0,
      '新加的引用是折叠的'
    )
    const collapsed = await tray.first().innerText()
    assert.match(collapsed, /notes\.md/, '折叠行给出文件路径')
    assert.match(collapsed, /L\d+/, '折叠行给出位置')
    // Nothing of the passage itself is visible while collapsed.
    assert.equal(await page.locator('.composer-page .quote-body').count(), 0)

    // Clicking the row expands it, and the passage is the file's own markdown.
    await tray.first().locator('.quote-summary').click()
    const body = page.locator('.composer-page .quote-body')
    await body.waitFor({ timeout: 3000 })
    // The passage is the file's own markdown, so the formula is rendered as a
    // formula rather than as the raw TeX a collapsed row summarises.
    assert.equal(await body.locator('.katex-display').count() > 0, true, '展开后按 markdown 渲染公式')

    // Send it: the model must receive the path, the place and the passage.
    app.fake.default({ text: '收到。', chunks: 2, delay: 0 })
    await page.locator('.composer-page textarea.composer-input').fill('这段怎么理解')
    await page.locator('.composer-page .send').click()
    await waitForIdle(page)

    const sent = app.fake.turns().at(-1)
    assert.ok(sent, '模型收到了一次请求')
    const user = sent.body.messages.filter((message) => message.role === 'user').at(-1)
    const content = typeof user.content === 'string' ? user.content : JSON.stringify(user.content)
    assert.match(content, /notes\.md/, '请求里有文件路径')
    assert.match(content, /L\d+/, '请求里有位置')
    assert.match(content, /operatorname\{tr\}|sum_i/, '请求里有那段正文')

    // The quote above the sent question is a door back into the file.
    const jump = page.locator('.msg-ask .msg-quote .quote-jump').last()
    await jump.waitFor({ timeout: 5000 })
    assert.match(await jump.innerText(), /notes\.md/)

    await jump.click()
    await page.waitForSelector('.file-head .file-name', { timeout: 5000 })

    // The wash marks where it landed, and clears itself.
    await page.waitForFunction(() => Boolean(window.CSS?.highlights?.get('jump-wash')), undefined, {
      timeout: 4000
    })
    assert.equal(await hasJumpWash(page), true)
    // 1.2 s at full strength plus a 0.8 s fade: gone by 2.5 s. The end of the
    // fade is the fact and the design's 2.5 s is the promise, so the wait's own
    // timeout is that window rather than a sleep that hopes it was enough.
    await page.waitForFunction(
      () => !window.CSS?.highlights?.get('jump-wash') && !document.querySelector('.jump-wash-layer'),
      undefined,
      { timeout: 2500 }
    )
    assert.equal(await hasJumpWash(page), false, '2.5 秒之后高亮已经退掉')
    assert.equal(await page.locator('.jump-wash-layer').count(), 0, '覆盖层也一起清掉了')

    // The file was scrolled to the passage, not left at its top.
    const seen = await page.evaluate(() => {
      const sheet = document.querySelector('.file-scroll')
      const math = document.querySelector('.file-scroll .katex-display')
      if (!sheet || !math) return null
      const box = math.getBoundingClientRect()
      const view = sheet.getBoundingClientRect()
      return { top: box.top - view.top, height: view.height }
    })
    assert.ok(seen, '公式块仍在页面上')
    assert.ok(
      seen.top > -20 && seen.top < seen.height,
      `公式落在视野里（top=${Math.round(seen.top)}）`
    )
  } catch (error) {
    console.log(await app.screenshot('quote-fail'))
    throw error
  }
})
