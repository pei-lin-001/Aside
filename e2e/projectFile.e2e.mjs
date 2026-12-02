import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
import { act, launchApp, settle, switchTo } from './harness.mjs'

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

/** A long source file, so the reader's place in it is a number worth restoring. */
async function writeLongFile(folder) {
  await writeFile(
    join(folder, 'long.ts'),
    Array.from({ length: 400 }, (_, index) => `export const line${index} = ${index}`).join('\n')
  )
}

/** Opens a file from the rail's popover, waiting until the view shows it. */
async function openFromPopover(page, projectId, name) {
  await page.locator(`[data-browser-anchor="${projectId}"]`).click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: name }).first().click()
  await page.waitForSelector(`.file-head .file-name:text-is("${name}")`, { timeout: 5000 })
  // The column beside the file is still taking its width back from the panel
  // that just left; a grip measured before that ends sits where it used to.
  // A doc row carries no aria-label, so the press stays the locator's; the
  // panel's exit is what `settle` waits out.
  await settle(page)
}

/** The scroll offset of the middle column's page. */
const fileTop = (page) => page.evaluate(() => document.querySelector('.file-scroll')?.scrollTop ?? -1)

test('文件历史：打开 A → 从对话的路径打开 B → 后退回 A（位置还原）→ 前进回 B', async (t) => {
  const folder = await makeProjectFolder('file-trail')
  await writeLongFile(folder)
  const app = await launchApp({
    label: 'file-trail',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      // The answer names a path: that click is the second door into a file.
      await writeSession(
        userData,
        makeSession({
          id: 'proj-1',
          title: '项目一号',
          projectId: 'p1',
          nodes: {
            q1: { id: 'q1', role: 'user', content: '看看 code.ts' },
            a1: {
              id: 'a1',
              role: 'assistant',
              content: '答案在 `code.ts` 里，另外 `long.ts` 是长的。'
            }
          }
        })
      )
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'proj-1')

    // A: opened from the rail, scrolled into the middle of the file.
    await openFromPopover(page, 'p1', 'long.ts')
    assert.equal(await openFileName(page), 'long.ts')
    await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')
      if (scroller) scroller.scrollTop = 900
    })
    // The scroll event that records the place fires on the next frame, and the
    // record is written by a 400 ms timer — both are things `settle` waits for.
    await settle(page)
    const placeA = await fileTop(page)
    assert.ok(placeA > 500, 'A 已经滚到中间')
    assert.equal(await page.locator('.file-trail-step').first().isDisabled(), true, '第一个文件没有可退的')

    // B: opened from a path in the conversation.
    await page.locator('.doc-path', { hasText: 'code.ts' }).first().click()
    await page.waitForSelector('.file-head .file-name:text-is("code.ts")', { timeout: 5000 })
    assert.equal(await openFileName(page), 'code.ts')
    assert.equal(await page.locator('.file-trail-step').first().isDisabled(), false, '有可退的')

    // Back to A, where it was left. 上一个文件 is the page head's own control.
    await act(page, 'click:page-head control=上一个文件')
    await page.waitForSelector('.file-head .file-name:text-is("long.ts")', { timeout: 5000 })
    assert.equal(await openFileName(page), 'long.ts')
    assert.ok(Math.abs((await fileTop(page)) - placeA) < 4, '退回来时滚动位置还原')

    // Forward to B again.
    await page.locator('.file-trail-step').nth(1).click()
    await page.waitForSelector('.file-head .file-name:text-is("code.ts")', { timeout: 5000 })
    assert.equal(await openFileName(page), 'code.ts')
    assert.equal(await page.locator('.file-trail-step').nth(1).isDisabled(), true, '到底了就不能再前进')

    // The keyboard does the same walk.
    await page.keyboard.press('Meta+[')
    await page.waitForSelector('.file-head .file-name:text-is("long.ts")', { timeout: 5000 })
    await settle(page)
    assert.ok(Math.abs((await fileTop(page)) - placeA) < 4, '⌘[ 回到 A 也还原位置')
    await page.keyboard.press('Meta+]')
    await page.waitForSelector('.file-head .file-name:text-is("code.ts")', { timeout: 5000 })
  } catch (error) {
    console.log(await app.screenshot('file-trail-fail'))
    throw error
  }
})

test('分隔条：悬停与拖动的高亮只在分界线上，热区仍然够宽', async (t) => {
  const folder = await makeProjectFolder('file-grip')
  const app = await launchApp({
    label: 'file-grip',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(userData, makeSession({ id: 'proj-1', title: '项目一号', projectId: 'p1' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'proj-1')
    await openFromPopover(page, 'p1', 'notes.md')

    // The right column's ceiling is the window minus the rail and the middle
    // column's reserve (`clampWidth` in Margin.tsx). At the default 1280 with a
    // file open the column is already at that ceiling, so a drag to widen it
    // has nowhere to go. Give the window the room the drag is meant to use.
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1600, undefined, { timeout: 10000 })
    await settle(page)

    const grip = page.locator('.margin-grip')
    const box = await grip.boundingBox()
    assert.ok(box, '分隔条在')
    assert.ok(box.width >= 9, '热区够宽')

    // Idle: nothing is painted on the divider.
    const idle = await page.evaluate(() => {
      const node = document.querySelector('.margin-grip')
      const line = node ? getComputedStyle(node, '::after') : null
      return { background: line?.backgroundColor, width: line?.width }
    })
    assert.equal(idle.background, 'rgba(0, 0, 0, 0)', '不悬停时线是透明的')

    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    // The line is a `::after` whose colour and width are the hover transition.
    await settle(page)
    const hover = await page.evaluate(() => {
      const node = document.querySelector('.margin-grip')
      const line = node ? getComputedStyle(node, '::after') : null
      return {
        background: line?.backgroundColor,
        width: line?.width,
        gripBackground: node ? getComputedStyle(node).backgroundColor : null
      }
    })
    // Only a 2px line takes the accent; the wide hot zone stays invisible.
    assert.equal(hover.width, '2px', '高亮就是一条 2px 的线')
    assert.notEqual(hover.background, 'rgba(0, 0, 0, 0)', '悬停时线着色')
    assert.equal(hover.gripBackground, 'rgba(0, 0, 0, 0)', '热区本身不画底色')

    // The hot zone still resizes the column: press 3px to its left and drag.
    const before = await page.evaluate(() => document.querySelector('.margin')?.getBoundingClientRect().width)
    await page.mouse.move(box.x + 1, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x - 90, box.y + 200, { steps: 8 })
    await page.mouse.up()
    const after = await page.evaluate(() => document.querySelector('.margin')?.getBoundingClientRect().width)
    assert.ok(Math.abs(after - before) > 60, '沿着分界线拖动仍然能改宽度')
  } catch (error) {
    console.log(await app.screenshot('file-grip-fail'))
    throw error
  }
})
