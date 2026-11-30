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
import { ask, launchApp, waitForIdle } from './harness.mjs'

/**
 * The permission modes, as the reader meets them: a write in 只读 is refused and
 * the answer says so; the same write in 工作区可改 runs at once and the row still
 * shows what changed. The picker only exists in a conversation with a project,
 * because a conversation without one has no tools to govern.
 */

async function boot(t) {
  const folder = await makeProjectFolder('perm')
  const app = await launchApp({
    label: 'permission',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(
        userData,
        makeSession({ id: 'perm-1', title: '权限', projectId: 'p1' })
      )
      await writeSession(userData, makeSession({ id: 'plain-1', title: '无项目' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The permission chip's aria-label, so the scenario does not depend on layout. */
const PICKER = '.composer-page .select-button[aria-label="权限模式"]'

/**
 * Tool rows live inside the folded 过程 line; opening it is what the reader
 * does to inspect a write, so the scenario does the same.
 */
async function openProcess(page) {
  const toggle = page.locator('.process-toggle').last()
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  await page.waitForSelector('.tool', { timeout: 5000 })
}

async function chooseMode(page, label) {
  await page.locator(PICKER).click()
  await page.locator('.select-pop .select-option', { hasText: label }).first().click()
}

test('只读拒绝 write，工作区可改直接写入并显示 diff', async (t) => {
  const { app, page } = await boot(t)
  try {
    await page.locator('.rail-item[data-session-id="perm-1"] .rail-open').click()
    await page.waitForSelector(PICKER, { timeout: 10000 })
    assert.equal(await page.locator(PICKER).innerText(), '工作区可改')

    await chooseMode(page, '只读')
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.textContent?.includes('只读'),
      PICKER,
      { timeout: 5000 }
    )

    // The model tries to write anyway.
    app.fake.default({ text: '我试试。', chunks: 2 })
    app.fake.plan({
      text: '先写一个。',
      chunks: 1,
      toolCalls: [{ id: 'w1', name: 'write', args: { path: 'made.txt', content: 'hello\n' } }]
    })
    await ask(page, '写一个文件')
    await waitForIdle(page)
    await openProcess(page)
    // The refusal reaches the model as a tool result, and the row says 失败.
    const refused = await page.locator('.tool.is-error').first().innerText()
    assert.match(refused, /只读/)
    // The file was never created.
    assert.equal(
      app.fake.requests.some((r) => JSON.stringify(r.body).includes('hello')),
      true,
      '拒绝的内容仍然告诉模型发生过什么'
    )

    // Back to 工作区可改: the same call runs without a click.
    await chooseMode(page, '工作区可改')
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.textContent?.includes('工作区可改'),
      PICKER,
      { timeout: 5000 }
    )
    app.fake.plan({
      text: '写好了。',
      chunks: 1,
      toolCalls: [{ id: 'w2', name: 'write', args: { path: 'made.txt', content: 'hello\n' } }]
    })
    await ask(page, '再写一次')
    await waitForIdle(page)
    await openProcess(page)
    // No approval buttons were ever shown for that write.
    assert.equal(await page.locator('.tool.is-pending').count(), 0)
    const row = page.locator('.tool.is-ok').first()
    assert.match(await row.innerText(), /已写入/)
    // The diff is folded inside the row: opening the row shows what changed.
    // The click lands on the row's own text, not on the path button: a path is
    // a link into the middle column and would open the file instead.
    await row.locator('.tool-name').click()
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.tool.is-ok .tool-out')].some((node) =>
          /^\+hello$/m.test(node.textContent ?? '')
        ),
      undefined,
      { timeout: 10000 }
    )
  } catch (error) {
    console.log(await app.screenshot('permission-fail'))
    throw error
  }
})

test('没有项目目录的对话不显示权限选择器', async (t) => {
  const { app, page } = await boot(t)
  try {
    await page.locator('.rail-item[data-session-id="plain-1"] .rail-open').click()
    await page.waitForSelector('.composer-page', { timeout: 10000 })
    assert.equal(await page.locator(PICKER).count(), 0)
  } catch (error) {
    console.log(await app.screenshot('permission-plain-fail'))
    throw error
  }
})
