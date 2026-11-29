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
import { launchApp, switchTo } from './harness.mjs'

/**
 * The middle column follows the project, not the conversation. A file opened in
 * one of a project's conversations stays open when another conversation of the
 * same project takes over; leaving the project closes it, and coming back
 * restores the file the reader last had there.
 */

async function boot(t) {
  const folder = await makeProjectFolder('file-stays')
  const app = await launchApp({
    label: 'file-stays',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(userData, makeSession({ id: 'proj-1', title: '项目一号', projectId: 'p1' }))
      await writeSession(userData, makeSession({ id: 'proj-2', title: '项目二号', projectId: 'p1' }))
      await writeSession(userData, makeSession({ id: 'plain-1', title: '普通一号' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The file view's name in the head, or null when the conversation fills the column. */
async function openFileName(page) {
  const count = await page.locator('.file-head .file-name').count()
  if (!count) return null
  return page.locator('.file-head .file-name').innerText()
}

/** Opens the rail's file popover for the current project and clicks a file. */
async function openFromBrowser(page, projectId, name) {
  await page.locator(`[data-browser-anchor="${projectId}"]`).click()
  await page.waitForSelector('.browser-tab', { timeout: 5000 }).catch(() => undefined)
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: name }).first().click()
  await page.waitForSelector('.file-head', { timeout: 5000 })
}

test('项目里打开的文件在 P1↔P2 之间保持，离开项目关闭，回来恢复', async (t) => {
  const { app, page } = await boot(t)
  try {
    await switchTo(page, 'proj-1')
    await openFromBrowser(page, 'p1', 'notes.md')
    assert.equal(await openFileName(page), 'notes.md')

    // P2 of the same project, started from the right pane's +.
    await page.locator('.margin .margin-new').click()
    await page.waitForFunction(
      () => document.querySelectorAll('.rail-item.is-active').length === 1,
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await openFileName(page), 'notes.md', '同一个项目里换对话，文件不动')

    // Back and forth: still the same file, never a flash of the conversation.
    await switchTo(page, 'proj-1')
    assert.equal(await openFileName(page), 'notes.md')
    await page.locator('.rail-item.is-active').waitFor()
    const other = await page.locator('.rail-item:not(.is-active)[data-session-id^="proj-"]').first().getAttribute('data-session-id')
    await switchTo(page, other)
    assert.equal(await openFileName(page), 'notes.md', 'P1↔P2 之间文件一直都在')

    // A plain conversation has no project, so the file closes with it.
    await switchTo(page, 'plain-1')
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 5000 })
    assert.equal(await openFileName(page), null, '普通对话里没有文件')

    // Coming back to the project restores the file that was open there.
    await switchTo(page, 'proj-1')
    await page.waitForSelector('.file-head', { timeout: 5000 })
    assert.equal(await openFileName(page), 'notes.md', '回到项目时记住了那个文件')
  } catch (error) {
    console.log(await app.screenshot('file-stays-fail'))
    throw error
  }
})
