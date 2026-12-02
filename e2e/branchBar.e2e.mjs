import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, railRow, settle, settled, switchTo, waitForIdle, waitForReply } from './harness.mjs'

/**
 * The branch bar, opened without a branch being picked.
 *
 * The reader's report was one sentence: there was no way to open the right
 * column unless a branch already existed and was picked. These scenarios are
 * the three ways in and out, plus the two things that must survive being done
 * mid-flow.
 *
 * Nothing here needs a real model: the fake answers the same sentence twice.
 */

const ANSWER = '因为监督只通过估计结果的再退化完成。'

async function boot(t, label) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '分支栏 A' }))
      await writeSession(userData, makeSession({ id: 'conv-b', title: '分支栏 B' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The page header's branch bar toggle. */
const barToggle = (page) => page.locator('.branch-bar-toggle')
/** The bar's list rows (a row per branch, never the conversation). */
const listRows = (page) => page.locator('.branch-list .branch-row')
/** The answer's own fork action: the chip under it, or its action row. */
const forkAction = (page) => page.locator('.msg-reply .fork-glyph').last()

/** Opens the bar from the page and waits for whichever layer it shows. */
async function openBar(page) {
  await barToggle(page).click()
  await page.waitForSelector('.margin', { timeout: 5000 })
  await settled(page)
}

/** The branch column's own composer, which is not the page's. */
async function askBranch(page, text) {
  const box = page.locator('.margin .composer-margin textarea.composer-input')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('.margin .composer-margin textarea.composer-input')?.value === '',
    undefined,
    { timeout: 5000 }
  )
}

test('无分支时打开：只有新分支，按下后进到那条分支并开始打字', async (t) => {
  const { app, page } = await boot(t, 'bar-empty')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '盲设定下监督为什么够？')
    await waitForIdle(page)

    // Nothing forked yet: the list layer is up, and it says so with the one
    // action there is.
    await openBar(page)
    assert.equal(await page.locator('.branch-list').count(), 1, '打开的是列表层')
    assert.equal(await listRows(page).count(), 0, '还没有分支')
    assert.equal(await page.locator('.branch-empty').innerText(), '暂无')

    // New branch: same door as the answer's own fork action.
    await page.locator('.branch-new').click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    assert.equal(await page.locator('.branch-list').count(), 0, '开分支后离开列表')
    await askBranch(page, '那核为什么要归一化？')
    await waitForIdle(page)

    // Back to the list: the branch asked a moment ago is its one row.
    await page.locator('.margin .branch-back').click()
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    const rows = listRows(page)
    assert.equal(await rows.count(), 1)
    assert.equal((await rows.first().innerText()).includes('1 轮'), true, '轮数按这条分支自己数')
    assert.equal((await rows.first().innerText()).includes('刚刚'), true)
  } finally {
    await app.close()
  }
})

test('有分支时打开：列表 → 进入分支 → 返回列表', async (t) => {
  const { app, page } = await boot(t, 'bar-list')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // One branch from the answer's own fork action, one from the bar's
    // 「新分支」: the two doors have to land in the same list.
    await forkAction(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await askBranch(page, '第一条分支')
    await waitForIdle(page)
    await page.locator('.margin .close').click()
    await page.waitForSelector('.margin', { state: 'detached', timeout: 8000 })
    await openBar(page)
    await page.locator('.branch-new').click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await askBranch(page, '第二条分支')
    await waitForIdle(page)
    await page.locator('.margin .close').click()
    await page.waitForSelector('.margin', { state: 'detached', timeout: 8000 })

    await openBar(page)
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    const rows = listRows(page)
    assert.equal(await rows.count(), 2, '两条分支都在')

    // One group, because both hung off the same answer.
    assert.equal(await page.locator('.branch-group').count(), 1)

    // Enter the older one, then step back out to the list.
    const label = await rows.last().innerText()
    await rows.last().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    assert.equal(await page.locator('.branch-list').count(), 0, '进入分支后不再是列表')
    const crumbs = await page.locator('.margin .crumbs').innerText()
    assert.ok(crumbs.includes('主对话'), '面包屑仍然说清位置')

    await page.locator('.margin .branch-back').click()
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    assert.equal(await listRows(page).count(), 2)
    assert.ok(label.length > 0)
  } finally {
    await app.close()
  }
})

test('快捷键开关分支栏，Esc 只在键盘在栏里时收起', async (t) => {
  const { app, page } = await boot(t, 'bar-keys')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // The page has the focus, not the column.
    await page.locator('.page').click({ position: { x: 20, y: 20 } })

    const shortcut = process.platform === 'darwin' ? 'Meta+Shift+B' : 'Control+Shift+B'
    await page.keyboard.press(shortcut)
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    assert.equal(await barToggle(page).getAttribute('aria-expanded'), 'true')

    // The same key closes it.
    await page.keyboard.press(shortcut)
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })
    assert.equal(await barToggle(page).getAttribute('aria-expanded'), 'false')

    // A stray Escape in the page does not fold the column the reader opened.
    await page.keyboard.press(shortcut)
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    await page.keyboard.press('Escape')
    // Nothing is supposed to happen, so there is no state to wait for but the
    // page's own: `settle` returns once the column's exit (were Escape to fold
    // it) and every other motion have finished, and the count below then says
    // whether it stayed.
    await settle(page)
    assert.equal(await page.locator('.margin').count(), 1, '页面里的 Esc 不关分支栏')

    // Inside the column it does.
    await page.locator('.branch-list').click({ position: { x: 12, y: 60 } })
    await page.keyboard.press('Escape')
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })
  } finally {
    await app.close()
  }
})

test('切换对话时保持打开，显示新对话的列表', async (t) => {
  const { app, page } = await boot(t, 'bar-switch')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, 'A 的问题')
    await waitForIdle(page)
    await forkAction(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await askBranch(page, 'A 的分支')
    await waitForIdle(page)

    // Back to the list, then to the other conversation.
    await page.locator('.margin .branch-back').click()
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    assert.equal(await listRows(page).count(), 1)

    await switchTo(page, 'conv-b')
    // The column stays open on the new conversation's list; the rail row is
    // active before the list is drawn, so the list is what to wait for.
    await settle(page)
    assert.equal(await page.locator('.margin').count(), 1, '切对话后栏还开着')
    assert.equal(await page.locator('.branch-list').count(), 1, '显示的是新对话的列表')
    assert.equal(await listRows(page).count(), 0, '新对话还没有分支')
    assert.equal(await page.locator('.branch-new').isDisabled(), true, '没有回答时不能开分支')

    // Back to A: its list is still there.
    await switchTo(page, 'conv-a')
    await settle(page)
    assert.equal(await listRows(page).count(), 1)
  } finally {
    await app.close()
  }
})

test('流式输出中关掉再打开：分支还在列表里，回答继续写进同一条', async (t) => {
  const { app, page } = await boot(t, 'bar-mid-stream')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // A slow branch, closed mid-stream and reopened from the page.
    app.fake.default({ text: '很慢的一段回答，用来在流式输出中途关掉栏。', chunks: 12, delay: 400 })
    await forkAction(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await askBranch(page, '慢的分支')
    await waitForReply(page)

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+B' : 'Control+Shift+B')
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })
    // The run belongs to its thread, not to the column: with the column closed
    // the conversation's rail row still carries the busy mark, and it keeps
    // carrying it until the answer is done.
    await railRow(page, 'conv-a').locator('.spinner').waitFor({ timeout: 10000 })
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+B' : 'Control+Shift+B')
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    const rows = listRows(page)
    assert.equal(await rows.count(), 1, '中途关掉的分支仍在列表里')
    // The row's own spinner says it is still answering.
    await page.waitForSelector('.branch-row .spinner', { timeout: 10000 })

    await rows.first().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await waitForIdle(page, 30000)
    const text = await page.locator('.margin .msg-reply .prose').last().innerText()
    assert.ok(text.includes('用来在流式输出中途关掉栏'), '回答写完了，没有因为关栏中断')
  } finally {
    await app.close()
  }
})

test('删掉当前分支：栏回到列表，那个分支不在了', async (t) => {
  const { app, page } = await boot(t, 'bar-delete')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)
    await forkAction(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await askBranch(page, '要被删掉的分支')
    await waitForIdle(page)

    // Delete it from the branch tree (the list every branch appears in).
    await page.locator('.margin .tree-btn').click()
    await page.waitForSelector('.thread-tree', { timeout: 5000 })
    await page.locator('.thread-tree .thread-tree-del').first().click()
    await page.waitForSelector('.scrim-confirm', { timeout: 5000 })
    await page.locator('.scrim-confirm .btn-danger').click()
    await page.waitForSelector('.thread-tree', { state: 'detached', timeout: 5000 })

    // The column is still open, on the list, with nothing left to show.
    assert.equal(await page.locator('.margin').count(), 1, '删掉分支后栏还开着')
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    assert.equal(await listRows(page).count(), 0)
  } finally {
    await app.close()
  }
})
