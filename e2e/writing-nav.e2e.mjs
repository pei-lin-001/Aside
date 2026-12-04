/**
 * 工具条, end to end: the row at two widths, and the four paragraph-format
 * actions it now carries.
 *
 * The audit (`docs/plan/writing-friction.md`, 12 and 19) found the insertions
 * folded into 更多 at 1280 — 引用文献, 交叉引用, 目录, 建议模式 and 审阅 were
 * 0×0 — and the paragraph format (alignment, indents, a page break) had no door
 * at all. So this file measures the row rather than trusting that a button
 * exists: a control that is `display: none` still answers `querySelector`, and
 * the reader's failure is a press that lands nowhere.
 *
 * Every press is a real pointer at coordinates measured from the control's own
 * box, and the result is read back from `document.json` — the file the app
 * wrote. A button that reports the right action into a menu that never opens,
 * or an alignment that is drawn centred but saved as `null`, would pass a
 * screen check and fail the reader at the export.
 *
 *   ASIDE_E2E_OUT=out-e2e-nav node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --test e2e/writing-nav.e2e.mjs
 *
 * The group's other surface is the right-click menu: the same file presses the
 * right button on prose, on a picture and on a table, and checks the copied
 * words in the system clipboard.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, copyWith, goto, launchApp, settle, waitUntil } from './harness.mjs'

const SHOTS = process.env.ASIDE_NAV_SHOTS === '1'

async function boot(t, label, { theme = 'light', seed } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...((await seed?.({ root: project })) ?? {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function openManuscript(page, folder) {
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder })
  await page.waitForSelector('.we-prose', { timeout: 10000 })
  await settle(page)
}

/** The window's own width, the thing "inside the window" is measured against. */
const windowWidth = (page) => page.evaluate(() => window.innerWidth)

/**
 * Waits until `document.json` satisfies `check`, then returns the parsed file.
 *
 * The file is the fact: a save is debounced, and the page is still while it is
 * queued. A half-written file is re-read, not treated as an answer.
 */
async function documentSays(app, folder, check, what, timeout = 10000) {
  const path = join(app.seed.project, '文稿', folder, 'document.json')
  let last = ''
  try {
    return await waitUntil(
      async () => {
        try {
          last = await readFile(path, 'utf8')
          const file = JSON.parse(last)
          return check(file) ? file : false
        } catch {
          // A save in flight can leave the file unreadable for a moment.
          return false
        }
      },
      { timeoutMs: timeout, intervalMs: 100, what }
    )
  } catch {
    throw new Error(`${what}：document.json 现在是 ${last.slice(0, 600)}`)
  }
}

/** A control's box, in viewport coordinates, or null when it has none. */
function boxOf(page, selector) {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel)
    if (!element) return null
    const box = element.getBoundingClientRect()
    return {
      left: box.left,
      right: box.right,
      top: box.top,
      bottom: box.bottom,
      width: box.width,
      height: box.height
    }
  }, selector)
}

/**
 * The press the reader makes: a pointer at the centre of the control's own box,
 * after asking the page what is under that point.
 *
 * `element.click()` and a locator's `.click()` both land on the element whatever
 * covers it, which is exactly the failure this file is about — the toolbar's
 * own history has a fade over it that made every press a drag of the window. So
 * the centre is computed here and the press is sent to those coordinates.
 */
async function press(page, selector) {
  const at = await page.evaluate((sel) => {
    const element = document.querySelector(sel)
    if (!element) return null
    const box = element.getBoundingClientRect()
    const x = Math.round(box.left + box.width / 2)
    const y = Math.round(box.top + box.height / 2)
    const hit = document.elementFromPoint(x, y)
    return {
      x,
      y,
      width: box.width,
      height: box.height,
      lands: Boolean(hit && (hit === element || element.contains(hit)))
    }
  }, selector)
  assert.ok(at, `${selector} 在页面上不存在`)
  assert.ok(
    at.width >= 20 && at.height >= 20,
    `${selector} 的矩形只有 ${Math.round(at.width)}×${Math.round(at.height)}`
  )
  assert.equal(at.lands, true, `${selector} 的中心 (${at.x}, ${at.y}) 上按不到它自己`)
  await page.mouse.click(at.x, at.y)
  await settle(page)
}

/** A menu row by its visible name, pressed at its own coordinates. */
async function pressRow(page, menu, name) {
  const found = await page.evaluate(
    ({ menuSelector, label }) => {
      const root = document.querySelector(menuSelector)
      if (!root) return null
      const row = [...root.querySelectorAll('.we-menu-item')].find(
        (item) => item.querySelector('.we-menu-text')?.textContent === label
      )
      if (!row) return null
      const box = row.getBoundingClientRect()
      const x = Math.round(box.left + box.width / 2)
      const y = Math.round(box.top + box.height / 2)
      const hit = document.elementFromPoint(x, y)
      return {
        x,
        y,
        width: box.width,
        height: box.height,
        disabled: Boolean(row.disabled),
        lands: Boolean(hit && (hit === row || row.contains(hit)))
      }
    },
    { menuSelector: menu, label: name }
  )
  assert.ok(found, `${menu} 里没有「${name}」`)
  assert.equal(found.disabled, false, `${menu} 里的「${name}」不可按`)
  assert.equal(found.lands, true, `${menu} 里的「${name}」中心按不到它自己`)
  await page.mouse.click(found.x, found.y)
  await settle(page)
}

/** A caret in the first body paragraph, the reader's own click. */
async function clickInBody(page) {
  const at = await page.evaluate(() => {
    const block = document.querySelector('.we-prose p')
    if (!block) return null
    const box = block.getBoundingClientRect()
    // The first line, a few pixels in: the block's own centre can fall between
    // two lines, and a press there puts the caret in neither of them.
    return { x: Math.round(box.left + 10), y: Math.round(box.top + 8) }
  })
  assert.ok(at, '正文里没有段落')
  await page.mouse.click(at.x, at.y)
  await settle(page)
}

/** 插入, 对齐 and 建议模式 have a real box inside the window. */
async function assertOnRow(page, width, labels) {
  for (const label of labels) {
    const box = await boxOf(page, `.we-bar-button[aria-label="${label}"]`)
    assert.ok(box, `${width} 宽：「${label}」不在页面上`)
    assert.ok(box.width >= 20 && box.height >= 20, `${width} 宽：「${label}」的矩形是 ${Math.round(box.width)}×${Math.round(box.height)}`)
    assert.ok(
      box.left >= 0 && box.right <= width + 0.5 && box.top >= 0 && box.bottom <= 900,
      `${width} 宽：「${label}」出界了（${Math.round(box.left)}–${Math.round(box.right)}）`
    )
    // The button is not only in the DOM: nothing is over it.
    const lands = await page.evaluate(
      (name) => {
        const element = document.querySelector(`.we-bar-button[aria-label="${name}"]`)
        const box = element.getBoundingClientRect()
        const hit = document.elementFromPoint(
          Math.round(box.left + box.width / 2),
          Math.round(box.top + box.height / 2)
        )
        return Boolean(hit && (hit === element || element.contains(hit)))
      },
      label
    )
    assert.equal(lands, true, `${width} 宽：「${label}」上有东西盖着`)
  }
}

const INSERT_ROWS = ['图片', '表格', '公式', '行内公式', '脚注', '引用文献', '交叉引用', '目录', '分页符']

test('工具条：1280 与 900 下插入/对齐/建议模式都在行上，且插入菜单收着全部插入动作', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-row', {
    seed: async ({ root }) => writeManuscript(root, '开题报告', manuscript('开题报告', '第一段正文。第二段正文。'))
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    await assertOnRow(page, 1280, ['插入', '对齐', '建议模式'])
    // 1280 is the width the audit was taken at, and the design's promise is that
    // nothing has to be folded there.
    assert.equal(
      await page.evaluate(() => document.querySelector('.we-bar-more').hidden),
      true,
      '1280 宽时出现了「更多」'
    )

    // The insertions are one press away, not behind 更多: the menu carries all
    // of them, and the same names the audit could not reach.
    await press(page, '.we-bar-button[aria-label="插入"]')
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.we-menu-insert .we-menu-item')].map(
        (row) => row.querySelector('.we-menu-text')?.textContent ?? ''
      )
    )
    assert.deepEqual(rows, INSERT_ROWS)
    // A real Escape closes it, like every other surface the bar opens.
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('.we-menu-insert')?.hidden !== false, undefined, {
      timeout: 5000
    })
    // So does a press on the page, which is how a reader who changed their mind
    // gets rid of a menu.
    await press(page, '.we-bar-button[aria-label="插入"]')
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    const pagePoint = await page.evaluate(() => {
      const box = document.querySelector('.we-page').getBoundingClientRect()
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.bottom - 40) }
    })
    await page.mouse.click(pagePoint.x, pagePoint.y)
    await page.waitForFunction(() => document.querySelector('.we-menu-insert')?.hidden !== false, undefined, {
      timeout: 5000
    })

    // 900: the window's own minimum. The left column folds itself away there, so
    // the row keeps the same controls.
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await settle(page)
    await assertOnRow(page, 900, ['插入', '对齐', '建议模式'])
    // The paper, the head and the toolbar share one column at every width: a
    // toolbar that overflows its own band is the bug that hides a button.
    const overflow = await page.evaluate(() => {
      const bar = document.querySelector('.we-bar')
      const scroller = document.querySelector('.we-scroll')
      const box = bar.getBoundingClientRect()
      const right = Math.max(
        ...[...bar.querySelectorAll('.we-bar-group, .we-bar-more')]
          .filter((node) => node.offsetParent !== null)
          .map((node) => node.getBoundingClientRect().right)
      )
      return {
        past: right - box.right,
        sideways: scroller.scrollWidth - scroller.clientWidth,
        width: innerWidth
      }
    })
    assert.ok(overflow.past <= 1, `900 宽：工具条横向溢出 ${Math.round(overflow.past)}px`)
    assert.ok(overflow.sideways <= 1, `900 宽：滚动区出现横向滚动 ${overflow.sideways}px`)
  } catch (error) {
    console.log(await app.screenshot('writing-nav-row-fail'))
    throw error
  }
})

test('段落格式：对齐菜单居中、两次增加缩进、插入分页符与表格，⇧⌘E 居中', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-format', {
    seed: async ({ root }) => writeManuscript(root, '开题报告', manuscript('开题报告', '第一段正文。第二段正文。'))
  })
  const alignOf = (file) => file.doc.content[1]?.attrs?.align ?? null
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    await clickInBody(page)

    // 对齐 → 居中. The menu ticks what the caret is on, so the row it presses is
    // the one the document is not.
    await press(page, '.we-bar-button[aria-label="对齐"]')
    await page.waitForSelector('.we-menu-align:not([hidden])', { timeout: 5000 })
    await pressRow(page, '.we-menu-align', '居中')
    await documentSays(app, '开题报告', (file) => alignOf(file) === 'center', '段落没有居中')

    // 增加缩进 twice: one step is two hanzi, so two presses are indentLeft 2.
    const increase = '.we-bar-button[aria-label="增加缩进 ⌘]"]'
    await press(page, increase)
    await press(page, increase)
    await documentSays(
      app,
      '开题报告',
      (file) => file.doc.content[1]?.attrs?.indentLeft === 2,
      '两次增加缩进之后 indentLeft 不是 2'
    )

    // 插入 → 分页符: a block of its own, after the paragraph the caret was in.
    await press(page, '.we-bar-button[aria-label="插入"]')
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await pressRow(page, '.we-menu-insert', '分页符')
    await documentSays(
      app,
      '开题报告',
      (file) => file.doc.content.some((node) => node.type === 'page_break'),
      '插入分页符之后文档里没有 page_break'
    )

    // 插入 → 表格: the table group owns the action and opens its grid picker; a
    // table that lands without one is accepted too (the group's own progress).
    await clickInBody(page)
    await press(page, '.we-bar-button[aria-label="插入"]')
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await pressRow(page, '.we-menu-insert', '表格')
    await page.waitForFunction(
      () => Boolean(document.querySelector('.we-table-picker')) || Boolean(document.querySelector('.we-prose table')),
      undefined,
      { timeout: 5000 }
    )
    if (await page.evaluate(() => Boolean(document.querySelector('.we-table-picker')))) {
      // The third cell of the third row of the picker's grid: 3 × 3.
      const cell = await page.evaluate(() => {
        const cells = [...document.querySelectorAll('.we-table-picker-cell')]
        const target = cells[3 * 3 - 3 + 2] ?? cells.at(-1)
        if (!target) return null
        const box = target.getBoundingClientRect()
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }
      })
      assert.ok(cell, '表格选择器里没有可以按的格子')
      await page.mouse.click(cell.x, cell.y)
      await settle(page)
    }
    await documentSays(
      app,
      '开题报告',
      (file) => file.doc.content.some((node) => node.type === 'table_block'),
      '插入表格之后文档里没有 table_block'
    )

    // ⇧⌘E: 居中 from the keyboard. 左对齐 first, so a key that did nothing would
    // leave the paragraph left-aligned and fail.
    await clickInBody(page)
    await press(page, '.we-bar-button[aria-label="对齐"]')
    await page.waitForSelector('.we-menu-align:not([hidden])', { timeout: 5000 })
    await pressRow(page, '.we-menu-align', '左对齐')
    await documentSays(app, '开题报告', (file) => alignOf(file) === 'left', '点左对齐之后段落不是 left')
    await page.keyboard.press('Meta+Shift+E')
    await documentSays(app, '开题报告', (file) => alignOf(file) === 'center', '⇧⌘E 没有把段落居中')
  } catch (error) {
    console.log(await app.screenshot('writing-nav-format-fail'))
    throw error
  }
})

test('工具条截图（浅 / 深，1280 / 900，对齐与插入菜单）', { timeout: 180_000, skip: !SHOTS }, async (t) => {
  const dir = '/tmp/aside-e2e/shots'
  await mkdir(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    const { page } = await boot(t, `writing-nav-shots-${theme}`, {
      theme,
      seed: async ({ root }) =>
        writeManuscript(root, '开题报告', manuscript('开题报告', '第一段正文。第二段正文。'))
    })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    await clickInBody(page)
    // The pointer away from the bar before a shot: the hover name of the button
    // that was just pressed opens below it, over the menu the reader opened.
    const away = () => page.mouse.move(640, 700)

    const shot = async (name) => {
      await away()
      // The hover name of the last control the pointer was on leaves with a
      // fade; a shot taken during it carries a tooltip nothing asked for.
      await page
        .waitForFunction(
          () => {
            const tip = document.querySelector('.name-tip')
            return !tip || getComputedStyle(tip).visibility === 'hidden'
          },
          undefined,
          { timeout: 3000 }
        )
        .catch(() => undefined)
      // The save status settles 800ms after the last edit; a shot taken inside
      // that window shows 保存中 over a page that is already on disk.
      await page
        .waitForFunction(() => !document.querySelector('.manuscript-save.is-saving'), undefined, {
          timeout: 3000
        })
        .catch(() => undefined)
      await settle(page)
      // An entrance animation left running would be photographed at its first
      // frame, and an overlay at opacity 0 is a picture of nothing.
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
      await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' })
    }

    await shot(`nav-bar-1280-${theme}`)
    await press(page, '.we-bar-button[aria-label="对齐"]')
    await page.waitForSelector('.we-menu-align:not([hidden])', { timeout: 5000 })
    await shot(`nav-bar-align-1280-${theme}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('.we-menu-align')?.hidden !== false, undefined, {
      timeout: 5000
    })
    await press(page, '.we-bar-button[aria-label="插入"]')
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await shot(`nav-bar-insert-1280-${theme}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('.we-menu-insert')?.hidden !== false, undefined, {
      timeout: 5000
    })
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await shot(`nav-bar-900-${theme}`)
  }
})

// --- the right-click menu ---------------------------------------------------
//
// The audit's seventh item: a press of the right button on prose did nothing.
// These scenarios press it for real (`page.mouse.click(x, y, { button: 'right' })`)
// at coordinates measured from the text and from the picture, read the rows the
// menu drew, and — for 复制 — read the system clipboard back through Electron,
// which is what another application would paste.

const MENU = '[data-landmark="we-context-menu"]'

/** The rows the menu is showing, in order, with what each one says it can do. */
function menuRows(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-landmark="we-context-menu"] .we-menu-item')].map(
      (row) => ({
        label: row.querySelector('.we-menu-text')?.textContent ?? '',
        hint: row.querySelector('.we-menu-hint')?.textContent ?? '',
        disabled: Boolean(row.disabled),
        active: row.classList.contains('is-active')
      })
    )
  )
}

/** A real right press at a point, and the menu it must leave behind. */
async function rightClickAt(page, x, y) {
  await page.mouse.click(x, y, { button: 'right' })
  await page.waitForSelector(`${MENU}:not([hidden])`, { timeout: 5000 })
  await settle(page)
}

/** The visible box of the menu, in viewport coordinates. */
async function menuBox(page) {
  const box = await boxOf(page, MENU)
  assert.ok(box, '菜单没有盒子')
  return box
}

/** Drags across the first line of the first paragraph, as a reader selects words. */
async function selectFirstLine(page, width = 130) {
  const at = await page.evaluate((wanted) => {
    const block = document.querySelector('.we-prose p')
    if (!block) return null
    const box = block.getBoundingClientRect()
    return {
      left: Math.round(box.left + 6),
      right: Math.round(box.left + wanted),
      y: Math.round(box.top + 8)
    }
  }, width)
  assert.ok(at, '正文里没有段落')
  await page.mouse.move(at.left, at.y)
  await page.mouse.down()
  await page.mouse.move(at.right, at.y, { steps: 8 })
  await page.mouse.up()
  await settle(page)
  return at
}

test('右键菜单：正文右键出现在指针旁，↓ Enter 复制选区，点外面移动光标，Esc 关闭', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-menu-text', {
    seed: async ({ root }) =>
      writeManuscript(root, '开题报告', manuscript('开题报告', '第一段正文，选这一段。第二段正文。'))
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    const drag = await selectFirstLine(page)
    const chosen = await page.evaluate(() => window.__asideWritingEditor.selection())
    assert.ok(chosen && chosen.text.trim().length > 0, '拖选之后编辑器没有选区')

    // A press inside the selection keeps it, and the menu stands at the pointer.
    const x = drag.left + 20
    const y = drag.y
    await rightClickAt(page, x, y)
    const box = await menuBox(page)
    assert.ok(Math.abs(box.left - x) <= 2, `菜单左沿 ${Math.round(box.left)} 不在指针 ${x} 上`)
    assert.ok(box.top >= y - 2 && box.top <= y + 40, `菜单上沿 ${Math.round(box.top)} 不在指针 ${y} 下方`)
    assert.deepEqual(
      (await menuRows(page)).map((row) => row.label).slice(0, 4),
      ['剪切', '复制', '粘贴', '粘贴为纯文本']
    )
    const hints = (await menuRows(page)).slice(0, 4).map((row) => row.hint)
    assert.deepEqual(hints, ['⌘X', '⌘C', '⌘V', '⇧⌘V'])
    // 剪切 is the row a keyboard reader starts on; ↓ is 复制.
    assert.equal((await menuRows(page)).find((row) => row.active)?.label, '剪切')

    // ↓ moves the highlight, Enter runs the row: the clipboard is the fact.
    const copied = await copyWith(app, page, async () => {
      await page.keyboard.press('ArrowDown')
      assert.equal((await menuRows(page)).find((row) => row.active)?.label, '复制')
      await page.keyboard.press('Enter')
    })
    assert.equal(copied.trim(), chosen.text.trim(), `剪贴板里是 ${JSON.stringify(copied)}`)
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
      undefined,
      { timeout: 5000 }
    )

    // A press outside the selection moves the caret there, so 剪切/复制 do not
    // apply to words the reader is no longer on.
    const outsideAt = await page.evaluate(() => {
      const block = document.querySelector('.we-prose p')
      if (!block) return null
      const rect = block.getBoundingClientRect()
      // Past the end of the selected words, still on the same line.
      return { x: Math.round(rect.right - 12), y: Math.round(rect.top + 8) }
    })
    assert.ok(outsideAt, '正文里没有段落')
    await rightClickAt(page, outsideAt.x, outsideAt.y)
    const outside = await menuRows(page)
    assert.ok(!outside.some((row) => row.label === '改写'), '没有选区时菜单里还有「改写」')
    assert.equal(outside.find((row) => row.label === '剪切')?.disabled, true, '选区外右键时剪切仍可用')
    assert.equal(outside.find((row) => row.label === '复制')?.disabled, true, '选区外右键时复制仍可用')
    assert.equal(
      await page.evaluate(() => window.__asideWritingEditor.selection()),
      null,
      '选区外右键之后编辑器还有选区'
    )
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
      undefined,
      { timeout: 5000 }
    )
    // Esc gives the keyboard back to the page: the next keystroke is the reader's.
    assert.equal(
      await page.evaluate(() => Boolean(document.activeElement?.classList.contains('we-prose'))),
      true,
      'Esc 关掉菜单之后焦点没有回到正文'
    )

    // A press on the page closes it too.
    await rightClickAt(page, outsideAt.x, outsideAt.y)
    const pagePoint = await page.evaluate(() => {
      const block = document.querySelector('.we-scroll')
      const rect = block.getBoundingClientRect()
      return { x: Math.round(rect.left + 20), y: Math.round(rect.bottom - 120) }
    })
    await page.mouse.click(pagePoint.x, pagePoint.y)
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
      undefined,
      { timeout: 5000 }
    )

    // With words selected the menu ends with 改写, behind its own hairline, and
    // the row opens the same request row the selection chip opens — the chip
    // itself was dismissed by the press that opened the menu.
    const again = await selectFirstLine(page)
    await rightClickAt(page, again.left + 20, again.y)
    const withSelection = await menuRows(page)
    assert.equal(withSelection.at(-1)?.label, '改写', `末组不是「改写」：${withSelection.map((row) => row.label).join(' / ')}`)
    assert.equal(
      await page.evaluate(
        () => document.querySelectorAll('[data-landmark="we-context-menu"] .we-menu-sep').length
      ),
      1,
      '「改写」前没有一条分隔线'
    )
    await pressRow(page, MENU, '改写')
    await page.waitForSelector('.rewrite-preset', { timeout: 5000 })
    assert.equal(
      await page.evaluate(() => window.__asideWritingEditor.selection() !== null),
      true,
      '打开改写请求行之后选区丢了'
    )
    const presets = await page.evaluate(() =>
      [...document.querySelectorAll('.rewrite-preset')].map((button) => button.textContent?.trim())
    )
    assert.deepEqual(presets, ['润色', '精简', '译成英文', '译成中文'], '不是浮钮「改写」的那一行')
  } catch (error) {
    console.log(await app.screenshot('writing-nav-menu-text-fail'))
    throw error
  }
})

test('右键菜单：图片选中并给出图片组，表格给出表格组，贴右下角翻转不出界', { timeout: 120_000 }, async (t) => {
  const picture = readFileSync(join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'assets', 'pipeline.png'))
  const { app, page } = await boot(t, 'writing-nav-menu-objects', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '图表文稿', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'title', content: [{ type: 'text', text: '图表文稿' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '第一段正文。' }] },
            {
              type: 'figure',
              attrs: { id: 'fig-menu' },
              content: [
                { type: 'image', attrs: { src: 'assets/pipeline.png', alt: '示意图', width: 480, height: 200 } },
                { type: 'figure_caption', content: [{ type: 'text', text: '示意图' }] }
              ]
            },
            {
              type: 'table_block',
              attrs: { id: 'tab-menu' },
              content: [
                { type: 'table_caption', content: [{ type: 'text', text: '表题' }] },
                {
                  type: 'table',
                  content: [
                    {
                      type: 'table_row',
                      content: [
                        { type: 'table_header', content: [{ type: 'paragraph', content: [{ type: 'text', text: '甲' }] }] },
                        { type: 'table_header', content: [{ type: 'paragraph', content: [{ type: 'text', text: '乙' }] }] }
                      ]
                    },
                    {
                      type: 'table_row',
                      content: [
                        { type: 'table_cell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '丙' }] }] },
                        { type: 'table_cell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '丁' }] }] }
                      ]
                    }
                  ]
                }
              ]
            },
            { type: 'paragraph', content: [{ type: 'text', text: '最后一段正文。' }] },
            // Enough page to scroll: the edge case below needs the last line at
            // the bottom of the pane, not the top of a short document.
            ...Array.from({ length: 40 }, (_, index) => ({
              type: 'paragraph',
              content: [{ type: 'text', text: `第 ${index + 1} 段填充正文。` }]
            }))
          ]
        }
      })
      await writeFile(join(dir, 'assets', 'pipeline.png'), picture)
      return dir
    }
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '图表文稿')
    await page.waitForFunction(
      () => {
        const image = document.querySelector('[data-landmark="we-image"] img')
        return Boolean(image && image.getAttribute('src')?.includes('pipeline.png'))
      },
      undefined,
      { timeout: 10000 }
    )
    await settle(page)

    const picture_box = await page.evaluate(() => {
      const image = document.querySelector('[data-landmark="we-image"] img')
      if (!image) return null
      const rect = image.getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    })
    assert.ok(picture_box, '页面上没有图片')
    await rightClickAt(page, picture_box.x, picture_box.y)
    // A press on the picture selects the figure, which is what the picture's rows
    // act on.
    assert.equal(
      await page.evaluate(() => Boolean(document.querySelector('figure.ProseMirror-selectednode'))),
      true,
      '右键图片没有选中 figure'
    )
    const imageRows = (await menuRows(page)).map((row) => row.label)
    assert.deepEqual(imageRows.slice(0, 4), ['剪切', '复制', '粘贴', '粘贴为纯文本'])
    assert.ok(imageRows.includes('替换图片'), `图片组没有出现在菜单里：${imageRows.join(' / ')}`)
    assert.ok(imageRows.includes('删除'), `图片组没有出现在菜单里：${imageRows.join(' / ')}`)
    // 改写 asks for a new version of a *passage*: pressing a picture is a node
    // selection, so there is nothing to rewrite and the row must not be offered.
    assert.ok(!imageRows.includes('改写'), `右键图片的菜单里出现了「改写」：${imageRows.join(' / ')}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
      undefined,
      { timeout: 5000 }
    )

    // A press in a table cell offers the table's nine rows, not the picture's.
    const cell = await page.evaluate(() => {
      const cellElement = document.querySelector('.we-prose table td, .we-prose table th')
      if (!cellElement) return null
      const rect = cellElement.getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    })
    assert.ok(cell, '页面上没有表格单元格')
    await rightClickAt(page, cell.x, cell.y)
    const tableRows = (await menuRows(page)).map((row) => row.label)
    assert.ok(tableRows.includes('删除表格'), `表格组没有出现在菜单里：${tableRows.join(' / ')}`)
    assert.ok(!tableRows.includes('替换图片'), `表格的菜单里出现了图片组：${tableRows.join(' / ')}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
      undefined,
      { timeout: 5000 }
    )

    // 贴右下角：scroll one line down to the bottom of the pane, where a menu
    // below the pointer would not fit; it must grow upward and be pulled back
    // inside the pane.
    const bottom = await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' })
      const pane = scroller.getBoundingClientRect()
      const blocks = [...document.querySelectorAll('.we-prose p')]
      // The lowest line that is clear of the page's bottom padding: the line the
      // reader's press has to land on, twelve pixels above the pane's edge.
      const block =
        [...blocks].reverse().find((node) => node.getBoundingClientRect().bottom < pane.bottom - 20) ?? blocks.at(-1)
      const rect = block.getBoundingClientRect()
      scroller.scrollTo({
        top: scroller.scrollTop + (rect.bottom - (pane.bottom - 12)),
        behavior: 'instant'
      })
      const after = block.getBoundingClientRect()
      return { x: Math.round(after.right - 6), y: Math.round(after.bottom - 6) }
    })
    await settle(page)
    await rightClickAt(page, bottom.x, bottom.y)
    const edge = await menuBox(page)
    const pane = await page.evaluate(() => {
      const rect = document.querySelector('.we-scroll').getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    })
    assert.equal(
      await page.evaluate(() => document.querySelector('[data-landmark="we-context-menu"]')?.dataset.side),
      'above',
      '下方放不下时菜单没有翻到上方'
    )
    assert.ok(edge.left >= pane.left - 0.5, `菜单左沿 ${Math.round(edge.left)} 越过了窗格 ${Math.round(pane.left)}`)
    assert.ok(edge.right <= pane.right + 0.5, `菜单右沿 ${Math.round(edge.right)} 越过了窗格 ${Math.round(pane.right)}`)
    assert.ok(edge.top >= pane.top - 0.5, `菜单上沿 ${Math.round(edge.top)} 越过了窗格 ${Math.round(pane.top)}`)
    assert.ok(edge.bottom <= pane.bottom + 0.5, `菜单下沿 ${Math.round(edge.bottom)} 越过了窗格 ${Math.round(pane.bottom)}`)

    // A scroll closes it: the menu stands at the pointer, and after the page
    // moved it no longer points at the line it was opened on.
    await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      scroller.scrollTo({ top: scroller.scrollTop - 120, behavior: 'instant' })
    })
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-context-menu"]')?.hidden !== false,
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await app.screenshot('writing-nav-menu-objects-fail'))
    throw error
  }
})

test('右键菜单截图（浅 / 深，正文与选区）', { timeout: 120_000, skip: !SHOTS }, async (t) => {
  const dir = '/tmp/aside-e2e/shots'
  await mkdir(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    const { page } = await boot(t, `writing-nav-menu-shots-${theme}`, {
      theme,
      seed: async ({ root }) =>
        writeManuscript(root, '开题报告', manuscript('开题报告', '第一段正文，选这一段。第二段正文。'))
    })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')

    const shot = async (name) => {
      await settle(page)
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
      await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' })
    }

    // 正文：no selection, 剪切/复制 disabled.
    const body = await page.evaluate(() => {
      const block = document.querySelector('.we-prose p')
      const rect = block.getBoundingClientRect()
      return { x: Math.round(rect.left + 80), y: Math.round(rect.top + 8) }
    })
    await rightClickAt(page, body.x, body.y)
    await shot(`nav-menu-body-${theme}`)
    await page.keyboard.press('Escape')

    // 选区：the clipboard rows enabled, 复制 highlighted after one ↓.
    const drag = await selectFirstLine(page)
    await rightClickAt(page, drag.left + 20, drag.y)
    await page.keyboard.press('ArrowDown')
    await shot(`nav-menu-selection-${theme}`)
    await page.keyboard.press('Escape')
  }
})

test('右键菜单：粘贴与 ⌘V 产出同一份文档，各只出一份；粘贴为纯文本不带标记', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-menu-paste', {
    seed: async ({ root }) =>
      writeManuscript(root, '开题报告', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '第一段正文。' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '第二段正文。' }] }
          ]
        }
      })
  })
  /** Puts HTML and its text flavour on the system clipboard, as another app would. */
  const writeClipboard = async ({ html, text }) => {
    await app.app.evaluate(
      async ({ clipboard, ClipboardItem }, data) => {
        await clipboard.write([new ClipboardItem({ 'text/plain': data.text, 'text/html': data.html })])
      },
      { html, text }
    )
  }
  /** Every text node whose words are `needle`, in document order. */
  const textNodesWith = (json, needle) => {
    const found = []
    const walk = (node) => {
      if (node.type === 'text' && node.text.includes(needle)) found.push(node)
      for (const child of node.content ?? []) walk(child)
    }
    walk(json)
    return found
  }
  const documentJson = () =>
    page.evaluate(() => window.__asideWritingEditor.getManuscript().doc.toJSON())
  const clickParagraph = async (index) => {
    const at = await page.evaluate((which) => {
      const blocks = [...document.querySelectorAll('.we-prose p')]
      const block = blocks[which]
      const rect = block.getBoundingClientRect()
      return { x: Math.round(rect.left + 20), y: Math.round(rect.top + 8) }
    }, index)
    await page.mouse.click(at.x, at.y)
    await settle(page)
    return at
  }
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')

    // The reference door: ⌘V into the first paragraph.
    await writeClipboard({ html: '<b>粘贴甲</b>', text: '粘贴甲' })
    await clickParagraph(0)
    await page.keyboard.press('Meta+v')
    await page.waitForFunction(
      () => JSON.stringify(window.__asideWritingEditor.getManuscript().doc.toJSON()).includes('粘贴甲'),
      undefined,
      { timeout: 5000 }
    )
    const [fromKey] = textNodesWith(await documentJson(), '粘贴甲')
    assert.ok(fromKey, '⌘V 没有把剪贴板写进正文')

    // The menu's door: the same clipboard, a press of the right button and the
    // row the menu starts on when nothing is selected.
    const at = await clickParagraph(1)
    await rightClickAt(page, at.x, at.y)
    assert.equal((await menuRows(page)).find((row) => row.active)?.label, '粘贴')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => {
        const json = window.__asideWritingEditor.getManuscript().doc.toJSON()
        let count = 0
        const walk = (node) => {
          if (node.type === 'text' && node.text.includes('粘贴甲')) count += 1
          for (const child of node.content ?? []) walk(child)
        }
        walk(json)
        return count === 2
      },
      undefined,
      { timeout: 5000 }
    )
    const both = textNodesWith(await documentJson(), '粘贴甲')
    assert.equal(both.length, 2, `一次 ⌘V、一次菜单粘贴之后共 ${both.length} 份`)
    // The two doors reach the same handlers: same words, same mark.
    assert.deepEqual(both[0], fromKey, '菜单粘贴和 ⌘V 写出的节点不一样')
    assert.deepEqual(both[1], fromKey, '菜单粘贴写出的节点和 ⌘V 不一样')

    // 粘贴为纯文本: one ↓ from 粘贴, and the same words land without the mark.
    await writeClipboard({ html: '<b>粘贴乙</b>', text: '粘贴乙' })
    await clickParagraph(1)
    await rightClickAt(page, at.x, at.y)
    await page.keyboard.press('ArrowDown')
    assert.equal((await menuRows(page)).find((row) => row.active)?.label, '粘贴为纯文本')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => JSON.stringify(window.__asideWritingEditor.getManuscript().doc.toJSON()).includes('粘贴乙'),
      undefined,
      { timeout: 5000 }
    )
    const [plain] = textNodesWith(await documentJson(), '粘贴乙')
    assert.equal(plain?.marks ?? undefined, undefined, '纯文本粘贴带上了标记')
  } catch (error) {
    console.log(await app.screenshot('writing-nav-menu-paste-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

// --- the page's zoom --------------------------------------------------------
//
// The zoom is the file reader's (`src/renderer/src/zoom.ts`): the same stops,
// the same ⌘= / ⌘- / ⌘0, the same `− 100% +` control as a PDF's head. What is
// new is that the thing behind it is a live editor, so the check cannot stop at
// "the head says 150%": at a scale the page must still put the caret under the
// character the reader pressed (`posAtCoords`), select the characters they
// dragged over, and keep its page breaks where they were. The paper is painted
// with `transform`, not re-laid out, which is what those checks are for.

/** The page's painted width, in client pixels. */
const pageWidth = (page) =>
  page.evaluate(() => document.querySelector('.we-page').getBoundingClientRect().width)

/**
 * ⌘= until the paper is painted at `target` or more.
 *
 * From `auto` the next stop is counted from what is on screen — a page fitted at
 * 70% goes to 80%, not to 125% — so a test that wants 150% cannot name a number
 * of presses: it presses until the scale is there, which is also what a reader
 * does.
 */
async function zoomUpTo(page, target) {
  for (let press = 0; press < 8; press += 1) {
    if ((await zoomState(page)).value >= target - 0.001) return
    await page.keyboard.press('Meta+=')
    await settle(page)
  }
  assert.fail(`⌘= 按了八次也没到 ${target * 100}%`)
}

/**
 * The paper's own layout width — A4 at 96dpi — which the zoom paints at its
 * factor. `pageAtZoom(page, base, f)` then means "painted at f", whatever the
 * pane: the paper is laid out once and scaled, so this is the number every zoom
 * assertion is a multiple of.
 */
const paperLayout = (page) =>
  page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.we-page')).width))

/** The zoom painted now, and whether the reader chose it. */
const zoomState = (page) =>
  page.evaluate(() => {
    const root = document.querySelector('.we')
    return { value: Number(root?.dataset.zoom ?? 0), mode: root?.dataset.zoomMode ?? '' }
  })

/** The percentage the head prints, e.g. "150%". */
const zoomLabel = (page) =>
  page.evaluate(() => document.querySelector('[data-landmark="we-zoom"] .file-zoom-value')?.textContent ?? '')

/** Waits until the page has been painted at `factor` times its fit width. */
async function pageAtZoom(page, base, factor) {
  await page.waitForFunction(
    ({ wanted, fit }) => {
      const pageEl = document.querySelector('.we-page')
      if (!pageEl) return false
      const width = pageEl.getBoundingClientRect().width
      return Math.abs(width - fit * wanted) <= 1.5
    },
    { wanted: factor, fit: base },
    { timeout: 5000 }
  )
}

/**
 * Every top-level block's top inside the page, in the page's own CSS pixels.
 *
 * Zooming paints the page larger; it must not re-wrap the text, which would
 * move the page breaks. Dividing the client-pixel top by the painted scale is
 * the same number before and after a zoom when no break moved.
 */
const blockTops = (page) =>
  page.evaluate(() => {
    const pageEl = document.querySelector('.we-page')
    const rect = pageEl.getBoundingClientRect()
    const scale = rect.width / parseFloat(getComputedStyle(pageEl).width)
    return [...document.querySelectorAll('.we-prose > *')].map(
      (node) => Math.round(((node.getBoundingClientRect().top - rect.top) / scale) * 100) / 100
    )
  })

/** The first body paragraph with a text node long enough to click and drag in. */
const zoomText = (page) =>
  page.evaluate(() => {
    for (const p of document.querySelectorAll('.we-prose p')) {
      for (const node of p.childNodes) {
        if (node.nodeType === 3 && node.textContent.length >= 30) {
          const box = (from, to) => {
            const range = document.createRange()
            range.setStart(node, from)
            range.setEnd(node, to)
            const rect = [...range.getClientRects()][0]
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
          }
          return { text: node.textContent, char: box(5, 6), from: box(2, 3), to: box(10, 11) }
        }
      }
    }
    return null
  })

test('缩放：⌘= 两次纸面按档位变宽、页头是同一档，⌘0 复原，重开文稿还是那一档', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-zoom', {
    // Enough page to paginate: a page break that moves under a zoom is the
    // failure this document is here to catch.
    seed: async ({ root }) =>
      writeManuscript(root, '开题报告', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
            ...Array.from({ length: 30 }, (_, index) => ({
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `第 ${index + 1} 段正文，长文档的排版一直是写作工具的核心难题，传统方法把结构和样式分开保存，导致同一份内容在不同软件里出现格式错乱。`
                }
              ]
            }))
          ]
        }
      })
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    // A4's width, not what is on screen: with the paper pinned to A4 and fitted
    // to the pane, the painted width at 100% is the number a scale is a multiple
    // of, and the fit is what the page opens at.
    const base = await paperLayout(page)
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-zoom"]') !== null,
      undefined,
      { timeout: 5000 }
    )
    const opened = await zoomState(page)
    assert.equal(opened.mode, 'auto', '新文稿不是从适应宽度开始')
    assert.equal(await zoomLabel(page), `${Math.round(opened.value * 100)}%`, '页头写的不是画出来的')
    assert.equal(
      await page.evaluate(() => document.querySelector('.we')?.dataset.zoom),
      String(opened.value),
      '编辑器根上没有缩放因子'
    )
    const tops = await blockTops(page)
    // The reader's zoom lives on the page head, in the slot the file head gives
    // it, and it is reachable: the control's own box, inside the window.
    const control = await boxOf(page, '[data-landmark="we-zoom"]')
    assert.ok(control, '页头没有缩放控件')
    assert.ok(control.width >= 60 && control.height >= 20, `缩放控件只有 ${Math.round(control.width)}×${Math.round(control.height)}`)
    assert.ok(control.right <= 1280 && control.left >= 0, '缩放控件出了窗口')

    // 一档一档地走：from the fit, ⌘= takes the next stop up, and the paper
    // follows the number. No stop is skipped on the way.
    const stops = []
    for (let press = 0; press < 8; press += 1) {
      await page.keyboard.press('Meta+=')
      await settle(page)
      const step = await zoomState(page)
      stops.push(step.value)
      if (step.value >= 2 - 0.001) break
    }
    assert.equal(
      stops.includes(1.25) && stops.includes(1.5) && stops.includes(2),
      true,
      `⌘= 没有一档一档地走：${stops.join(' → ')}`
    )
    assert.equal(
      stops.every((value, index) => index === 0 || value > stops[index - 1]),
      true,
      `⌘= 的档位有重复或倒着走：${stops.join(' → ')}`
    )
    assert.equal((await zoomState(page)).mode, 'number', '连按 ⌘= 之后还是适应宽度')
    // Back to 150% for the rest of the run.
    await page.keyboard.press('Meta+0')
    await settle(page)
    await zoomUpTo(page, 1.5)
    await pageAtZoom(page, base, 1.5)
    assert.equal(await zoomLabel(page), '150%', '页头写的不是画出来的')
    assert.equal(
      await page.evaluate(() => document.querySelector('.we')?.dataset.zoom),
      '1.5',
      '缩放之后编辑器根上的因子不是 1.5'
    )
    // The text was painted, not re-laid out: every block sits where it sat at
    // fit, so no page break moved with the zoom.
    const topsAtZoom = await blockTops(page)
    assert.equal(topsAtZoom.length, tops.length)
    const moved = tops.findIndex((top, index) => Math.abs(top - topsAtZoom[index]) > 0.5)
    assert.equal(
      moved,
      -1,
      `第 ${moved + 1} 块在 150% 下从 ${tops[moved]} 移到了 ${topsAtZoom[moved]}`
    )

    // Past the pane, the page overflows sideways and the scroller can reach it;
    // the left edge stays reachable because the page keeps it at 0 (`pageOrigin`).
    const sideways = await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      const pageEl = document.querySelector('.we-page')
      // `scroll-behavior: smooth` would animate these, and a rect read in the
      // same frame as the assignment would be the rect of where the page was.
      scroller.scrollTo({ left: 0, behavior: 'instant' })
      const left = pageEl.getBoundingClientRect().left
      scroller.scrollTo({ left: scroller.scrollWidth, behavior: 'instant' })
      const moved = pageEl.getBoundingClientRect().left
      const reached = scroller.scrollLeft
      scroller.scrollTo({ left: 0, behavior: 'instant' })
      return {
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        left,
        moved,
        reached
      }
    })
    assert.ok(sideways.scrollWidth > sideways.clientWidth + 1, '150% 时纸面没有出现横向滚动')
    assert.ok(sideways.reached > 1, '150% 时横向滚动量是 0')
    assert.ok(sideways.left - sideways.moved > 1, '横向滚动没有把纸面移进视野')
    assert.ok(sideways.left >= 0, `150% 时纸的左沿在 ${Math.round(sideways.left)}，左边有够不到的空白`)

    // Every stop is on the head's own buttons too, and ⌘0 goes back to fit: the
    // percentage on the head is whatever the pane fits, not 100%.
    await press(page, '[data-landmark="we-zoom"] [aria-label="放大"]')
    await pageAtZoom(page, base, 2)
    assert.equal(await zoomLabel(page), '200%', '页头的「放大」没有走到下一档')
    await page.keyboard.press('Meta+0')
    await settle(page)
    const backToFit = await zoomState(page)
    assert.equal(backToFit.mode, 'auto', '⌘0 没有回到适应宽度')
    await pageAtZoom(page, base, backToFit.value)
    assert.equal(
      await zoomLabel(page),
      `${Math.round(backToFit.value * 100)}%`,
      '⌘0 之后页头写的不是画出来的'
    )
    const scrollerFits = await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      return scroller.scrollWidth - scroller.clientWidth
    })
    assert.ok(scrollerFits <= 1, `⌘0 回到适应宽度后还有横向滚动 ${scrollerFits}px`)

    // The manuscript's own scale: one stop up, leave, come back.
    await zoomUpTo(page, 1.25)
    assert.equal((await zoomState(page)).mode, 'number', '⌘= 之后还是适应宽度')
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await page.locator('.manuscript-row .library-main').first().click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await settle(page)
    await pageAtZoom(page, base, 1.25)
    assert.equal(await zoomLabel(page), '125%', '重开文稿之后缩放没有记住')

    // The narrow window: the head row takes the control without overflowing, and
    // the control is still a real press, not a label clipped by the row.
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await settle(page)
    const narrow = await page.evaluate(() => {
      const row = document.querySelector('.manuscript-head-row')
      const element = document.querySelector('[data-landmark="we-zoom"]')
      const box = element.getBoundingClientRect()
      const hit = document.elementFromPoint(
        Math.round(box.left + box.width / 2),
        Math.round(box.top + box.height / 2)
      )
      return {
        scrollWidth: row.scrollWidth,
        clientWidth: row.clientWidth,
        box: { left: box.left, right: box.right, width: box.width, height: box.height },
        lands: Boolean(hit && (hit === element || element.contains(hit)))
      }
    })
    assert.ok(
      narrow.scrollWidth <= narrow.clientWidth + 1,
      `900 宽：页头横向溢出 ${narrow.scrollWidth - narrow.clientWidth}px`
    )
    assert.ok(narrow.box.width >= 60 && narrow.box.height >= 20, '900 宽：缩放控件被压扁了')
    assert.ok(narrow.box.left >= 0 && narrow.box.right <= 900, '900 宽：缩放控件出了窗口')
    assert.equal(narrow.lands, true, '900 宽：缩放控件中心按不到它自己')
  } catch (error) {
    console.log(await app.screenshot('writing-nav-zoom-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('缩放 150%：真实点击某个字，光标落在它旁边；拖选选中的就是拖过的字', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-zoom-hit', {
    seed: async ({ root }) =>
      writeManuscript(
        root,
        '开题报告',
        manuscript(
          '开题报告',
          '长文档的排版一直是写作工具的核心难题。传统方法把结构和样式分开保存，导致同一份内容在不同软件里出现格式错乱。基于结构化文档的方案把两者放在同一棵树里，导出时再按目标格式翻译。'
        )
      )
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    const base = await paperLayout(page)
    // The caret is in the prose before the zoom: the anchor is the line the
    // reader is writing, which is what has to stay put.
    await clickInBody(page)
    const caretBefore = await page.evaluate(() => {
      const selection = document.getSelection()
      const box = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
      return box ? { x: box.left, y: box.top } : null
    })
    assert.ok(caretBefore, '点击正文之后没有光标')
    await zoomUpTo(page, 1.5)
    await pageAtZoom(page, base, 1.5)
    const caretAfter = await page.evaluate(() => {
      const selection = document.getSelection()
      const box = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
      return box ? { x: box.left, y: box.top } : null
    })
    assert.ok(caretAfter, '缩放之后光标不见了')
    assert.ok(
      Math.abs(caretAfter.y - caretBefore.y) <= 2,
      `缩放时光标那一行没有停住：${Math.round(caretBefore.y)} → ${Math.round(caretAfter.y)}`
    )

    // Scroll the target paragraph to the middle without animation, then measure
    // the characters *now*: a rect read before a smooth scroll is a rect of the
    // wrong words.
    const text = await page.evaluate(() => {
      for (const p of document.querySelectorAll('.we-prose p')) {
        for (const node of p.childNodes) {
          if (node.nodeType === 3 && node.textContent.length >= 30) {
            p.scrollIntoView({ block: 'center', behavior: 'instant' })
            return { length: node.textContent.length }
          }
        }
      }
      return null
    })
    assert.ok(text, '正文里没有可以点的字')
    await settle(page)
    const at = await zoomText(page)
    assert.ok(at, '缩放后量不到字的位置')

    // A real press a quarter into character 5. The caret must be *between* 5
    // and 6 — the boundary next to the character that was pressed — not a
    // character somewhere else, which is what a scale-blind hit test gives.
    const x = Math.round(at.char.left + (at.char.right - at.char.left) * 0.25)
    const y = Math.round(at.char.top + (at.char.bottom - at.char.top) / 2)
    const hit = await page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y)
      return { inProse: Boolean(element?.closest('.we-prose')), tag: element?.tagName }
    }, { x, y })
    assert.equal(hit.inProse, true, `150% 时 (${x}, ${y}) 上不是正文：${hit.tag}`)
    await page.mouse.click(x, y)
    await settle(page)
    const caret = await page.evaluate(() => {
      const selection = document.getSelection()
      const node = selection?.anchorNode
      if (!node || node.nodeType !== 3) return null
      return { text: node.textContent, offset: selection.anchorOffset }
    })
    assert.ok(caret, '150% 时点击正文之后没有光标')
    assert.equal(caret.offset, 5, `150% 时点在第五个字上，光标却在 ${caret.offset}`)
    assert.ok(caret.text.startsWith(at.text.slice(0, 20)), '光标落在别的段落里')

    // Drag from the left edge of character 2 to the right edge of character 10:
    // the words in between are exactly what the reader dragged over.
    await page.mouse.move(Math.round(at.from.left + 1), Math.round((at.from.top + at.from.bottom) / 2))
    await page.mouse.down()
    await page.mouse.move(Math.round(at.to.right - 1), Math.round((at.to.top + at.to.bottom) / 2), { steps: 10 })
    await page.mouse.up()
    await settle(page)
    const dragged = await page.evaluate(() => window.__asideWritingEditor.selection())
    assert.equal(dragged?.text, at.text.slice(2, 11), `拖选得到「${dragged?.text}」`)

    // 67%: the paper is smaller than the pane and centred in it; the same press
    // still lands on the same character. Walking down from fit passes 80% on the
    // way, and every stop on the way is a real scale.
    await page.keyboard.press('Meta+0')
    await settle(page)
    const walk = []
    for (let press = 0; press < 8; press += 1) {
      await page.keyboard.press('Meta+-')
      await settle(page)
      const step = await zoomState(page)
      walk.push(step.value)
      if (step.value <= 0.67 + 0.001) break
    }
    // Which stops are on the way depends on where the fit put the page (a pane
    // that fits it at 70% has 80% behind it); that the walk only goes down, one
    // stop per press, does not.
    assert.equal(
      walk.every((value, index) => index === 0 || value < walk[index - 1]),
      true,
      `⌘- 的档位有重复或倒着走：${walk.join(' → ')}`
    )
    await pageAtZoom(page, base, 0.67)
    assert.equal(await zoomLabel(page), '67%', `一路 ⌘- 之后页头不是 67%`)
    const centred = await page.evaluate(() => {
      const pageEl = document.querySelector('.we-page')
      const scroller = document.querySelector('.we-scroll')
      const pageBox = pageEl.getBoundingClientRect()
      const scrollBox = scroller.getBoundingClientRect()
      return {
        pageCentre: pageBox.left + pageBox.width / 2,
        paneCentre: scrollBox.left + scrollBox.width / 2
      }
    })
    assert.ok(
      Math.abs(centred.pageCentre - centred.paneCentre) <= 1.5,
      `67% 时纸面没有居中：${Math.round(centred.pageCentre)} / ${Math.round(centred.paneCentre)}`
    )

    // The same press still lands on the same character at 67%.
    const small = await zoomText(page)
    assert.ok(small, '67% 时量不到字的位置')
    const smallX = Math.round(small.char.left + (small.char.right - small.char.left) * 0.25)
    const smallY = Math.round(small.char.top + (small.char.bottom - small.char.top) / 2)
    await page.mouse.click(smallX, smallY)
    await settle(page)
    const smallCaret = await page.evaluate(() => {
      const selection = document.getSelection()
      const node = selection?.anchorNode
      if (!node || node.nodeType !== 3) return null
      return { text: node.textContent, offset: selection.anchorOffset }
    })
    assert.equal(smallCaret?.offset, 5, `67% 时点在第五个字上，光标却在 ${smallCaret?.offset}`)

    // A trackpad pinch is a ctrl+wheel; the pointer is the eye, so the word
    // under it stays under it.
    await page.keyboard.press('Meta+0')
    await settle(page)
    await pageAtZoom(page, base, (await zoomState(page)).value)
    const pinchAt = await page.evaluate(() => {
      const p = document.querySelector('.we-prose p')
      const node = [...p.childNodes].find((child) => child.nodeType === 3)
      const range = document.createRange()
      range.setStart(node, 12)
      range.setEnd(node, 13)
      const box = [...range.getClientRects()][0]
      return { x: Math.round(box.left + 2), y: Math.round(box.top + box.height / 2) }
    })
    const beforePinch = await pageWidth(page)
    await page.mouse.move(pinchAt.x, pinchAt.y)
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -100)
    await page.keyboard.up('Control')
    await settle(page)
    const pinched = await pageWidth(page)
    assert.ok(
      pinched > beforePinch + 2,
      `触控板捏合没有放大纸面：${Math.round(beforePinch)} → ${Math.round(pinched)}`
    )
    // A pinch is a number the reader drew, so the page stops following the pane.
    assert.equal((await zoomState(page)).mode, 'number', '捏合之后还在跟着窗格')
    const underPointer = await page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y)
      return Boolean(element?.closest('.we-prose'))
    }, pinchAt)
    assert.equal(underPointer, true, '捏合之后指针下不是正文了')
    // The pointer is the eye: the character that was under it is still under it.
    const afterPinch = await page.evaluate(() => {
      const p = document.querySelector('.we-prose p')
      const node = [...p.childNodes].find((child) => child.nodeType === 3)
      const range = document.createRange()
      range.setStart(node, 12)
      range.setEnd(node, 13)
      const box = [...range.getClientRects()][0]
      return box ? box.left : null
    })
    assert.ok(afterPinch !== null, '捏合之后量不到指针下的字了')
    assert.ok(
      Math.abs(afterPinch + 2 - pinchAt.x) <= 3,
      `捏合没有以指针为中心：字从 ${pinchAt.x} 移到了 ${Math.round(afterPinch + 2)}`
    )
  } catch (error) {
    console.log(await app.screenshot('writing-nav-zoom-hit-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('缩放截图（67% / 150%，浅 / 深）', { timeout: 180_000, skip: !SHOTS }, async (t) => {
  const dir = '/tmp/aside-e2e/shots'
  await mkdir(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    const { page } = await boot(t, `writing-nav-zoom-shots-${theme}`, {
      theme,
      seed: async ({ root }) =>
        writeManuscript(
          root,
          '开题报告',
          manuscript(
            '开题报告',
            '长文档的排版一直是写作工具的核心难题。传统方法把结构和样式分开保存，导致同一份内容在不同软件里出现格式错乱。基于结构化文档的方案把两者放在同一棵树里，导出时再按目标格式翻译。'
          )
        )
    })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    await clickInBody(page)
    const base = await paperLayout(page)

    const shot = async (name) => {
      // The pointer away from the head: a hover name over the control would be
      // in the picture but not in the page.
      await page.mouse.move(640, 700)
      await page
        .waitForFunction(
          () => !document.querySelector('.name-tip') || getComputedStyle(document.querySelector('.name-tip')).visibility === 'hidden',
          undefined,
          { timeout: 3000 }
        )
        .catch(() => undefined)
      await settle(page)
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
      await page.screenshot({ path: join(dir, `${name}-${theme}.png`), animations: 'disabled' })
    }

    await page.keyboard.press('Meta+0')
    await settle(page)
    // The fit at 1280 is about 70%, so 67% is one stop down from it and 50% is
    // the next: a fixed number of presses is a guess about the pane. Press
    // until the stop is reached, which is also what a reader does.
    for (let press = 0; press < 8; press += 1) {
      if ((await zoomState(page)).value <= 0.67 + 0.001) break
      await page.keyboard.press('Meta+-')
      await settle(page)
    }
    await pageAtZoom(page, base, 0.67)
    await shot('nav-zoom-67')
    await page.keyboard.press('Meta+0')
    await settle(page)
    await zoomUpTo(page, 1.5)
    await pageAtZoom(page, base, 1.5)
    await shot('nav-zoom-150')
  }
})

// --- 适应宽度 ---------------------------------------------------------------
//
// The paper is A4 at every window (the pagination group pinned it; the exporters
// print the same page), so a pane narrower than 210mm cannot show it whole at
// 100%. The default state is `auto`: the column — the paper and the desk beside
// it — is fitted to the pane with `transform`, and the page head, the toolbar and
// the selection band are sized to the paper that was painted, so the four of them
// share one left and one right edge at every width. A scale the reader chose
// (⌘=, the head's +, a pinch) stops following the pane; ⌘0 returns to `auto`.
//
// What is measured here is the painted page against the pane, at four widths and
// with the right column open and closed: the column fits, the bands are the
// paper's own edges, and nothing is clipped or scrollable sideways.

/** The painted paper, the pane and the three bands, in client pixels. */
const columnOf = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const node = document.querySelector(selector)
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, width: rect.width }
    }
    const scroller = document.querySelector('.we-scroll')
    const root = document.querySelector('.we')
    const paper = document.querySelector('.we-page')
    return {
      win: window.innerWidth,
      zoom: Number(root?.dataset.zoom ?? 0),
      mode: root?.dataset.zoomMode ?? '',
      label: document.querySelector('[data-landmark="we-zoom"] .file-zoom-value')?.textContent ?? '',
      paper: box('.we-page'),
      paperLayout: parseFloat(getComputedStyle(paper).width),
      bar: box('.we-bar'),
      head: box('.manuscript-head-row'),
      actions: box('.we-actions'),
      pane: (() => {
        const rect = scroller.getBoundingClientRect()
        const style = getComputedStyle(scroller)
        return {
          left: rect.left + parseFloat(style.paddingLeft),
          right: rect.left + scroller.clientWidth - parseFloat(style.paddingRight),
          width: scroller.clientWidth,
          content: scroller.scrollWidth,
          scrollLeft: scroller.scrollLeft
        }
      })()
    }
  })

test('适应宽度：纸面按窗格缩到整列可见，页眉、工具条、选择行与纸共用左右边，不裁不横滚', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-fit', {
    seed: async ({ root }) =>
      writeManuscript(
        root,
        '开题报告',
        manuscript(
          '开题报告',
          '长文档的排版一直是写作工具的核心难题。传统方法把结构和样式分开保存，导致同一份内容在不同软件里出现格式错乱。基于结构化文档的方案把两者放在同一棵树里，导出时再按目标格式翻译。'
        )
      )
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    await page.waitForFunction(
      () => document.querySelector('[data-landmark="we-zoom"]') !== null,
      undefined,
      { timeout: 5000 }
    )

    const seen = []
    const check = async (label) => {
      await settle(page)
      const column = await columnOf(page)
      seen.push({ label, column })
      const where = `${label} @${column.win}`
      assert.equal(column.mode, 'auto', `${where}：新文稿／⌘0 之后不是适应宽度`)
      assert.equal(column.zoom > 0 && column.zoom <= 1, true, `${where}：缩放因子 ${column.zoom}`)
      assert.ok(
        Math.abs(column.paperLayout - (21 * 96) / 2.54) <= 1,
        `${where}：纸面的版式宽 ${column.paperLayout} 不是 A4`
      )
      assert.ok(
        Math.abs(column.paper.width - column.paperLayout * column.zoom) <= 1,
        `${where}：纸面画出来的宽 ${column.paper.width} 不是 ${column.paperLayout}×${column.zoom}`
      )
      // 每一条边：the paper is the column, so the head, the toolbar and the
      // selection row are the paper's own left and right edge (±1).
      for (const band of ['head', 'bar', 'actions']) {
        assert.ok(column[band], `${where}：没有 ${band}`)
        assert.ok(
          Math.abs(column[band].left - column.paper.left) <= 1,
          `${where}：${band} 左 ${Math.round(column[band].left)} ≠ 纸面左 ${Math.round(column.paper.left)}`
        )
        assert.ok(
          Math.abs(column[band].right - column.paper.right) <= 1,
          `${where}：${band} 右 ${Math.round(column[band].right)} ≠ 纸面右 ${Math.round(column.paper.right)}`
        )
      }
      // Fit means fit: the paper is inside the pane's content box, the scroller
      // has nowhere to scroll sideways, and the page did not have to move to be
      // seen.
      assert.ok(
        column.pane.content <= column.pane.width + 1,
        `${where}：滚动区还在横向滚 ${column.pane.content - column.pane.width}px`
      )
      assert.ok(column.pane.scrollLeft <= 1, `${where}：纸面要靠横向滚动才看得见`)
      assert.ok(
        column.paper.left >= column.pane.left - 1 && column.paper.right <= column.pane.right + 1,
        `${where}：纸面 ${Math.round(column.paper.left)}–${Math.round(column.paper.right)} 超出窗格 ${Math.round(column.pane.left)}–${Math.round(column.pane.right)}`
      )
      // Centred: the left and right gaps are the same, which is what a fitted
      // page has to look like.
      const left = column.paper.left - column.pane.left
      const right = column.pane.right - column.paper.right
      assert.ok(
        Math.abs(left - right) <= 1.5,
        `${where}：纸面没有居中（左 ${Math.round(left)} / 右 ${Math.round(right)}）`
      )
    }

    await check('1280 右栏开着')
    // The ratio of the painted page: A4's, whatever the pane is.
    const ratio = seen[0].column
    assert.ok(
      Math.abs(
        ratio.paper.width / ratio.paperLayout - ratio.zoom
      ) <= 0.01,
      '纸面不是按缩放画的'
    )

    for (const width of [900, 1000, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 10000 })
      await check(`宽 ${width}`)
    }

    // With the right column open the middle column is narrower still, and the fit
    // follows it: the paper is not clipped by the column beside it.
    const open = page.locator('.manuscript-head .file-act', { hasText: '对话' })
    if (await open.isVisible().catch(() => false)) {
      await open.click({ timeout: 5000 })
      await page.waitForSelector('.margin', { timeout: 5000 })
      await check('1280 右栏叫回来')
      await act(page, 'click:right-pane control=关闭对话')
      await page.waitForFunction(() => !document.querySelector('.margin'), undefined, {
        timeout: 5000
      })
      await check('右栏又收起')
    }

    // The narrowest window the app allows: 900 with both side columns is where
    // the rail folds itself away, and the page is the only thing left to give.
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await check('窄窗最小宽')

    // A scale the reader chose does not follow the pane. From the fitted value
    // the next stop is the next one *up* (⌘= on a page fitted at 70% is 80%, not
    // 125%), and that number then survives a resize — the head says so.
    const fittedAtFirst = (await columnOf(page)).zoom
    await page.keyboard.press('Meta+=')
    await settle(page)
    const chosen = await columnOf(page)
    assert.equal(chosen.mode, 'number', '⌘= 之后还是适应宽度')
    assert.ok(
      chosen.zoom > fittedAtFirst + 0.01,
      `⌘= 在适应宽度 ${fittedAtFirst} 上没有放大，还是一个数 ${chosen.zoom}`
    )
    assert.ok(
      Math.abs(chosen.zoom - 0.8) <= 0.001 || chosen.zoom > 0.8,
      `⌘= 之后不是下一档：${chosen.zoom}`
    )
    assert.equal(chosen.label, `${Math.round(chosen.zoom * 100)}%`, `页头写 ${chosen.label}，画的是 ${chosen.zoom}`)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await settle(page)
    const stillChosen = await columnOf(page)
    assert.equal(stillChosen.mode, 'number', '窗格变宽之后又跟着窗格走了')
    assert.ok(
      Math.abs(stillChosen.zoom - chosen.zoom) <= 0.001,
      `窗格变宽把一个读数 ${stillChosen.zoom} 带进了缩放（原来是 ${chosen.zoom}）`
    )
    assert.equal(stillChosen.label, chosen.label, '窗格变宽之后页头的百分比跟着变了')
    // The bands are the paper at that scale too, not the pane.
    for (const band of ['head', 'bar', 'actions']) {
      assert.ok(
        Math.abs(stillChosen[band].right - stillChosen.paper.right) <= 1,
        `${chosen.label} 时 ${band} 右 ${Math.round(stillChosen[band].right)} ≠ 纸面右 ${Math.round(stillChosen.paper.right)}`
      )
    }
    await page.keyboard.press('Meta+0')
    await settle(page)
    const fitted = await columnOf(page)
    assert.equal(fitted.mode, 'auto', '⌘0 没有回到适应宽度')
    assert.ok(
      Math.abs(fitted.paper.left - fitted.pane.left) <=
        Math.abs(fitted.paper.left - stillChosen.paper.left) + 1,
      '⌘0 之后纸面没有回到窗格里'
    )
    assert.ok(
      fitted.pane.content <= fitted.pane.width + 1,
      `⌘0 之后还有横向滚动 ${fitted.pane.content - fitted.pane.width}px`
    )
  } catch (error) {
    console.log(await app.screenshot('writing-nav-fit-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

// --- 大纲 ------------------------------------------------------------------
//
// The audit's tenth item: a 261-block manuscript with no outline, no jump and
// no way to tell which section the reader was in. The scenarios below open the
// long fixture, read the tree the paper drew, press its fourth chapter with a
// real pointer, and measure where that heading landed and which row lit up
// afterwards. The two forms are the same rows: beside the paper where the paper
// leaves 200px of desk, and as a one-off panel over the paper where it does not
// (`nav/outline.ts`, `docs/ui-assets.md` 七之十二).

const LONG = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'long.json'), 'utf8')
)

/** Every heading in the long fixture, in document order — the tree's own count. */
const LONG_HEADINGS = LONG.doc.content.filter((node) => node.type === 'heading').length

const headingWords = (node) => (node.content ?? []).map((part) => part.text ?? '').join('')

/** The outline as the page has it: its box, its rows, its marked row. */
function outlineOf(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-landmark="we-outline"]')
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
    return {
      present: Boolean(panel),
      hidden: panel ? panel.hidden : true,
      mode: panel?.dataset.mode ?? null,
      box: panel && !panel.hidden ? box(panel) : null,
      rows: panel ? [...panel.querySelectorAll('.we-outline-row')].map((row) => row.textContent ?? '') : [],
      active: panel?.querySelector('.we-outline-row.is-active')?.textContent ?? null,
      pressed: document.querySelector('.manuscript-outline')?.getAttribute('aria-pressed') ?? null,
      paper: box(document.querySelector('.we-page')),
      pane: box(document.querySelector('.we-scroll')),
      bar: box(document.querySelector('.we-bar')),
      head: box(document.querySelector('.page-head')),
      columns: {
        middle: box(document.querySelector('[data-landmark="middle"]')),
        right: box(document.querySelector('[data-landmark="right-pane"]'))
      },
      scrollTop: Math.round(document.querySelector('.we-scroll')?.scrollTop ?? 0)
    }
  })
}

/** The head's 大纲 button, pressed at its own coordinates. */
async function pressOutlineSwitch(page) {
  const at = await page.evaluate(() => {
    const button = document.querySelector('.manuscript-outline')
    if (!button) return null
    const box = button.getBoundingClientRect()
    const x = Math.round(box.left + box.width / 2)
    const y = Math.round(box.top + box.height / 2)
    const hit = document.elementFromPoint(x, y)
    return { x, y, lands: Boolean(hit && (hit === button || button.contains(hit))) }
  })
  assert.ok(at, '页头上没有「大纲」按钮')
  assert.equal(at.lands, true, '「大纲」按钮中心按不到它自己')
  await page.mouse.click(at.x, at.y)
  await settle(page)
}

/** One row of the tree, pressed at its own coordinates. */
async function pressOutlineRow(page, index) {
  const at = await page.evaluate((which) => {
    const rows = [...document.querySelectorAll('[data-landmark="we-outline"] .we-outline-row')]
    const row = rows[which]
    if (!row) return null
    const box = row.getBoundingClientRect()
    const x = Math.round(box.left + box.width / 2)
    const y = Math.round(box.top + box.height / 2)
    const hit = document.elementFromPoint(x, y)
    return { x, y, lands: Boolean(hit && (hit === row || row.contains(hit))) }
  }, index)
  assert.ok(at, `大纲里没有第 ${index + 1} 行`)
  assert.equal(at.lands, true, `大纲第 ${index + 1} 行的中心按不到它自己`)
  await page.mouse.click(at.x, at.y)
  await settle(page)
}

test('大纲：长文的树与标题数相同，点第 4 章跳过去并把光标放在标题末尾', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-outline-long', {
    seed: async ({ root }) => writeManuscript(root, '长文', LONG)
  })
  try {
    // 1900 is the width where the paper leaves the tree 200px of desk; the
    // resident form is the one the reader keeps, so this scenario reads it.
    await page.setViewportSize({ width: 1900, height: 1000 })
    await page.waitForFunction(() => window.innerWidth === 1900, undefined, { timeout: 10000 })
    await openManuscript(page, '长文')

    // The switch is on the head, with a real box and a name; nothing is open
    // until the reader asks, and the desk is wide enough for the tree to stay.
    const opened = await outlineOf(page)
    assert.ok(opened.present, '文稿页上没有大纲')
    assert.equal(opened.hidden, true, '没开过的文稿自己长出了大纲')
    assert.equal(opened.pressed, 'false')
    assert.ok(opened.paper.left - opened.pane.left >= 216, `纸面左侧空白只有 ${Math.round(opened.paper.left - opened.pane.left)}px`)

    await pressOutlineSwitch(page)
    const resident = await outlineOf(page)
    assert.equal(resident.mode, 'resident', `纸面有空白时大纲不是常驻：${resident.mode}`)
    assert.equal(resident.pressed, 'true')
    assert.equal(resident.rows.length, LONG_HEADINGS, `大纲有 ${resident.rows.length} 行，文稿有 ${LONG_HEADINGS} 个标题`)

    // The numbers are the page's own: the tree's first row is 1 and its second
    // says 1.1, which is what the paper prints in front of those headings.
    const headingNumbers = await page.evaluate(() =>
      [...document.querySelectorAll('.we-prose h2, .we-prose h3, .we-prose h4')]
        .map((node) => node.getAttribute('data-number') ?? '')
        .filter(Boolean)
    )
    assert.equal(headingNumbers[0], '1')
    assert.ok(resident.rows[0].startsWith('1'), `大纲第一行是「${resident.rows[0]}」`)
    assert.ok(
      resident.rows[1].startsWith('1.1'),
      `大纲第二行是「${resident.rows[1]}」，纸面印的是 ${headingNumbers[1]}`
    )

    // One column per level: every row of a level starts its words on the same
    // left edge, and every number ends on the same right edge — 1.1 next to 1.10
    // must not step the words across by a character.
    const columns = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-landmark="we-outline"] .we-outline-row')]
      const boxes = rows.map((row) => {
        const level = row.dataset.level
        const text = row.querySelector('.we-outline-text').getBoundingClientRect()
        const number = row.querySelector('.we-outline-number').getBoundingClientRect()
        return { level, textLeft: text.left, numberRight: number.right }
      })
      const spread = (values) => Math.max(...values) - Math.min(...values)
      const levels = [...new Set(boxes.map((box) => box.level))].sort()
      const byLevel = (key) =>
        Object.fromEntries(
          levels.map((level) => [
            level,
            spread(boxes.filter((box) => box.level === level).map((box) => box[key]))
          ])
        )
      // The levels are a tree, so a level's rows share one left edge and one
      // number edge — and a lower level starts further in than the one above it.
      return {
        rows: boxes.length,
        text: byLevel('textLeft'),
        number: byLevel('numberRight'),
        levelStarts: levels.map(
          (level) => Math.min(...boxes.filter((box) => box.level === level).map((box) => box.textLeft))
        )
      }
    })
    for (const [level, spread] of Object.entries(columns.text)) {
      assert.ok(spread <= 1, `标题 ${level} 的各行文字左沿相差 ${Math.round(spread)}px`)
    }
    for (const [level, spread] of Object.entries(columns.number)) {
      assert.ok(spread <= 1, `标题 ${level} 的编号右沿相差 ${Math.round(spread)}px`)
    }
    for (let index = 1; index < columns.levelStarts.length; index += 1) {
      assert.ok(
        columns.levelStarts[index] > columns.levelStarts[index - 1],
        `第 ${index + 1} 级标题没有比上一级缩进：${columns.levelStarts.map(Math.round).join(' / ')}`
      )
    }

    // Beside the paper, never over it: the tree's right edge is left of the
    // page's left edge, and it is inside the middle column.
    assert.ok(resident.box, '大纲没有画出来')
    assert.ok(
      resident.box.right <= resident.paper.left - 8,
      `大纲右沿 ${Math.round(resident.box.right)} 压到纸面左沿 ${Math.round(resident.paper.left)}`
    )
    assert.ok(
      resident.box.width >= 190 && resident.box.width <= 200 + 1,
      `大纲宽 ${Math.round(resident.box.width)}px，不是 200`
    )
    assert.ok(resident.box.left >= resident.pane.left, '大纲左沿出了窗格')
    assert.ok(
      resident.box.top >= resident.bar.bottom - 1,
      `大纲上沿 ${Math.round(resident.box.top)} 压在工具条下沿 ${Math.round(resident.bar.bottom)} 上`
    )

    // 第 4 章 — the fixture's fourth heading: a real press on that row, then the
    // heading is in the top quarter of the pane and the caret is at the end of
    // its words. The row is read from the fixture's own headings, so the test
    // names what is on the page rather than a number it hopes for.
    const headings = LONG.doc.content.filter((node) => node.type === 'heading')
    const fourthIndex = 3
    const fourth = headings[fourthIndex]
    assert.ok(fourth, `长文只有 ${headings.length} 个标题`)
    await pressOutlineRow(page, fourthIndex)

    const jumped = await page.evaluate((words) => {
      const headings = [...document.querySelectorAll('.we-prose h2, .we-prose h3, .we-prose h4')]
      const target = headings.find((node) => (node.textContent ?? '').trim() === words)
      const pane = document.querySelector('.we-scroll').getBoundingClientRect()
      const box = target?.getBoundingClientRect()
      const selection = document.getSelection()
      return {
        found: Boolean(target),
        top: box ? box.top : null,
        paneTop: pane.top,
        paneHeight: pane.height,
        inTopQuarter: box ? box.top - pane.top <= pane.height / 4 : false,
        caretText: selection?.anchorNode?.textContent ?? null,
        caretOffset: selection?.anchorOffset ?? null
      }
    }, headingWords(fourth))
    assert.equal(jumped.found, true, '跳过去之后页面上找不到「第 4 节」')
    assert.equal(
      jumped.inTopQuarter,
      true,
      `第 4 节的顶边在 ${Math.round(jumped.top - jumped.paneTop)}px，不在视口上部四分之一（${Math.round(jumped.paneHeight / 4)}px）里`
    )
    assert.equal(jumped.caretText, headingWords(fourth), `光标不在第 4 章的标题上：${jumped.caretText}`)
    assert.equal(jumped.caretOffset, headingWords(fourth).length, `光标在标题的第 ${jumped.caretOffset} 个字，不在末尾`)

    // The marked row is the section the reader is in, so it is the row that was
    // pressed — and a scroll moves the mark with the page.
    const marked = await page.evaluate(() => ({
      active: document.querySelector('[data-landmark="we-outline"] .we-outline-row.is-active')?.textContent ?? null,
      current: document.querySelector('[data-landmark="we-outline"] .we-outline-row[aria-current]')?.textContent ?? null
    }))
    assert.equal(
      marked.active,
      resident.rows[fourthIndex],
      `跳过去之后亮着的是「${marked.active}」，点的是「${resident.rows[fourthIndex]}」`
    )
    assert.equal(marked.active, marked.current, '亮着的行和 aria-current 不是同一行')

    // The resident tree is the page's furniture, not a popover: a press on the
    // paper moves the caret and leaves the tree standing (`interaction.md`, the
    // 常驻 rows).
    const paperPoint = await page.evaluate(() => {
      const box = document.querySelector('.we-page').getBoundingClientRect()
      return { x: Math.round(box.left + box.width * 0.7), y: Math.round(box.top + box.height / 2) }
    })
    await page.mouse.click(paperPoint.x, paperPoint.y)
    await settle(page)
    assert.equal((await outlineOf(page)).mode, 'resident', '点了纸面之后常驻的大纲不见了')

    const before = await outlineOf(page)
    await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      scroller.scrollTo({ top: scroller.scrollTop + 2600, behavior: 'instant' })
    })
    await settle(page)
    const after = await outlineOf(page)
    assert.notEqual(after.scrollTop, before.scrollTop, '没有滚走')
    assert.notEqual(after.active, before.active, `滚了 2600px 之后高亮还停在「${after.active}」`)

    // The tree survives the window: the switch is the reader's, not the page's.
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await page.locator('.manuscript-row .library-main').first().click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await settle(page)
    const reopened = await outlineOf(page)
    assert.equal(reopened.mode, 'resident', '重开文稿之后大纲没有回来')
    assert.equal(reopened.pressed, 'true', '重开文稿之后开关没有记住')
  } catch (error) {
    console.log(await app.screenshot('writing-nav-outline-long-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('大纲：1280 下不占位，点开关是浮层，点条目、点外面、Esc 都收起', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-nav-outline-overlay', {
    seed: async ({ root }) => writeManuscript(root, '长文', LONG)
  })
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '长文')

    // The desk at 1280 is not enough for the tree, so nothing is drawn and the
    // paper keeps its size — the paper comes first.
    const narrow = await outlineOf(page)
    assert.equal(narrow.hidden, true, '1280 下大纲自己出现了')
    assert.ok(narrow.paper.left - narrow.pane.left < 216, '1280 下的空白居然够 200px')

    await pressOutlineSwitch(page)
    const panel = await outlineOf(page)
    assert.equal(panel.mode, 'overlay', `1280 下点开关不是浮层：${panel.mode}`)
    assert.equal(panel.rows.length, LONG_HEADINGS)
    assert.ok(panel.box, '浮层没有画出来')
    assert.ok(
      Math.abs(panel.box.width - 200) <= 1,
      `浮层宽 ${Math.round(panel.box.width)}px，不是 200`
    )
    // The panel covers the paper on purpose; what it must not cover is the
    // toolbar, the head or the right column.
    assert.ok(
      Math.abs(panel.box.left - (panel.pane.left + 8)) <= 1,
      `浮层左沿 ${Math.round(panel.box.left)} 不是窗格左沿 + 8（${Math.round(panel.pane.left + 8)}）`
    )
    assert.ok(panel.box.top >= panel.bar.bottom - 1, '浮层压在工具条上')
    assert.ok(panel.box.top >= panel.pane.top - 1)
    assert.ok(panel.box.right <= 1280, '浮层出了窗口')
    if (panel.columns.right) {
      assert.ok(
        panel.box.right <= panel.columns.right.left,
        `浮层右沿 ${Math.round(panel.box.right)} 进了右栏 ${Math.round(panel.columns.right.left)}`
      )
    }

    // A row is a way in: it jumps and the panel is gone.
    await pressOutlineRow(page, 4)
    const afterRow = await outlineOf(page)
    assert.equal(afterRow.hidden, true, '点了条目之后浮层没有收起')
    assert.equal(afterRow.pressed, 'false', '浮层收起之后开关还亮着')
    const landed = await page.evaluate(() => {
      const pane = document.querySelector('.we-scroll').getBoundingClientRect()
      const headings = [...document.querySelectorAll('.we-prose h2, .we-prose h3, .we-prose h4')]
      const visible = headings.find((node) => {
        const box = node.getBoundingClientRect()
        return box.top >= pane.top && box.top <= pane.top + pane.height / 4
      })
      return visible ? (visible.textContent ?? '').trim() : null
    })
    assert.ok(landed, '点了第 5 行之后，视口上部四分之一里没有一个标题')

    // A press on the switch is not an outside press: it closes the panel, and
    // the click that follows does not open it again.
    await pressOutlineSwitch(page)
    assert.equal((await outlineOf(page)).mode, 'overlay')
    await pressOutlineSwitch(page)
    assert.equal((await outlineOf(page)).hidden, true, '再按一次开关没有收起浮层')

    // A press on the paper closes it, and so does Esc.
    await pressOutlineSwitch(page)
    assert.equal((await outlineOf(page)).mode, 'overlay')
    const paperPoint = await page.evaluate(() => {
      const box = document.querySelector('.we-page').getBoundingClientRect()
      return { x: Math.round(box.left + box.width * 0.7), y: Math.round(box.top + box.height / 2) }
    })
    await page.mouse.click(paperPoint.x, paperPoint.y)
    await settle(page)
    assert.equal((await outlineOf(page)).hidden, true, '点纸面之后浮层没有收起')

    await pressOutlineSwitch(page)
    assert.equal((await outlineOf(page)).mode, 'overlay')
    await page.keyboard.press('Escape')
    await settle(page)
    assert.equal((await outlineOf(page)).hidden, true, '按 Esc 之后浮层没有收起')

    // 900 — the window's own minimum: the outline takes no room either, the
    // head row still fits the switch, and the panel is the same one.
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await settle(page)
    const smallest = await outlineOf(page)
    assert.equal(smallest.hidden, true, '900 宽下大纲自己出现了')
    const rowFits = await page.evaluate(() => {
      const row = document.querySelector('.manuscript-head-row')
      const button = document.querySelector('.manuscript-outline')
      if (!row || !button) return null
      const box = button.getBoundingClientRect()
      return {
        overflow: row.scrollWidth - row.clientWidth,
        inside: box.left >= 0 && box.right <= 900,
        width: box.width,
        height: box.height
      }
    })
    assert.ok(rowFits, '900 宽下页头没有「大纲」按钮')
    assert.ok(rowFits.overflow <= 1, `900 宽：页头横向溢出 ${rowFits.overflow}px`)
    assert.equal(rowFits.inside, true, '900 宽：「大纲」按钮出了窗口')
    assert.ok(rowFits.width >= 20 && rowFits.height >= 20, '900 宽：「大纲」按钮被压扁了')
    await pressOutlineSwitch(page)
    const smallestPanel = await outlineOf(page)
    assert.equal(smallestPanel.mode, 'overlay', `900 宽下点开关不是浮层：${smallestPanel.mode}`)
    assert.ok(
      Math.abs(smallestPanel.box.width - 200) <= 1,
      `900 宽：浮层宽 ${Math.round(smallestPanel.box.width)}px`
    )
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await settle(page)
    assert.equal((await outlineOf(page)).hidden, true, '变宽之后浮层没有收起')

    // Widening while the panel is open closes it; the switch was never on, so
    // nothing is drawn and the paper is the only thing that changed.
    await pressOutlineSwitch(page)
    assert.equal((await outlineOf(page)).mode, 'overlay')
    await page.setViewportSize({ width: 1900, height: 1000 })
    await page.waitForFunction(() => window.innerWidth === 1900, undefined, { timeout: 10000 })
    await settle(page)
    const widened = await outlineOf(page)
    assert.equal(widened.hidden, true, '变宽之后浮层还开着')
    assert.equal(widened.pressed, 'false', '浮层从来不该打开开关')

    // And the switch then pins the tree, which is remembered.
    await pressOutlineSwitch(page)
    const pinned = await outlineOf(page)
    assert.equal(pinned.mode, 'resident')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await settle(page)
    const back = await outlineOf(page)
    assert.equal(back.hidden, true, '变窄之后常驻的大纲没有隐藏')
    assert.equal(back.pressed, 'false', '变窄之后「大纲」还亮着，但屏幕上没有大纲')
    // The switch is still on underneath: coming back to a wide window brings the
    // tree back, which is the reader's choice surviving a window that had no room
    // for it.
    await page.setViewportSize({ width: 1900, height: 1000 })
    await page.waitForFunction(() => window.innerWidth === 1900, undefined, { timeout: 10000 })
    await settle(page)
    assert.equal((await outlineOf(page)).mode, 'resident', '再变宽之后常驻的大纲没有回来')
  } catch (error) {
    console.log(await app.screenshot('writing-nav-outline-overlay-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('纸面上下两条带的截图：四种宽度 × 浅/深，另加悬停与按下各一张', { timeout: 240_000, skip: !SHOTS }, async (t) => {
  const dir = '/tmp/aside-e2e/shots'
  await mkdir(dir, { recursive: true })
  // 1900 (a resident outline's desk), 1280 and 900 with the right pane open,
  // 900 without it: the four widths the polish list measures its edges at.
  const sizes = [
    { name: 'polish-1900', width: 1900, height: 1000, convo: true },
    { name: 'polish-1280-convo', width: 1280, height: 900, convo: true },
    { name: 'polish-900-convo', width: 900, height: 900, convo: true },
    { name: 'polish-900', width: 900, height: 900, convo: false }
  ]
  for (const theme of ['light', 'dark']) {
    const { page } = await boot(t, `writing-polish-shots-${theme}`, {
      theme,
      seed: async ({ root }) => writeManuscript(root, '长文', LONG)
    })
    for (const size of sizes) {
      await page.setViewportSize({ width: size.width, height: size.height })
      await page.waitForFunction((next) => window.innerWidth === next, size.width, { timeout: 10000 })
      await openManuscript(page, '长文')
      if (size.convo) {
        await page.waitForSelector('.margin', { timeout: 5000 })
      } else {
        await act(page, 'click:right-pane control=关闭对话')
        await page.waitForFunction(() => !document.querySelector('.margin'), undefined, {
          timeout: 5000
        })
      }
      // The outline is the head's switch, and at 1900 the reader's own choice
      // puts the tree beside the paper — the band the shots are about is the one
      // it must not disturb.
      if (size.width >= 1900) await pressOutlineSwitch(page)
      await page.mouse.move(size.width / 2, size.height - 40)
      await settle(page)
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
      await page.screenshot({ path: join(dir, `${size.name}-${theme}.png`), animations: 'disabled' })
      if (size.width === 1900) await pressOutlineSwitch(page)
    }

    if (theme !== 'light') continue
    // Two states, not two widths: a head button under the pointer, and the
    // outline switch held down (its pressed tone).
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '长文')
    const history = await boxOf(page, '.manuscript-history')
    await page.mouse.move(history.left + history.width / 2, history.top + history.height / 2)
    await settle(page)
    await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
    await page.screenshot({ path: join(dir, 'polish-hover-history-light.png'), animations: 'disabled' })
    await page.mouse.move(640, 700)
    await pressOutlineSwitch(page)
    await settle(page)
    await page.screenshot({ path: join(dir, 'polish-outline-pressed-light.png'), animations: 'disabled' })
    await pressOutlineSwitch(page)
  }
})

test('大纲截图（1900 常驻 / 1280 浮层，浅 / 深）', { timeout: 180_000, skip: !SHOTS }, async (t) => {
  const dir = '/tmp/aside-e2e/shots'
  await mkdir(dir, { recursive: true })
  for (const theme of ['light', 'dark']) {
    const { page } = await boot(t, `writing-nav-outline-shots-${theme}`, {
      theme,
      seed: async ({ root }) => writeManuscript(root, '长文', LONG)
    })
    await page.setViewportSize({ width: 1900, height: 1000 })
    await page.waitForFunction(() => window.innerWidth === 1900, undefined, { timeout: 10000 })
    await openManuscript(page, '长文')
    const shot = async (name) => {
      await page.mouse.move(1000, 700)
      await settle(page)
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
      await page.screenshot({ path: join(dir, `${name}-${theme}.png`), animations: 'disabled' })
    }
    await pressOutlineSwitch(page)
    await pressOutlineRow(page, 4)
    await shot('nav-outline-resident')

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await settle(page)
    // The desk is too narrow here, so the tree the switch still wants is gone;
    // the panel is the one the reader opens by hand.
    await pressOutlineSwitch(page)
    await shot('nav-outline-overlay')
  }
})
