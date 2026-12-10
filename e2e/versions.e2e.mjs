import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { E2E_DIR, makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, switchTo, waitForIdle } from './harness.mjs'

/**
 * Answer versions, as the reader meets them:
 *
 * - a retry keeps the answer it replaces, and ‹ goes back to it;
 * - the last question can be edited and sent again, keeping the old turn;
 * - the context of the next request follows the version on screen;
 * - a fork locks the switcher and the edit, because neither may move the text
 *   its anchor points into;
 * - Esc and an empty box leave the question alone.
 */

const SHOTS = join(E2E_DIR, 'shots', 'versions')

const reply = (page) => page.locator('.msg-reply .prose').last()
const userText = (page) => page.locator('.msg-ask .ask-text').last()
const retryButton = (page) => page.locator('.msg-reply .msg-act[aria-label="重试"]').last()
const prevVersion = (page) => page.locator('.msg-reply .version-step[aria-label="上一版"]').last()
const nextVersion = (page) => page.locator('.msg-reply .version-step[aria-label="下一版"]').last()
const versionCount = (page) => page.locator('.msg-reply .version-count').last()
const editButton = (page) => page.locator('.msg-ask .msg-act[aria-label="编辑"]').last()

async function calm(page) {
  await page
    .waitForFunction(() => !document.getAnimations().some((item) => item.playState === 'running'), undefined, {
      timeout: 4000
    })
    .catch(() => undefined)
  await page.waitForTimeout(120)
}

/** A seeded conversation with the title model already done, so the plan queue
 *  belongs to the reader's turns and not to a naming request. */
async function boot(t, label, session) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, session ?? makeSession({ id: 'conv-v', title: '版本' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await switchTo(page, 'conv-v')
  return { app, page }
}

test('重试两次留下三版：‹ 回到第一版，重启后仍在 1/3', async (t) => {
  const named = { ...makeSession({ id: 'conv-v', title: '版本' }), named: true }
  const first = await boot(t, 'versions-retry', named)
  const page = first.page
  try {
    first.app.fake.default({ text: '第一版回答', chunks: 2, delay: 0 })
    await ask(page, '同一个问题')
    await waitForIdle(page)
    assert.match(await reply(page).innerText(), /第一版回答/)
    assert.equal(await versionCount(page).count(), 0, '一版时不出现翻页')

    first.app.fake.plan({ text: '第二版回答', chunks: 2, delay: 0 })
    await retryButton(page).click()
    await waitForIdle(page)
    assert.match(await reply(page).innerText(), /第二版回答/)
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '2/2',
      undefined,
      { timeout: 5000 }
    )

    first.app.fake.plan({ text: '第三版回答', chunks: 2, delay: 0 })
    await retryButton(page).click()
    await waitForIdle(page)
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '3/3',
      undefined,
      { timeout: 5000 }
    )

    await prevVersion(page).click()
    await prevVersion(page).click()
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '1/3',
      undefined,
      { timeout: 5000 }
    )
    assert.match(await reply(page).innerText(), /第一版回答/, '‹ 两次回到第一次的回答')
    await first.app.close()

    const second = await launchApp({ label: 'versions-retry-restart', dataDir: first.app.userData })
    t.after(() => second.close())
    await second.page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(second.page, 'conv-v')
    assert.equal(await versionCount(second.page).innerText(), '1/3', '重启后仍在 1/3')
    assert.match(await reply(second.page).innerText(), /第一版回答/)
  } catch (error) {
    console.log(await first.app.screenshot('versions-retry-fail'))
    throw error
  }
})

test('改最后一条问题：新文字发出去，旧问题与旧回答成为第 1 版', async (t) => {
  const named = { ...makeSession({ id: 'conv-v', title: '版本' }), named: true }
  const { app, page } = await boot(t, 'versions-edit', named)
  try {
    app.fake.default({ text: '旧回答', chunks: 2, delay: 0 })
    await ask(page, '旧问题')
    await waitForIdle(page)

    await userText(page).hover()
    await editButton(page).click()
    const box = page.locator('.ask-edit-input')
    await box.waitFor({ timeout: 3000 })
    await box.fill('新问题')
    app.fake.default({ text: '新回答', chunks: 2, delay: 0 })
    await page.locator('.ask-edit-send').click()
    await waitForIdle(page)

    assert.match(await userText(page).innerText(), /新问题/)
    assert.match(await reply(page).innerText(), /新回答/)
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '2/2',
      undefined,
      { timeout: 5000 }
    )

    await prevVersion(page).click()
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '1/2',
      undefined,
      { timeout: 5000 }
    )
    assert.match(await userText(page).innerText(), /旧问题/, '第 1 版带回了它回答的问题')
    assert.match(await reply(page).innerText(), /旧回答/)
  } catch (error) {
    console.log(await app.screenshot('versions-edit-fail'))
    throw error
  }
})

test('切到第 1 版再发新问题：请求里是第 1 版的题目，不是第 3 版的', async (t) => {
  const named = { ...makeSession({ id: 'conv-v', title: '版本' }), named: true }
  const { app, page } = await boot(t, 'versions-context', named)
  try {
    app.fake.default({ text: '答一', chunks: 2, delay: 0 })
    await ask(page, '问题一')
    await waitForIdle(page)

    const edit = async (from, to, answer) => {
      await userText(page).hover()
      await editButton(page).click()
      const box = page.locator('.ask-edit-input')
      await box.waitFor({ timeout: 3000 })
      assert.equal(await box.inputValue(), from)
      await box.fill(to)
      app.fake.default({ text: answer, chunks: 2, delay: 0 })
      await page.locator('.ask-edit-send').click()
      await waitForIdle(page)
    }
    await edit('问题一', '问题二', '答二')
    await edit('问题二', '问题三', '答三')
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '3/3',
      undefined,
      { timeout: 5000 }
    )

    await prevVersion(page).click()
    await prevVersion(page).click()
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '1/3',
      undefined,
      { timeout: 5000 }
    )
    assert.match(await userText(page).innerText(), /问题一/)

    app.fake.default({ text: '答四', chunks: 2, delay: 0 })
    await ask(page, '问题四')
    await waitForIdle(page)

    const turn = app.fake.turns().at(-1)
    const question = turn.body.messages.filter((message) => message.role === 'user').map((message) => message.content)
    assert.ok(question.some((text) => text.includes('问题一')), '上下文带第 1 版的题目')
    assert.ok(question.some((text) => text.includes('问题四')), '新问题也在')
    assert.ok(!question.some((text) => text.includes('问题三')), '不带第 3 版的题目')
  } catch (error) {
    console.log(await app.screenshot('versions-context-fail'))
    throw error
  }
})

test('有分支的回答：翻页隐藏，编辑被拒绝', async (t) => {
  const session = makeSession({
    id: 'conv-v',
    title: '版本',
    nodes: {
      q1: { id: 'q1', role: 'user', content: '原来的问题', createdAt: 1 },
      a1: {
        id: 'a1',
        role: 'assistant',
        content: '第二版回答',
        createdAt: 3,
        versions: [
          { content: '第一版回答', createdAt: 1, question: '原来的问题' },
          { content: '第二版回答', createdAt: 3 }
        ],
        activeVersion: 1
      }
    },
    nodeIds: ['q1', 'a1']
  })
  session.named = true
  session.threads['th-fork'] = {
    id: 'th-fork',
    parentThreadId: 'th-main',
    anchor: { kind: 'node', nodeId: 'a1' },
    nodeIds: [],
    createdAt: 4
  }
  const { app, page } = await boot(t, 'versions-fork', session)
  try {
    assert.equal(await page.locator('.version-switch').count(), 0, '有分支时不显示翻页')
    // Two versions exist and only the active one is on screen.
    assert.match(await reply(page).innerText(), /第二版回答/)

    await userText(page).hover()
    await editButton(page).click()
    await page.waitForFunction(
      () => document.querySelector('.notice')?.textContent?.includes('分支'),
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await page.locator('.ask-edit').count(), 0, '拒绝后不打开输入框')
    assert.match(await userText(page).innerText(), /原来的问题/)
  } catch (error) {
    console.log(await app.screenshot('versions-fork-fail'))
    throw error
  }
})

test('Esc 取消编辑恢复原文；空文本时发送按钮不可用', async (t) => {
  const named = { ...makeSession({ id: 'conv-v', title: '版本' }), named: true }
  const { app, page } = await boot(t, 'versions-cancel', named)
  try {
    app.fake.default({ text: '回答', chunks: 2, delay: 0 })
    await ask(page, '原问题')
    await waitForIdle(page)
    assert.equal(await page.locator('.msg-ask .msg-acts').count(), 1, '问题只有一行动作')

    await userText(page).hover()
    await editButton(page).click()
    const box = page.locator('.ask-edit-input')
    await box.waitFor({ timeout: 3000 })
    await box.fill('改了一半')
    await box.press('Escape')
    await page.locator('.ask-edit').waitFor({ state: 'detached', timeout: 3000 })
    assert.match(await userText(page).innerText(), /原问题/)

    await userText(page).hover()
    await editButton(page).click()
    await box.waitFor({ timeout: 3000 })
    await box.fill('')
    const send = page.locator('.ask-edit-send')
    assert.equal(await send.isDisabled(), true, '空文本不能发送')
    await box.fill('   ')
    assert.equal(await send.isDisabled(), true, '只有空白也不能发送')
    await page.locator('.ask-edit-cancel').click()
    assert.match(await userText(page).innerText(), /原问题/)
  } catch (error) {
    console.log(await app.screenshot('versions-cancel-fail'))
    throw error
  }
})

test('截图：翻页与原地编辑，浅色和深色；翻页与动作行同高、出现时不推动布局', async (t) => {
  await mkdir(SHOTS, { recursive: true })
  const named = { ...makeSession({ id: 'conv-v', title: '版本' }), named: true }
  const first = await boot(t, 'versions-shots', named)
  const page = first.page
  const shots = []
  const take = async (app, name) => {
    await calm(app.page)
    const path = join(SHOTS, `${name}.png`)
    await app.page.screenshot({ path })
    shots.push(path)
  }
  try {
    first.app.fake.default({ text: '同一段回答，用来比较动作行的位置。', chunks: 2, delay: 0 })
    await ask(page, '截图用的问题')
    await waitForIdle(page)
    // One version: the row's box is the baseline the pager must not move.
    const before = await page.locator('.msg-reply .msg-acts').last().boundingBox()

    first.app.fake.plan({ text: '同一段回答，用来比较动作行的位置。', chunks: 2, delay: 0 })
    await retryButton(page).click()
    await waitForIdle(page)
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .version-count')?.textContent === '2/2',
      undefined,
      { timeout: 5000 }
    )
    const after = await page.locator('.msg-reply .msg-acts').last().boundingBox()
    assert.ok(Math.abs(after.y - before.y) <= 1, `动作行没有上下跳（${before.y} / ${after.y}）`)
    assert.ok(Math.abs(after.height - before.height) <= 1, '动作行高度不变')

    const copy = await page.locator('.msg-reply .msg-act[aria-label="复制"]').last().boundingBox()
    const step = await prevVersion(page).boundingBox()
    assert.ok(Math.abs(step.height - copy.height) <= 1, '翻页按钮与其它动作图标同高')
    assert.ok(Math.abs(step.y - copy.y) <= 1, '翻页按钮与其它动作图标同一行')

    await take(first, 'switcher-light')
    await userText(page).hover()
    await editButton(page).click()
    await page.locator('.ask-edit-input').waitFor({ timeout: 3000 })
    await page.locator('.ask-edit-input').fill('改过的问题，输入框随文字换行。')
    await take(first, 'editor-light')
    await page.locator('.ask-edit-cancel').click()
    await userText(page).hover()
    await take(first, 'question-actions-light')
    await first.app.close()

    const dark = settingsFor({ baseURL: 'http://127.0.0.1:9/v1' })
    dark.preferences = { theme: 'dark' }
    await writeSettings(first.app.userData, dark)
    const second = await launchApp({ label: 'versions-shots-dark', dataDir: first.app.userData })
    t.after(() => second.close())
    await second.page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(second.page, 'conv-v')
    await take(second, 'switcher-dark')
    await second.page.locator('.msg-ask .ask-text').last().hover()
    await second.page.locator('.msg-ask .msg-act[aria-label="编辑"]').last().click()
    await second.page.locator('.ask-edit-input').waitFor({ timeout: 3000 })
    await second.page.locator('.ask-edit-input').fill('改过的问题，输入框随文字换行。')
    await take(second, 'editor-dark')
  } catch (error) {
    console.log(await first.app.screenshot('versions-shots-fail'))
    throw error
  }
  for (const path of shots) console.log(path)
})
