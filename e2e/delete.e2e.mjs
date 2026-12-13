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

test('删除长标题：提示一行截断，完整标题留在 title 属性', async (t) => {
  const long = 'How does rotary position embedding interact with long context, and what breaks first?'
  const app = await launchApp({
    label: 'delete-long-title',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'long-1', title: long }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  try {
    await switchTo(page, 'long-1')
    await deleteViaMenu(page, 'long-1')
    await page.waitForSelector('.notice', { timeout: 5000 })
    const facts = await page.evaluate(() => {
      const text = document.querySelector('.notice-text')
      const line = document.querySelector('.notice-line')
      const style = getComputedStyle(text)
      return {
        shown: text.textContent?.trim() ?? '',
        title: text.getAttribute('title'),
        whiteSpace: style.whiteSpace,
        height: line.getBoundingClientRect().height,
        lineHeight: parseFloat(style.lineHeight),
        textWidth: text.clientWidth,
        textScroll: text.scrollWidth,
        noticeWidth: document.querySelector('.notice').getBoundingClientRect().width
      }
    })
    assert.match(facts.shown, /^已删除「How does rotary .*…」$/, `提示没有截断：${facts.shown}`)
    assert.equal(facts.title, `已删除「${long}」`, '完整标题没有留在 title 属性')
    assert.equal(facts.whiteSpace, 'nowrap', '提示文本还能折行')
    // A two-row line would be about twice the line box; the reader sees one row.
    assert.ok(facts.height < facts.lineHeight * 1.6, `提示折成了 ${facts.height}px 高`)
    assert.ok(facts.noticeWidth <= 560, `提示条宽 ${facts.noticeWidth}px`)
    // The helper's own ellipsis is the one that ends the line; CSS must not
    // need to cut it a second time (that would eat the closing quote and the
    // action's room).
    assert.ok(
      facts.textScroll <= facts.textWidth + 1,
      `CSS 又截了一次：scroll=${facts.textScroll} client=${facts.textWidth}`
    )
    await app.screenshot('delete-long-title')
  } catch (error) {
    console.log(await app.screenshot('delete-long-title-fail'))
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
