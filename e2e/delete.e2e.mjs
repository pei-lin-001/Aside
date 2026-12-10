import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp, railRow, switchTo } from './harness.mjs'

/**
 * Deleting no longer asks: the row leaves at once and the notice's 撤销 is the
 * safety net. The conversation is the reader's work either way.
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

/** Deleting a conversation now lives one step in, under the row's 更多 menu. */
async function deleteViaMenu(page, id) {
  await railRow(page, id).hover()
  await railRow(page, id).locator('.rail-more').click()
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
}

test('删除有内容的对话不问，行退场并出现带撤销的提示', async (t) => {
  const { app, page } = await boot(t)
  try {
    await switchTo(page, 'full-1')
    await deleteViaMenu(page, 'full-1')
    await page.waitForFunction(
      () => !document.querySelector('[data-session-id="full-1"]'),
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await page.locator('.confirm').count(), 0, '没有出现确认框')
    assert.match(await page.locator('.notice-text').innerText(), /已删除「有内容的对话」/)
    assert.equal(await page.locator('.notice-action').innerText(), '撤销')
  } catch (error) {
    console.log(await app.screenshot('delete-full-fail'))
    throw error
  }
})

test('撤销把对话和它的文件带回原位置', async (t) => {
  const { app, page } = await boot(t)
  try {
    await switchTo(page, 'full-1')
    await deleteViaMenu(page, 'full-1')
    await page.waitForFunction(() => !document.querySelector('[data-session-id="full-1"]'))
    const trashed = (await readdir(join(app.userData, 'trash'))).find((name) =>
      name.startsWith('full-1.')
    )
    assert.ok(trashed, '文件在回收站里')

    await page.locator('.notice-action').click()
    await page.waitForSelector('[data-session-id="full-1"]', { timeout: 5000 })
    assert.equal(await page.locator('.confirm').count(), 0, '撤销也不提问')
    assert.ok(JSON.parse(await readFile(join(app.userData, 'sessions', 'full-1.json'), 'utf8')))
    assert.equal(
      (await readdir(join(app.userData, 'trash'))).some((name) => name.startsWith('full-1.')),
      false,
      '回收站里没有这一份了'
    )
  } catch (error) {
    console.log(await app.screenshot('delete-undo-fail'))
    throw error
  }
})
