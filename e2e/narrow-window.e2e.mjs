import assert from 'node:assert/strict'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { goto, launchApp, settle, setWindowSize, switchTo } from './harness.mjs'

/**
 * 窄窗口：纸面先要地方，分隔条不装作能拖。
 *
 * Two promises that only a real window can break:
 *
 *   - a manuscript at 900px keeps the page: the rail folds on its own there and
 *     comes back when the window is wide again (`railShown.ts`, `railFits`),
 *     and a reader who unfolds it by hand at 900 keeps it (their choice);
 *   - the right column's separator only offers a resize it can perform. At 900
 *     on a conversation the column is pinned to its floor — 220 rail + 350
 *     conversation leaves 330 — so `aria-valuemin` equals `aria-valuemax`, no
 *     resize cursor, and a drag across the divider moves nothing (U22: the tour
 *     measured 330→330 sixteen times with a resize cursor over it).
 *
 * The widths here are measured against the window, not off the column's own
 * box: the rail folds by sliding out of the row, so its box stays 220 wide
 * while the window shows none of it.
 */

const assertCursor = (cursor, where) => {
  assert.ok(
    cursor !== 'col-resize' && cursor !== 'ew-resize',
    `${where}：光标仍是 ${cursor}，读者会以为这里能拖`
  )
}

/** A manuscript whose paper is tall enough to be a paper. */
function pageDocument() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '窄窗' }] },
        { type: 'heading', attrs: { level: 1, id: 'h1', numbered: true }, content: [{ type: 'text', text: '研究内容' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '正文一段，用来撑开纸面。' }] }
      ]
    }
  }
}

async function boot(t, label) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '窄窗对话', projectId: 'p1' }))
      // A conversation with one turn: the branch bar's toggle only exists once
      // there is something to list.
      await writeSession(
        userData,
        makeSession({
          id: 'conv-turn',
          title: '有内容的对话',
          projectId: 'p1',
          nodes: {
            u1: { id: 'u1', role: 'user', content: '这段怎么读？', createdAt: 100 },
            a1: { id: 'a1', role: 'assistant', content: '先看主语。', createdAt: 200 }
          },
          threadId: 'th-main',
          nodeIds: ['u1', 'a1']
        })
      )
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '窄窗项目', root: project }))
      await writeManuscript(project, '窄页', pageDocument())
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The manuscript page, opened the reader's way, with its paper drawn. */
async function openPage(page) {
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '窄页' })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await settle(page)
}

/**
 * Each column's width as the window shows it: the rail slides out of the row,
 * so its own box can be 220 wide while none of it is on screen.
 */
function columns(page) {
  return page.evaluate(() => {
    const visible = (selector) => {
      const node = document.querySelector(selector)
      if (!node) return -1
      const rect = node.getBoundingClientRect()
      return Math.round(Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0)))
    }
    const grip = document.querySelector('.margin-grip')
    return {
      window: window.innerWidth,
      rail: visible('.rail'),
      page: visible('.page'),
      margin: document.querySelector('.margin')
        ? Math.round(document.querySelector('.margin').getBoundingClientRect().width)
        : 0,
      paper: visible('.we-page'),
      grip: grip
        ? {
            min: Number(grip.getAttribute('aria-valuemin')),
            max: Number(grip.getAttribute('aria-valuemax')),
            now: Number(grip.getAttribute('aria-valuenow')),
            disabled: grip.getAttribute('aria-disabled'),
            cursor: getComputedStyle(grip).cursor,
            line: getComputedStyle(grip, '::after').backgroundColor
          }
        : null
    }
  })
}

/** Opens the right column from the page header (the one door that needs no branch). */
async function openBar(page) {
  await page.locator('.branch-bar-toggle').click()
  await page.waitForSelector('.margin', { timeout: 5000 })
  await settle(page)
}

test('文稿页 900 宽收起左栏、保住纸面，拉宽到 1280 左栏回来', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'narrow-page')
  try {
    await setWindowSize(page, 900, 800)
    await openPage(page)

    const narrow = await columns(page)
    assert.equal(narrow.window, 900)
    // 220 + 200 + 2×82 + 400 = 984 > 900: the rail is what gives way, and the
    // window shows none of it.
    assert.equal(narrow.rail, 0, `900 宽文稿页左栏还看得见 ${narrow.rail}px`)
    assert.ok(narrow.paper >= 400, `纸面只有 ${narrow.paper}px，低于 MIN_SHEET_PX`)

    await setWindowSize(page, 1280, 800)
    await settle(page)
    const wide = await columns(page)
    assert.equal(wide.window, 1280)
    assert.ok(wide.rail > 0, `1280 宽左栏没有回来（可见 ${wide.rail}px）`)
    assert.equal(
      await page.evaluate(() => document.querySelector('.rail')?.hasAttribute('inert') ?? true),
      false,
      '左栏回来了却还在 inert 里'
    )
  } catch (error) {
    console.log(await app.screenshot('narrow-page-fail'))
    throw error
  }
})

test('窄窗里读者手动展开左栏：左栏按读者的选择显示', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'narrow-choice')
  try {
    await setWindowSize(page, 1280, 800)
    await openPage(page)
    const wide = await columns(page)
    assert.ok(wide.rail > 0, '1280 宽时左栏本该在')

    // The reader folds it by hand, then narrows the window.
    await page.locator('.rail-fold').click()
    await settle(page)
    assert.equal((await columns(page)).rail, 0, '手动收起后左栏还看得见')

    await setWindowSize(page, 900, 800)
    await settle(page)
    const folded = await columns(page)
    assert.equal(folded.rail, 0, `900 宽收起后左栏又出现了 ${folded.rail}px`)

    // The page head's own unfold button, and the reader means it.
    await page.locator('.page-head .rail-unfold').click()
    await settle(page)
    const asked = await columns(page)
    assert.equal(asked.window, 900)
    assert.ok(asked.rail > 0, `900 宽点开左栏后它没有显示（可见 ${asked.rail}px）`)
    assert.equal(
      await page.evaluate(() => document.querySelector('.rail')?.hasAttribute('inert') ?? true),
      false,
      '读者点开的左栏还在 inert 里'
    )
  } catch (error) {
    console.log(await app.screenshot('narrow-choice-fail'))
    throw error
  }
})

test('900 宽对话页：右栏范围为空，分隔条不给光标、拖不动', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'narrow-grip-empty')
  try {
    await setWindowSize(page, 900, 800)
    await switchTo(page, 'conv-turn')
    await openBar(page)

    const state = await columns(page)
    assert.ok(state.grip, '右栏分隔条不在')
    // The range is the element's own answer; the scenario says which window it
    // measured, so a failure names the width that collapsed it.
    assert.equal(state.grip.min, state.grip.max, `900 宽的范围不是空的：${state.grip.min}–${state.grip.max}`)
    assert.equal(state.grip.disabled, 'true', '范围为空时 aria-disabled 应为 true')
    assertCursor(state.grip.cursor, '900 宽对话页的分隔条')

    // Hover: with no room to move there is nothing to advertise, so the 2px
    // line stays transparent.
    const box = await page.locator('.margin-grip').boundingBox()
    assert.ok(box, '分隔条没有可测的盒子')
    const before = state.margin
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await settle(page)
    const hovered = await columns(page)
    assert.equal(hovered.grip.line, 'rgba(0, 0, 0, 0)', `悬停时仍画了强调线：${hovered.grip.line}`)
    assertCursor(hovered.grip.cursor, '900 宽对话页悬停后的分隔条')

    // Drag 80px to widen the column: it cannot widen, and it must not move.
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 80, box.y + 200, { steps: 8 })
    await page.mouse.up()
    await settle(page)
    const after = await columns(page)
    assert.equal(after.margin, before, `范围为空时分隔条把右栏拖到了 ${after.margin}px（原 ${before}px）`)
    assert.equal(after.grip.now, state.grip.now, 'aria-valuenow 在拖动中变了')
  } catch (error) {
    console.log(await app.screenshot('narrow-grip-empty-fail'))
    throw error
  }
})

test('1280 宽对话页：分隔条照旧可拖，宽度跟着指针变', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'narrow-grip-wide')
  try {
    await setWindowSize(page, 1280, 800)
    await switchTo(page, 'conv-turn')
    await openBar(page)

    const state = await columns(page)
    assert.ok(state.grip, '右栏分隔条不在')
    assert.ok(state.grip.max > state.grip.min, `1280 宽的范围是空的：${state.grip.min}–${state.grip.max}`)
    assert.equal(state.grip.disabled, null, '范围不空时不该有 aria-disabled')
    assert.equal(state.grip.cursor, 'col-resize', '有范围时仍是调宽光标')

    const box = await page.locator('.margin-grip').boundingBox()
    assert.ok(box, '分隔条没有可测的盒子')
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 80, box.y + 200, { steps: 8 })
    await page.mouse.up()
    await settle(page)
    const after = await columns(page)
    assert.ok(
      Math.abs(after.margin - state.margin) > 40,
      `1280 宽拖了 80px，右栏从 ${state.margin}px 只到 ${after.margin}px`
    )
    assert.equal(after.grip.now, after.margin, 'aria-valuenow 和实际宽度不一致')
  } catch (error) {
    console.log(await app.screenshot('narrow-grip-wide-fail'))
    throw error
  }
})
