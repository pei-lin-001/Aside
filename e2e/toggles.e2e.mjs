import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, gone, launchApp, pressElsewhere, waitForIdle } from './harness.mjs'

/**
 * Every transient surface has one contract: the trigger toggles, a press
 * elsewhere closes, Escape closes and returns the keyboard, and opening one
 * closes the other. The reader met a toggle that would not close — a
 * pointerdown closed it and the click that followed reopened it — so the whole
 * contract is exercised here on the two surfaces that share the dismiss hook.
 */

const ANSWER = '一段回答，用来让右栏有东西可显示。'

async function boot(t) {
  const app = await launchApp({
    label: 'toggle',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-t', title: '开关测试' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  // The right column (and with it the branch-tree button) only exists beside a
  // file or an aside. A fork is the shortest way there for a reader, so the
  // scenario takes the same road: select a passage, click 分支.
  const paragraph = page.locator('.msg-reply .prose p').first()
  const box = await paragraph.boundingBox()
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  await page.locator('.fork-pick').click()
  await page.waitForSelector('.tree-btn', { timeout: 5000 })
  return { app, page }
}

const TREE = '.tree-btn'
const TREE_PANEL = '.thread-tree'
const MODEL = '.composer-page .select-button[aria-label="这次回答使用哪个模型"]'
const MODEL_POP = '.composer-page .select-pop'

const expanded = (page, selector) => page.$eval(selector, (node) => node.getAttribute('aria-expanded') === 'true')

test('分支树按钮：点开、再点关闭', async (t) => {
  const { app, page } = await boot(t)
  try {
    await page.locator(TREE).click()
    await page.waitForSelector(TREE_PANEL, { timeout: 3000 })
    assert.equal(await expanded(page, TREE), true)
    await page.locator(TREE).click()
    // Collapsed is a state the button reports at once; the panel itself then
    // plays its exit and unmounts when it is done.
    await gone(page, TREE_PANEL)
    assert.equal(await expanded(page, TREE), false)
  } catch (error) {
    console.log(await app.screenshot('toggle-tree-fail'))
    throw error
  }
})

test('模型选择：点开、再点关闭', async (t) => {
  const { page } = await boot(t)
  await page.locator(MODEL).click()
  await page.waitForSelector(MODEL_POP, { timeout: 3000 })
  assert.equal(await expanded(page, MODEL), true)
  await page.locator(MODEL).click()
  await gone(page, MODEL_POP)
  assert.equal(await expanded(page, MODEL), false)
})

test('在别处按下：两个都会关闭', async (t) => {
  const { page } = await boot(t)
  await page.locator(TREE).click()
  await page.waitForSelector(TREE_PANEL, { timeout: 3000 })
  await pressElsewhere(page)
  await page.waitForSelector(TREE_PANEL, { state: 'detached', timeout: 3000 })

  await page.locator(MODEL).click()
  await page.waitForSelector(MODEL_POP, { timeout: 3000 })
  await pressElsewhere(page)
  await page.waitForSelector(MODEL_POP, { state: 'detached', timeout: 3000 })
})

test('Esc 关闭并把焦点还给触发按钮', async (t) => {
  const { page } = await boot(t)
  await page.locator(TREE).click()
  await page.waitForSelector(TREE_PANEL, { timeout: 3000 })
  await page.keyboard.press('Escape')
  await page.waitForSelector(TREE_PANEL, { state: 'detached', timeout: 3000 })
  assert.equal(
    await page.evaluate(() => document.activeElement?.classList.contains('tree-btn')),
    true,
    'Esc 之后键盘回到分支按钮'
  )

  await page.locator(MODEL).click()
  await page.waitForSelector(MODEL_POP, { timeout: 3000 })
  await page.keyboard.press('Escape')
  await gone(page, MODEL_POP)
  assert.equal(
    await page.evaluate(() => document.activeElement?.classList.contains('select-button')),
    true,
    'Esc 之后键盘回到选择按钮'
  )
})

test('打开一个会关掉另一个', async (t) => {
  const { page } = await boot(t)
  await page.locator(TREE).click()
  await page.waitForSelector(TREE_PANEL, { timeout: 3000 })
  await page.locator(MODEL).click()
  await page.waitForSelector(MODEL_POP, { timeout: 3000 })
  // The tree is closing, not closed: one transient surface at a time means the
  // one underneath has started to leave, so its state is already off.
  assert.equal(await expanded(page, TREE), false, '打开模型选择时分支树已收起')
  await gone(page, TREE_PANEL)

  await page.locator(TREE).click()
  await page.waitForSelector(TREE_PANEL, { timeout: 3000 })
  assert.equal(await expanded(page, MODEL), false, '反过来也一样')
  await gone(page, MODEL_POP)
})
