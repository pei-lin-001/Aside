import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { gone, launchApp, waitForIdle } from './harness.mjs'

/**
 * A paper's own conversation, driven from where the reader is.
 *
 * The library's row opens the PDF in the middle column and a conversation
 * beside it. That conversation belongs to the paper and to nothing the rail
 * lists: it is empty until the first question, and the first question is what
 * writes it. Two papers are two conversations; coming back to one is the same
 * conversation, on disk and after a restart. Closing the paper — the file's
 * own ✕, or 论文库 — puts back the conversation the paper took the screen from.
 *
 * Finished papers are written straight to the library folder, as in rail.e2e:
 * the pipeline is not what this scenario is about, and two ready rows open
 * exactly like two imported ones.
 */

const PDF = tinyPdf('A fixture sentence.')
const A = 'aaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbb'
const BASE = 'conv-base'
const QUESTION = '论文甲里的第一个问题'

const paper = (id, title) => ({
  id,
  title,
  authors: ['Ada Lovelace'],
  year: 1998,
  status: 'ready',
  projectIds: [],
  addedAt: Date.now()
})
const ROW_A = paper(A, '论文甲')
const ROW_B = paper(B, '论文乙')

const entry = (page, label) => page.locator(`.rail-entry[aria-label="${label}"]`)

/** 论文库: the library fills the middle column, its rows are there. */
async function openLibrary(page, rows) {
  await entry(page, '论文库').click({ timeout: 5000 })
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (count) => document.querySelectorAll('.library-row').length === count,
    rows,
    { timeout: 10000 }
  )
}

/** The rail's rows, which a paper's conversation never joins. */
const railRows = (page) => page.locator('.rail-item').count()

/** The conversation beside the paper: the right column's own composer. */
const BESIDE = '.margin .composer-margin textarea.composer-input'

/**
 * Asks in the conversation beside the open paper. The page's `ask` helper types
 * into the middle column's box, and this one is the column's; the typing, the
 * Enter and the wait for the emptied box are the same.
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

/** A library row opens the PDF, and waits until its conversation is up. */
async function openRow(page, id, title, { blank = false } = {}) {
  await page.locator(`.library-row[data-paper-id="${id}"] .library-main`).click({ timeout: 10000 })
  await page.waitForFunction(
    (name) => document.querySelector('.file-head .file-name')?.textContent?.trim() === name,
    title,
    { timeout: 15000 }
  )
  await page.locator(BESIDE).waitFor({ timeout: 15000 })
  // A paper that has no conversation yet shows an empty one: no message either way.
  if (!blank) return
  await page.waitForFunction(
    () => !document.querySelector('.margin .msg-ask') && !document.querySelector('.margin .msg-reply'),
    undefined,
    { timeout: 5000 }
  )
}

/** The conversations saved under a paper, read from the files the app wrote. */
async function savedForPapers(userData) {
  const dir = join(userData, 'sessions')
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json'))
  const sessions = []
  for (const name of names) {
    if (name === 'index.json') continue
    const session = JSON.parse(await readFile(join(dir, name), 'utf8'))
    if (session.paper?.paperId) sessions.push(session)
  }
  return sessions
}

test('论文有自己的对话：空着打开，提问才落盘，离开回到原来的对话', { timeout: 180_000 }, async () => {
  const first = await launchApp({
    label: 'paper-conversation',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      // One conversation the rail lists, and the one the app opens with.
      await writeSession(userData, makeSession({ id: BASE, title: '原来的对话' }))
      await writePaper(userData, ROW_A, PDF)
      await writePaper(userData, ROW_B, PDF)
      await writePaperIndex(userData, [ROW_A, ROW_B])
    }
  })
  let second
  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    assert.equal(await railRows(page), 1, '一开始只有那一场对话')

    // A: its PDF, and an empty conversation beside it that the rail does not list.
    await openLibrary(page, 2)
    await openRow(page, A, '论文甲', { blank: true })
    assert.equal(await railRows(page), 1, '空白的论文对话不该进左栏')
    assert.equal(
      await page.locator(`.rail-item[data-session-id="${BASE}"]`).count(),
      1,
      '打开论文没有把左栏的对话挤走'
    )

    // The first question is what puts it on disk; the rail still does not list it.
    await askBeside(page, QUESTION)
    // The fake answers in milliseconds: waiting for a caret would wait for a
    // frame that has already gone. The answer itself is what has to be there.
    await page.locator('.margin .msg-reply .prose').first().waitFor({ timeout: 15000 })
    await waitForIdle(page)
    await page.waitForFunction(
      async (paperId) => {
        const metas = await window.api.listSessions()
        return metas.some((meta) => meta.paper?.paperId === paperId)
      },
      A,
      { timeout: 15000 }
    )
    assert.equal(await railRows(page), 1, '提过问的论文对话也不进左栏')

    // B is another paper, so it is another empty conversation.
    await openLibrary(page, 2)
    await page.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    await openRow(page, B, '论文乙', { blank: true })

    // Back to A: the conversation from before, question and all.
    await openLibrary(page, 2)
    await openRow(page, A, '论文甲')
    const asked = await page.locator('.margin .msg-ask .ask-text').first().innerText({ timeout: 10000 })
    assert.ok(asked.includes(QUESTION), '同一篇论文得到的是同一个对话')

    // Closing the paper puts back the conversation it took the screen from.
    await page.locator('.file-head button[aria-label="关闭文件"]').click({ timeout: 5000 })
    await page.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    await gone(page, '.file-head', 4000)
    await gone(page, '.margin', 4000)
    await page.waitForSelector('.page .composer-page textarea.composer-input', { timeout: 10000 })
    assert.equal(await page.locator('.msg-ask').count(), 0, '回到的是原来的对话，不是论文对话')

    // What is on disk: one session with A's paper, none with B's.
    const saved = await savedForPapers(first.userData)
    assert.deepEqual(
      saved.map((session) => session.paper.paperId),
      [A],
      '只有提过问的那篇论文有会话文件'
    )
    assert.equal(saved[0].projectId, undefined, '论文对话不属于任何项目')
    assert.ok(
      Object.values(saved[0].nodes).some(
        (node) => node.role === 'user' && node.content.includes(QUESTION)
      ),
      '会话文件里留着那次提问'
    )

    // A restart reads the same library and the same conversations.
    await first.app.close()
    second = await launchApp({
      label: 'paper-conversation-restart',
      dataDir: first.userData,
      mineru: false
    })
    const again = second.page
    await again.waitForSelector('.rail-mark', { timeout: 20000 })
    await again.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    assert.equal(await railRows(again), 1, '重启后左栏仍然不列论文对话')
    await openLibrary(again, 2)
    await openRow(again, A, '论文甲')
    const remembered = await again
      .locator('.margin .msg-ask .ask-text')
      .first()
      .innerText({ timeout: 15000 })
    assert.ok(remembered.includes(QUESTION), '重启后打开同一篇论文还是那段对话')
    assert.equal(await railRows(again), 1, '重启后打开论文也不进左栏')

    // Deleting the paper takes its own conversation with it, and the screen
    // stays on the conversation the paper took it from.
    await openLibrary(again, 2)
    await again.waitForSelector(`.rail-item.is-active[data-session-id="${BASE}"]`, { timeout: 15000 })
    const rowA = again.locator(`.library-row[data-paper-id="${A}"]`)
    await rowA.hover()
    await rowA.locator('.library-act[aria-label="删除论文"]').click()
    await again.waitForSelector('.scrim-confirm', { timeout: 5000 })
    await again.locator('.confirm-acts .btn-danger').click()
    await gone(again, '.scrim-confirm')
    await gone(again, `.library-row[data-paper-id="${A}"]`)
    // The row goes before the conversation does: wait for the delete to finish.
    await again.waitForFunction(
      async (paperId) => {
        const metas = await window.api.listSessions()
        return !metas.some((meta) => meta.paper?.paperId === paperId)
      },
      A,
      { timeout: 15000 }
    )
    assert.equal(await railRows(again), 1, '删论文不动左栏')
    assert.deepEqual(await savedForPapers(second.userData), [], '论文的对话文件跟着论文删掉')

    // The rail's row is the way out of the library, and it is the base one.
    await again.locator(`.rail-item[data-session-id="${BASE}"] .rail-open`).click()
    await gone(again, '.library-sheet', 4000)
    await again.waitForSelector('.page .composer-page textarea.composer-input', { timeout: 10000 })
    assert.equal(await again.locator('.msg-ask').count(), 0, '删掉论文后还是原来的对话')
  } catch (error) {
    console.log(await (second ?? first).screenshot('paper-conversation-fail'))
    throw error
  } finally {
    await second?.close().catch(() => undefined)
    await first.close().catch(() => undefined)
  }
})
