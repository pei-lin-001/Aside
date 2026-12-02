import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings, writeProject, projectRow, makeProjectFolder } from './fixtures.mjs'
import { ask, launchApp, railRow, switchTo, waitForIdle, waitForReply } from './harness.mjs'

/**
 * The user-reported bug: an answer died when the conversation it was streaming
 * into left the screen. The run belongs to its own conversation, so switching
 * away must not stop it, and coming back must show every token that arrived
 * meanwhile.
 */

const SLOW = { text: '第一段。\n\n第二段。\n\n第三段。\n\n结束。', chunks: 8, delay: 550 }

test('慢速生成在切换对话后继续，切回来是完整的', async (t) => {
  const app = await launchApp({
    label: 'switch',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '甲对话' }))
      await writeSession(userData, makeSession({ id: 'conv-b', title: '乙对话' }))
      return undefined
    }
  })
  t.after(() => app.close())
  const page = app.page

  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    // The remembered conversation is whichever the app chose; make sure it is A.
    await switchTo(page, 'conv-a')
    app.fake.plan(SLOW)
    await ask(page, '甲的问题')
    // The stream is under way: the caret is on screen and the rail row says so.
    await waitForReply(page)
    await railRow(page, 'conv-a').locator('.spinner').waitFor({ timeout: 5000 })

    await switchTo(page, 'conv-b')
    // A is off-screen and still working: the rail keeps its busy mark.
    await railRow(page, 'conv-a').locator('.spinner').waitFor({ timeout: 3000 })
    // The stream finishes while B is on screen. The run's own end is what the
    // row's busy mark reports — not a guess at how long the fake stream takes.
    await railRow(page, 'conv-a')
      .locator('.spinner')
      .waitFor({ state: 'detached', timeout: 30000 })
    assert.equal(await page.locator('.msg-reply .caret').count(), 0, 'B was never asked anything')

    await switchTo(page, 'conv-a')
    await waitForIdle(page)
    const answer = await page.locator('.msg-reply .prose').last().innerText()
    assert.match(answer, /第一段/, '答案的第一段还在')
    assert.match(answer, /结束/, '答案的最后一段也到了')
    // The stream was not restarted: one question, one answer, one request.
    assert.equal(app.fake.turns().length, 1)
  } catch (error) {
    console.log(await app.screenshot('switch-fail'))
    throw error
  }
})

test('项目对话与普通对话之间切换，生成同样继续', async (t) => {
  const folder = await makeProjectFolder('switch-project')
  const app = await launchApp({
    label: 'switch-project',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(userData, makeSession({ id: 'proj-a', title: '项目对话', projectId: 'p1' }))
      await writeSession(userData, makeSession({ id: 'plain-b', title: '普通对话' }))
      return undefined
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'proj-a')
    app.fake.plan(SLOW)
    await ask(page, '项目里的问题')
    await waitForReply(page)

    await switchTo(page, 'plain-b')
    await railRow(page, 'proj-a').locator('.spinner').waitFor({ timeout: 3000 })
    // The run ends on its own while the other conversation is on screen; the
    // rail row's mark is the state, so wait for it instead of for a duration.
    await railRow(page, 'proj-a')
      .locator('.spinner')
      .waitFor({ state: 'detached', timeout: 30000 })
    await switchTo(page, 'proj-a')
    await waitForIdle(page)
    const answer = await page.locator('.msg-reply .prose').last().innerText()
    assert.match(answer, /结束/)
  } catch (error) {
    console.log(await app.screenshot('switch-project-fail'))
    throw error
  }
})

test('两个对话同时生成，各自完成；停止一个不影响另一个', async (t) => {
  const app = await launchApp({
    label: 'two',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-1', title: '一号' }))
      await writeSession(userData, makeSession({ id: 'conv-2', title: '二号' }))
      return undefined
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'conv-1')
    app.fake.plan({ text: '一号的长答案。'.repeat(20), chunks: 10, delay: 400 })
    await ask(page, '一号的问题')
    await waitForReply(page)

    // The second conversation starts its own stream while the first still runs.
    await switchTo(page, 'conv-2')
    app.fake.plan({ text: '二号的短答案。', chunks: 3, delay: 50 })
    await ask(page, '二号的问题')
    await waitForReply(page)
    // Both rows are busy at the same time.
    await railRow(page, 'conv-1').locator('.spinner').waitFor({ timeout: 3000 })
    await railRow(page, 'conv-2').locator('.spinner').waitFor({ timeout: 3000 })

    // Stopping 二号 leaves 一号's request alone.
    await page.locator('.send-stop').click()
    // 二号 being stopped is the row's busy mark going away; 一号's stream is the
    // state that must survive it, and the assertions below read both.
    await railRow(page, 'conv-2')
      .locator('.spinner')
      .waitFor({ state: 'detached', timeout: 10000 })
    assert.equal(await railRow(page, 'conv-1').locator('.spinner').count(), 1, '一号仍在生成')
    assert.equal(await railRow(page, 'conv-2').locator('.spinner').count(), 0, '二号已停')

    await switchTo(page, 'conv-1')
    await waitForIdle(page, 30000)
    const answer = await page.locator('.msg-reply .prose').last().innerText()
    assert.ok(answer.length > 100, `一号的回答完整（${answer.length} 字）`)

    await switchTo(page, 'conv-2')
    await waitForIdle(page)
    // A stopped answer keeps what had arrived and says nothing more.
    assert.ok(await page.locator('.msg-reply').last().innerText(), '二号留有已到的内容或停止标记')
  } catch (error) {
    console.log(await app.screenshot('two-fail'))
    throw error
  }
})
