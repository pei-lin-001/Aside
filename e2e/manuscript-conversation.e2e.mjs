import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { gone, launchApp, waitForIdle } from './harness.mjs'

/**
 * A manuscript's own conversation, driven from where the reader is.
 *
 * Opening a manuscript puts its own conversation beside it, not the
 * conversation of its project. That conversation is empty until the first
 * question and the first question is what writes it; two manuscripts are two
 * conversations, and coming back to one is the same one — on disk and after a
 * restart. Leaving the manuscript (its head's 文稿, the rail's 文稿) puts back
 * the conversation the manuscript took the screen from. Deleting the manuscript
 * deletes its conversation.
 *
 * A manuscript's conversation keeps `projectId` (a question about the draft
 * still sees the project's files) yet it is never listed in the rail.
 */

const PROJECT = 'p1'
const BASE = 'conv-base'
const DRAFT_A = '甲'
const DRAFT_B = '乙'
const QUESTION = '甲文稿里的第一个问题'

const entry = (page, label) => page.locator(`.rail-entry[aria-label="${label}"]`)

/** The conversation beside the manuscript: the right column's own composer. */
const BESIDE = '.margin .composer-margin textarea.composer-input'

/** 文稿: the list fills the middle column, its rows are there. */
async function openList(page, rows) {
  await entry(page, '文稿').click({ timeout: 5000 })
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (count) => document.querySelectorAll('.manuscript-row').length === count,
    rows,
    { timeout: 10000 }
  )
}

/** The rail's rows, which a manuscript's conversation never joins. */
const railRows = (page) => page.locator('.rail-item').count()

/**
 * Asks in the conversation beside the open manuscript. The page's `ask` helper
 * types into the middle column's box, and this one is the column's; the typing,
 * the Enter and the wait for the emptied box are the same.
 */
async function askBeside(page, text) {
  const box = page.locator(BESIDE)
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await page.waitForFunction(
    (selector) => document.querySelector(selector)?.value === '',
    BESIDE,
    { timeout: 5000 }
  )
}

/** A list row opens the editor, and waits until the conversation beside it is up. */
async function openManuscript(page, folder, { blank = false } = {}) {
  await page
    .locator(`.manuscript-row[data-manuscript-folder="${folder}"] .library-main`)
    .click({ timeout: 10000 })
  await page.waitForSelector('.we-page', { timeout: 15000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.we-page p')), undefined, {
    timeout: 15000
  })
  await page.locator(BESIDE).waitFor({ timeout: 15000 })
  // A manuscript that has no conversation yet shows an empty one: no message
  // either way.
  if (!blank) return
  await page.waitForFunction(
    () => !document.querySelector('.margin .msg-ask') && !document.querySelector('.margin .msg-reply'),
    undefined,
    { timeout: 5000 }
  )
}

/** The conversations saved under a manuscript, read from the files the app wrote. */
async function savedForManuscripts(userData) {
  const dir = join(userData, 'sessions')
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json'))
  const sessions = []
  for (const name of names) {
    if (name === 'index.json') continue
    const session = JSON.parse(await readFile(join(dir, name), 'utf8'))
    if (session.manuscript) sessions.push(session)
  }
  return sessions
}

test('文稿有自己的对话：空着打开，提问才落盘，离开回到原来的对话', { timeout: 180_000 }, async () => {
  const first = await launchApp({
    label: 'manuscript-conversation',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      // The app opens this project's conversation: the one the rail lists.
      await writeSession(userData, makeSession({ id: BASE, title: '原来的对话', projectId: PROJECT }))
      // `folder` is the harness's project folder; the manuscripts are its own.
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: PROJECT, name: 'NOBLE', root: project }))
      await writeManuscript(project, DRAFT_A, manuscript('甲文稿', '甲的正文'))
      await writeManuscript(project, DRAFT_B, manuscript('乙文稿', '乙的正文'))
    }
  })
  let second
  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    assert.equal(await railRows(page), 1, '一开始只有那一场对话')

    // 甲: its editor, and an empty conversation beside it the rail does not list.
    await openList(page, 2)
    await openManuscript(page, DRAFT_A, { blank: true })
    assert.equal(await railRows(page), 1, '空白的文稿对话不该进左栏')
    assert.equal(
      await page.locator('.rail-item.is-active').count(),
      0,
      '右栏是文稿的对话，左栏没有它这一行'
    )

    // The first question is what puts it on disk; the rail still does not list it.
    await askBeside(page, QUESTION)
    // The fake answers in milliseconds: waiting for a caret would wait for a
    // frame that has already gone. The answer itself is what has to be there.
    await page.locator('.margin .msg-reply .prose').first().waitFor({ timeout: 15000 })
    await waitForIdle(page)
    await page.waitForFunction(
      async (folder) => {
        const metas = await window.api.listSessions()
        return metas.some((meta) => meta.manuscript?.folder === folder)
      },
      DRAFT_A,
      { timeout: 15000 }
    )
    assert.equal(await railRows(page), 1, '提过问的文稿对话也不进左栏')

    // 乙 is another manuscript, so it is another empty conversation.
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    await openManuscript(page, DRAFT_B, { blank: true })

    // Back to 甲: the conversation from before, question and all.
    await openList(page, 2)
    await openManuscript(page, DRAFT_A)
    const asked = await page
      .locator('.margin .msg-ask .ask-text')
      .first()
      .innerText({ timeout: 10000 })
    assert.ok(asked.includes(QUESTION), '同一篇文稿得到的是同一个对话')

    // Leaving the manuscript puts back the conversation it took the screen
    // from: the list stays in the middle column, the rail says which
    // conversation the window is on, and it is not a manuscript's row.
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    assert.equal(await page.locator('.library-sheet').count(), 1, '文稿列表留在中栏')
    assert.equal(await page.locator('.msg-ask').count(), 0, '回到的是原来的对话，不是文稿对话')

    // What is on disk: one session with 甲's manuscript, none with 乙's.
    const saved = await savedForManuscripts(first.userData)
    assert.deepEqual(
      saved.map((session) => session.manuscript.folder),
      [DRAFT_A],
      '只有提过问的文稿有会话文件'
    )
    assert.equal(saved[0].projectId, PROJECT, '文稿的对话留着它的项目')
    assert.ok(
      Object.values(saved[0].nodes).some(
        (node) => node.role === 'user' && node.content.includes(QUESTION)
      ),
      '会话文件里留着那次提问'
    )

    // A restart reads the same library and the same conversations.
    await first.app.close()
    second = await launchApp({
      label: 'manuscript-conversation-restart',
      dataDir: first.userData,
      mineru: false
    })
    const again = second.page
    await again.waitForSelector('.rail-mark', { timeout: 20000 })
    await again.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    // The app starts on the conversation the rail lists, and it is on screen.
    await again.waitForSelector('.page .composer-page textarea.composer-input', { timeout: 10000 })
    assert.equal(await railRows(again), 1, '重启后左栏仍然不列文稿的对话')
    await openList(again, 2)
    await openManuscript(again, DRAFT_A)
    const remembered = await again
      .locator('.margin .msg-ask .ask-text')
      .first()
      .innerText({ timeout: 15000 })
    assert.ok(remembered.includes(QUESTION), '重启后打开同一篇文稿还是那段对话')

    // Deleting the manuscript takes its own conversation with it, and the rail
    // is what it was.
    await again.locator('.manuscript-back').click({ timeout: 5000 })
    await again.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    const row = again.locator(`.manuscript-row[data-manuscript-folder="${DRAFT_A}"]`)
    await row.hover()
    await row.locator('.library-act[aria-label="更多"]').click()
    await again.locator('.manuscript-menu [role="menuitem"]', { hasText: '删除' }).click()
    await again.waitForSelector('.scrim-confirm', { timeout: 5000 })
    await again.locator('.scrim-confirm button', { hasText: '删除' }).click()
    await gone(again, '.scrim-confirm')
    await gone(again, `.manuscript-row[data-manuscript-folder="${DRAFT_A}"]`)
    // The row goes before the conversation does: wait for the delete to finish.
    await again.waitForFunction(
      async (folder) => {
        const metas = await window.api.listSessions()
        return !metas.some((meta) => meta.manuscript?.folder === folder)
      },
      DRAFT_A,
      { timeout: 15000 }
    )
    assert.equal(await railRows(again), 1, '删文稿不动左栏')
    assert.deepEqual(await savedForManuscripts(second.userData), [], '文稿的对话文件跟着文稿删掉')
  } catch (error) {
    console.log(await (second ?? first).screenshot('manuscript-conversation-fail'))
    throw error
  } finally {
    await second?.close().catch(() => undefined)
    await first.close().catch(() => undefined)
  }
})
