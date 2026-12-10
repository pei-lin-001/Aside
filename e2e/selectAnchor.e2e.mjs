import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, frames, gone, launchApp, switchTo, waitForIdle } from './harness.mjs'

/**
 * A select's popup opens against its own button wherever the button is. The
 * empty conversation lifts its composer with a transform, which moves the box a
 * fixed popup is positioned against: the model list once landed at the foot of
 * the window, far from the 主思考 button it belongs to.
 */

const MODEL = '.composer-page .select-button[aria-label="这次回答使用哪个模型"]'
const POP = '.composer-page .select-pop'

const rect = (page, selector) =>
  page.$eval(selector, (node) => {
    const r = node.getBoundingClientRect()
    return { left: r.left, top: r.top, bottom: r.bottom }
  })

/** Opens the model list, waits for it to settle, and measures both boxes. */
async function openAndMeasure(page) {
  await page.locator(MODEL).click()
  await page.waitForSelector(POP, { timeout: 3000 })
  // The popup scales out of the button; measure it once it has arrived.
  await page.waitForFunction(
    (selector) => {
      const node = document.querySelector(selector)
      if (!node) return false
      const style = getComputedStyle(node)
      return Number(style.opacity) === 1 && (style.scale === 'none' || style.scale === '1')
    },
    POP,
    { timeout: 3000 }
  )
  await frames(page, 2)
  const button = await rect(page, MODEL)
  const pop = await rect(page, POP)
  await page.keyboard.press('Escape')
  await gone(page, POP)
  return { button, pop }
}

function assertBeside({ button, pop }, where) {
  assert.ok(Math.abs(pop.left - button.left) <= 2, `${where}：弹层左边 ${pop.left}，按钮左边 ${button.left}`)
  const below = Math.abs(pop.top - (button.bottom + 4)) <= 2
  const above = Math.abs(pop.bottom - (button.top - 4)) <= 2
  assert.ok(
    below || above,
    `${where}：弹层 ${pop.top}–${pop.bottom} 没贴着按钮 ${button.top}–${button.bottom}`
  )
}

test('模型列表贴着按钮：空对话抬起的输入框，和回到底部之后', { timeout: 90_000 }, async (t) => {
  const app = await launchApp({
    label: 'select-anchor',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-empty', title: '' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await switchTo(page, 'conv-empty')
  await page.waitForSelector('.composer-page.is-empty', { timeout: 5000 })
  await frames(page, 4)
  const lifted = await page.$eval('.composer-page', (node) => getComputedStyle(node).transform)
  assert.notEqual(lifted, 'none', '空对话的输入框应当是抬起来的')

  assertBeside(await openAndMeasure(page), '空对话')

  app.fake.default({ text: '好。', chunks: 1, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.composer-page')).transform === 'none',
    undefined,
    { timeout: 5000 }
  )
  assertBeside(await openAndMeasure(page), '有回答之后')
})
