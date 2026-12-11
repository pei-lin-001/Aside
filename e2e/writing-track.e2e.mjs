import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { goto, launchApp, waitUntil } from './harness.mjs'

/**
 * 修订模式下的整块删除, end to end: a figure selected and deleted stays on the
 * sheet, struck through, and the decision 接受 / 拒绝 really reaches
 * `document.json` — the file the main process writes.
 *
 * The assertions are on what the reader can see (the block still laid out, with
 * the deletion style) and on what the app saved. A screen that looks right is
 * not evidence the transaction, the review list and the save agree.
 */

/** A draft with a figure between two paragraphs. */
function draftWithFigure() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '正文第一段。' }] },
        {
          type: 'figure',
          attrs: { id: 'fig-a', align: 'center', indentFirst: null, indentLeft: 0 },
          content: [
            { type: 'image', attrs: { src: 'assets/a.png', alt: '图', width: 40, height: 20 } },
            { type: 'figure_caption', content: [{ type: 'text', text: '图一' }] }
          ]
        },
        { type: 'paragraph', content: [{ type: 'text', text: '正文第二段。' }] }
      ]
    }
  }
}

/** A draft with two adjacent paragraphs: the paragraph mark between them is the one Delete and typing take. */
function draftWithParagraphs() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '正文第一段。' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '正文第二段。' }] }
      ]
    }
  }
}

async function boot(t, label, document = draftWithFigure()) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      const dir = await writeManuscript(project, '开题报告', document)
      // The figure's bytes have to be there: a document naming an asset the
      // folder does not hold is opened read-only (`editableFor('invalid')`), and
      // then the click selects the figure but Delete never reaches the keymap.
      await writeFile(
        join(dir, 'assets', 'a.png'),
        await readFile(join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'assets', 'pipeline.png'))
      )
      return { project, dir }
    }
  })
  t.after(() => app.close())
  const dir = app.seed.dir
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await goto(page, 'manuscripts')
  await page.waitForFunction(
    () => Boolean(document.querySelector('.manuscript-row[data-manuscript-folder="开题报告"]')),
    undefined,
    { timeout: 15000 }
  )
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '开题报告' })
  await page.waitForSelector('.we-page p', { timeout: 15000 })
  return { page, dir }
}

/** 建议模式 on, the bar's toggle. */
async function beginRecording(page) {
  await page.locator('.we-bar-button[aria-label="建议模式"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-bar-button[aria-label="建议模式"].is-active', { timeout: 5000 })
}

/** Selects the figure the way a reader does — click it, so it is node-selected. */
async function selectFigure(page) {
  // The picture's own node view turns the press into a node selection of the
  // *figure* (the image cannot travel without its caption), and Delete then
  // means "this figure". Clicking the caption instead puts a caret in the
  // caption's text, and Delete there is an ordinary keystroke.
  await page.locator('.we-page figure img').first().click({ timeout: 5000 })
  // Then Delete, the key the reader presses.
  await page.keyboard.press('Delete')
}

async function savedDoc(dir) {
  const file = JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
  return file.doc
}

/** Waits for the debounced save to reach disk with `check` true. */
async function savedWhen(dir, check, label) {
  return waitUntil(
    async () => {
      const doc = await savedDoc(dir).catch(() => null)
      return doc && check(doc) ? doc : null
    },
    { timeoutMs: 15000, what: label }
  )
}

test('修订里删一张图：图还在、带删除样式、审阅列表有一条；接受后图上没有了', async (t) => {
  const { page, dir } = await boot(t, 'track-figure-accept')
  await beginRecording(page)
  const before = await savedDoc(dir)
  assert.ok(before.content.some((node) => node.type === 'figure'), '前置：操作前图在文件里')
  await selectFigure(page)

  // The figure stayed on the sheet, and it says so.
  const struck = await page.waitForSelector('.we-page figure.we-block-deleted', { timeout: 8000 })
  assert.ok(struck, '图还在页上，并带删除样式')

  // The review list carries the block's name.
  await page.locator('.we-bar-button[aria-label="审阅"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-review:not([hidden]) .we-review-card', { timeout: 5000 })
  const card = page.locator('.we-menu-review .we-review-card').first()
  assert.match(await card.locator('.we-review-removed').textContent(), /图/)

  // Pressing the card itself is 定位: the struck figure becomes the selection,
  // not a caret in its caption.
  await card.locator('.we-review-text').click({ timeout: 5000 })
  await page.waitForSelector('.we-page figure.ProseMirror-selectednode', { timeout: 8000 })

  // 接受: the figure is gone from the page and from the file.
  await card.locator('.we-review-action.is-accept').click({ timeout: 5000 })
  await page.waitForFunction(() => document.querySelectorAll('.we-page figure').length === 0, undefined, {
    timeout: 8000
  })
  await savedWhen(dir, (doc) => !(doc.content ?? []).some((node) => node.type === 'figure'), '图从 document.json 消失')
})

test('修订里删一张图后拒绝：图回来，document.json 与操作前相同', async (t) => {
  const { page, dir } = await boot(t, 'track-figure-reject')
  await beginRecording(page)
  const before = await savedDoc(dir)
  await selectFigure(page)
  await page.waitForSelector('.we-page figure.we-block-deleted', { timeout: 8000 })

  await page.locator('.we-bar-button[aria-label="审阅"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-review:not([hidden]) .we-review-card', { timeout: 5000 })
  await page
    .locator('.we-menu-review .we-review-card')
    .first()
    .locator('.we-review-action.is-reject')
    .click({ timeout: 5000 })

  await page.waitForFunction(
    () => document.querySelectorAll('.we-page figure.we-block-deleted').length === 0,
    undefined,
    { timeout: 8000 }
  )
  const after = await savedWhen(
    dir,
    (doc) => !JSON.stringify(doc).includes('suggestion_delete'),
    '划线从 document.json 消失'
  )
  assert.deepEqual(after, before, 'document.json 与操作前逐字相同')
})

/**
 * Selects across the boundary between two paragraphs with the keyboard: a
 * mouse drag ends with the selection chip taking focus, and the next typed
 * character would then go nowhere. A click puts the caret in the first
 * paragraph, `End` takes it to the line's end, and three shifted rights cross
 * into the second one — the same selection a reader makes, still focused.
 */
async function selectAcross(page, first) {
  const a = page.locator('.we-page p').nth(first)
  await a.scrollIntoViewIfNeeded()
  const box = await a.boundingBox()
  assert.ok(box, '段落有盒子')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.press('End')
  for (let index = 0; index < 3; index += 1) await page.keyboard.press('Shift+ArrowRight')
}

/** 审阅 → 全部接受. */
async function acceptAll(page) {
  await page.locator('.we-bar-button[aria-label="审阅"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-review:not([hidden]) .we-review-head', { timeout: 5000 })
  await page.locator('.we-menu-review .we-review-head .we-review-action.is-accept').click({ timeout: 5000 })
}

test('修订里跨两段打字后接受全部：document.json 等于不修订时直接打字的结果', async (t) => {
  const { page, dir } = await boot(t, 'track-cross-block', draftWithParagraphs())
  await beginRecording(page)
  await selectAcross(page, 0)
  await page.keyboard.type('甲')

  // The paragraph mark went with the words: a struck pilcrow sits at the end of
  // the first paragraph, and nothing has been merged yet.
  await page.waitForSelector('.we-page .we-join-pilcrow', { timeout: 8000 })
  const paragraphsBefore = await page.locator('.we-page p').count()
  assert.equal(paragraphsBefore, 2, '决定之前仍是两段')

  await acceptAll(page)
  await page.waitForFunction(() => document.querySelectorAll('.we-page p').length === 1, undefined, {
    timeout: 8000
  })

  const doc = await savedWhen(
    dir,
    (saved) => {
      const body = (saved.content ?? []).filter((node) => node.type === 'paragraph')
      // The wait has to name the *decided* shape: a fresh save of the pending
      // state has no `suggestion_` left in it after the accept, but it can still
      // be the pre-typing file on disk for a moment, which also has none.
      return body.length === 1 && !JSON.stringify(saved).includes('suggestion_')
    },
    '接受后两段并成一段、document.json 里没有待定修订'
  )
  const body = (doc.content ?? []).filter((node) => node.type === 'paragraph')
  assert.equal(body.length, 1, '两段并成一段')
  // 不修订时直接打字的结果：第一段的字 + 这个字 + 第二段的字。
  const textOf = (node) => (node.content ?? []).map((child) => child.text ?? '').join('')
  assert.equal(textOf(body[0]), '正文第一段。甲第二段。')
})
