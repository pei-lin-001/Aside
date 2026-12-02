import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp, railRow, switchTo } from './harness.mjs'

/**
 * Deleting asks only when something would be lost. An empty conversation is one
 * row and a title; one with a message is the reader's work, and the question
 * names it.
 */

const WITH_MESSAGE = {
  u1: { id: 'u1', role: 'user', content: '一段值得留下的问题', createdAt: 1 },
  a1: { id: 'a1', role: 'assistant', content: '一段值得留下的回答', createdAt: 2 }
}

async function boot(t) {
  const app = await launchApp({
    label: 'delete',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'empty-1', title: '空对话' }))
      await writeSession(
        userData,
        makeSession({
          id: 'full-1',
          title: '有内容的对话',
          nodes: WITH_MESSAGE,
          nodeIds: ['u1', 'a1']
        })
      )
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

test('删除空对话不问，直接删掉', async (t) => {
  const { app, page } = await boot(t)
  try {
    // The row is hovered first, as a reader does: its delete disc is not drawn
    // (and takes no click) until the row is looked at.
    await railRow(page, 'empty-1').hover()
    await railRow(page, 'empty-1').locator('.rail-del').click()
    // No question appears at any point.
    await page.waitForFunction(
      () => !document.querySelector('[data-session-id="empty-1"]'),
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await page.locator('.confirm').count(), 0, '没有出现确认框')
  } catch (error) {
    console.log(await app.screenshot('delete-empty-fail'))
    throw error
  }
})

test('删除有消息的对话要先确认，取消则保留', async (t) => {
  const { app, page } = await boot(t)
  try {
    await switchTo(page, 'full-1')
    await railRow(page, 'full-1').hover()
    await railRow(page, 'full-1').locator('.rail-del').click()
    await page.waitForSelector('.confirm', { timeout: 5000 })
    const text = await page.locator('.confirm').innerText()
    assert.match(text, /有内容的对话/, '确认框点名是哪一场对话')
    assert.match(text, /删除/, '有一个明确的删除按钮')

    // 取消 keeps the conversation.
    await page.locator('.confirm button', { hasText: '取消' }).click()
    await page.waitForSelector('.confirm', { state: 'detached', timeout: 3000 })
    assert.equal(await railRow(page, 'full-1').count(), 1, '取消后对话还在')

    // Confirming removes it, and the empty neighbour is untouched.
    await railRow(page, 'full-1').hover()
    await railRow(page, 'full-1').locator('.rail-del').click()
    await page.waitForSelector('.confirm', { timeout: 5000 })
    await page.locator('.confirm button', { hasText: '删除' }).click()
    await page.waitForFunction(
      () => !document.querySelector('[data-session-id="full-1"]'),
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await railRow(page, 'empty-1').count(), 1, '另一场对话不受影响')
  } catch (error) {
    console.log(await app.screenshot('delete-full-fail'))
    throw error
  }
})
