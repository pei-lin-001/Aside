/**
 * 右键菜单 → 改写, end to end: the row the menu offers opens the very request row
 * the chip's own 改写 opens, on the passage the reader had selected.
 *
 * The reason this file exists rather than a second press of the chip: the chip
 * is not reachable from the menu at all. The press that opens the menu dismisses
 * the chip (`selection.ts` hides it on any press outside it), and the press that
 * lands on the page collapses the browser's selection, so the row cannot read
 * the passage from the DOM either. It goes through the editor
 * (`ctx.selectionAction('rewrite')` → `handle.onSelectionAction`) instead, and
 * that is the chain asserted here.
 *
 * What is read back is the page's own state: the request row's place in the DOM
 * (the same node, the same landmark, the same presets as after the chip's 改写),
 * which element owns the keyboard, and — in the second scenario — the body the
 * app really sent to the model, whose ⟦选中⟧ fences hold the selected sentence and
 * not its neighbour. Nothing here talks to a real provider: the harness's fake
 * model answers, as in every other writing scenario.
 */
import assert from 'node:assert/strict'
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
import { goto, launchApp, settle, waitUntil } from './harness.mjs'

const PARAGRAPH = '本文提出了一种新的方法用于目标检测。'
const SECOND = '第二段说明实验设置在三个数据集上进行。'

/** Two paragraphs of their own: a selection that took the wrong one is visible. */
function twoParagraphs() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
        { type: 'paragraph', content: [{ type: 'text', text: PARAGRAPH }] },
        { type: 'paragraph', content: [{ type: 'text', text: SECOND }] }
      ]
    }
  }
}

async function boot(t, label, document = manuscript('开题报告', PARAGRAPH)) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      const dir = await writeManuscript(project, '开题报告', document)
      return { project, dir }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '开题报告' })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.we-page p')), undefined, {
    timeout: 10000
  })
  await settle(page)
  return { app, page }
}

/** Selects a paragraph with a real drag: `mouseup` is what asks for the chip. */
async function selectParagraph(page, index = 0, from = 0.02, to = 0.98) {
  const paragraph = page.locator('.we-page p').nth(index)
  await paragraph.scrollIntoViewIfNeeded()
  const box = await paragraph.boundingBox()
  assert.ok(box, '段落没有盒子')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * from, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * to, y, { steps: 12 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
  await settle(page)
  return box
}

/** The reader's press on the chip's 改写: the request row, the reference path. */
async function openFromChip(page) {
  await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
  await page.waitForSelector('.we-actions-row.rewrite-bar', { timeout: 5000 })
  await settle(page)
}

/**
 * The reader's right-click on the passage, then the menu row's press.
 *
 * The menu row is pressed through `window.__asideSelectionAction`, the bridge's
 * name for exactly what a row runs (`ctx.selectionAction('rewrite')`): the menu
 * itself is another group's surface, and its own rows are not this task's. The
 * menu is closed first, as `fire()` does before it runs a row.
 */
async function openFromMenu(page, box) {
  const y = box.y + box.height / 2
  await page.mouse.click(box.x + box.width / 2, y, { button: 'right' })
  // The press that opened the menu already took the chip away: this is why the
  // row cannot simply press it.
  await page.waitForFunction(
    () => !document.querySelector('.chip-anchor .pick-acts'),
    undefined,
    { timeout: 5000 }
  )
  await page.waitForSelector('[data-landmark="we-context-menu"]:not([hidden])', { timeout: 5000 })
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
    undefined,
    { timeout: 5000 }
  )
  await page.evaluate(() => window.__asideSelectionAction('rewrite'))
  await page.waitForSelector('.we-actions-row.rewrite-bar', { timeout: 5000 })
  await settle(page)
}

/**
 * The request row's shape, as the reader meets it: where it sits (every
 * ancestor's class up to `body`, so the band and the landmark are in it), what
 * it offers, and what its input is called.
 */
function rowSignature(page) {
  return page.evaluate(() => {
    const row = document.querySelector('.we-actions-row.rewrite-bar')
    if (!row) return null
    const path = []
    for (let node = row; node && node !== document.body; node = node.parentElement) {
      path.push(node.tagName.toLowerCase() + [...node.classList].map((name) => `.${name}`).join(''))
    }
    const landmark = row.closest('[data-landmark]')
    return {
      path,
      landmark: landmark?.getAttribute('data-landmark') ?? null,
      presets: [...row.querySelectorAll('.rewrite-preset')].map((button) => button.textContent),
      input: {
        label: row.querySelector('input')?.getAttribute('aria-label'),
        placeholder: row.querySelector('input')?.getAttribute('placeholder')
      }
    }
  })
}

/** Whether the request row's input is the one the keystrokes would reach. */
function inputFocused(page) {
  return page.evaluate(() => {
    const input = document.querySelector('.we-actions-row.rewrite-bar input')
    return Boolean(input) && document.activeElement === input
  })
}

test(
  '右键菜单的改写：和浮钮的改写打开同一个请求行（同一个地标、同一个输入框），且不发送请求',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'rewrite-menu-open')
    try {
      await selectParagraph(page)

      // The reference: what the reader gets from the chip's 改写.
      await openFromChip(page)
      const fromChip = await rowSignature(page)
      assert.ok(fromChip, '浮钮的改写没有打开请求行')
      assert.equal(await inputFocused(page), true, '浮钮的改写没有把键盘交给输入框')

      // Back to a selected passage, so the menu path starts where the reader
      // starts. The selection is made again rather than reusing the chip the row
      // left behind: that chip is drawn from the layer's own state, and the
      // watcher below it has already let go of the passage.
      await page.keyboard.press('Escape')
      await page.waitForFunction(
        () => !document.querySelector('.we-actions-row.rewrite-bar'),
        undefined,
        { timeout: 5000 }
      )

      // The menu path: right-click inside the selection, then the row.
      await openFromMenu(page, await selectParagraph(page))
      const fromMenu = await rowSignature(page)
      assert.ok(fromMenu, '右键菜单的改写没有打开请求行')
      assert.deepEqual(fromMenu, fromChip, '右键的改写打开的不是浮钮那一个请求行')
      assert.equal(await inputFocused(page), true, '右键的改写没有把键盘交给输入框')

      // 打开即止: the row is up and nothing has left the machine.
      assert.equal(app.fake.turns().length, 0, '打开请求行就发了模型请求')
    } catch (error) {
      console.log(await app.screenshot('rewrite-menu-open-fail'))
      throw error
    }
  }
)

test(
  '右键菜单的改写：请求里的⟦选中⟧是选中的那一句，不是旁边那段',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'rewrite-menu-sends', twoParagraphs())
    const fake = app.fake
    try {
      // The whole rewritten passage, as `REWRITE_SUGGEST_PROMPT` asks for it.
      fake.plan({ text: '第二段说明实验在三个数据集上进行。', chunks: 2 })

      // The second paragraph: the first one is what a pick that took the wrong
      // passage would have quoted, and both look alike on screen.
      const box = await selectParagraph(page, 1)
      await openFromMenu(page, box)
      assert.equal(await inputFocused(page), true, '右键的改写没有把键盘交给输入框')

      await page.locator('.rewrite-preset', { hasText: '润色' }).click()
      const turns = await waitUntil(() => (fake.turns().length ? fake.turns() : false), {
        timeoutMs: 15000,
        intervalMs: 100,
        what: '假模型收到右键改写发出的请求'
      })
      assert.equal(turns.length, 1, '一次改写发了不止一个请求')

      const messages = turns.at(-1).body.messages
      const user = messages.find((message) => message.role === 'user').content
      assert.match(user, /要求：润色/, '请求里没有带要求')
      const quoted = user.slice(
        user.indexOf('⟦选中⟧') + '⟦选中⟧'.length,
        user.indexOf('⟦/选中⟧')
      )
      assert.match(quoted, /实验设置在三个数据集/, '⟦选中⟧里不是选中的那一句')
      assert.doesNotMatch(quoted, /新的方法用于目标检测/, '⟦选中⟧里混进了旁边那段')
    } catch (error) {
      console.log(await app.screenshot('rewrite-menu-sends-fail'))
      throw error
    }
  }
)

/**
 * Selects a passage, opens the request row through `open`, closes it with Esc,
 * and presses in the body elsewhere.
 *
 * The chips come back with the row closed, and from then on the next press has
 * to take them away: the layer drew them from its own state, so the module that
 * owns every other dismissal has to be told about them (`keepPick`). Without
 * that, the press is answered by nobody and the chips stand there until the
 * reader selects something else.
 */
async function chipsReturnAndLeave(page, open) {
  const box = await selectParagraph(page, 0)
  await open(box)
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => !document.querySelector('.we-actions-row.rewrite-bar'),
    undefined,
    { timeout: 5000 }
  )
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
  await settle(page)

  // A press on the page's other paragraph — the text itself, not the chip that
  // hangs under the selection the reader just left.
  const elsewhere = await page.evaluate(() => {
    const block = document.querySelectorAll('.we-page p')[1]
    const rect = block.getBoundingClientRect()
    return { x: Math.round(rect.left + 6), y: Math.round(rect.top + rect.height / 2) }
  })
  assert.equal(
    await page.evaluate(
      ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[data-chip]')),
      elsewhere
    ),
    false,
    '按下的地方落在浮钮上'
  )
  await page.mouse.click(elsewhere.x, elsewhere.y)
  await page.waitForFunction(
    () => !document.querySelector('.chip-anchor .pick-acts'),
    undefined,
    { timeout: 5000 }
  )
}

test(
  '请求行关掉之后浮钮仍在，下一次按下把它收走（浮钮与右键两条路）',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'rewrite-menu-chip-return', twoParagraphs())
    try {
      // 浮钮「改写」 → Esc → 浮钮回来 → 正文别处按下 → 浮钮消失.
      await chipsReturnAndLeave(page, async () => {
        await openFromChip(page)
      })
      // 右键菜单的改写，同一条.
      await chipsReturnAndLeave(page, async (box) => {
        await openFromMenu(page, box)
      })
    } catch (error) {
      console.log(await app.screenshot('rewrite-menu-chip-return-fail'))
      throw error
    }
  }
)
