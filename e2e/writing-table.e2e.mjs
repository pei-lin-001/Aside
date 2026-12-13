import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { strFromU8, unzipSync } from 'fflate'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle } from './harness.mjs'

/**
 * 表格, end to end: the size picker, the caret a new table leaves, dragging a
 * column's edge, the plus signs at the table's edges, the right-click rows, a
 * pasted spreadsheet and the undos that take them back.
 *
 * Every press is a real pointer at a real coordinate (`page.mouse`), read from
 * the geometry of what the reader sees — a `.click()` on a locator lands on the
 * element whatever covers it, and what covers a table's edge is exactly what
 * this scenario is about. The document is read back through the editor's own
 * handle, so the assertions are about the manuscript, not about the pixels that
 * draw it.
 *
 * The table group's arithmetic is checked without a browser in
 * `tests/writingTable.test.mjs`; the shots this file writes
 * (`/tmp/aside-e2e/shots/table-*.png`) are for a person to look at.
 */

const settingsForTheme = (fake, theme) => {
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.preferences = { theme }
  return settings
}

async function boot(t, label, { theme = 'light' } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsForTheme(fake, theme))
      await writeSession(userData, makeSession({ id: 'conv-table', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      // A title and one paragraph: a table is inserted after that paragraph, which
      // is where the audit's "the caret lands after the table" happened.
      await writeManuscript(project, '实验', manuscript('表格实验', '正文一句，表格插在它后面。'))
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The reader's way into the page: the list, then the row. */
async function openManuscript(page) {
  await goto(page, 'manuscripts')
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  const index = await page.evaluate(
    () =>
      [...document.querySelectorAll('.manuscript-row')].findIndex(
        (row) => row.dataset.manuscriptFolder === '实验'
      )
  )
  assert.ok(index >= 0, '文稿列表里没有「实验」')
  await act(page, { kind: 'click', landmark: 'manuscript-row', index })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await settle(page)
}

/** The centre of the first element that matches, in viewport coordinates. */
async function point(page, selector) {
  const at = await page.evaluate((needle) => {
    const element = document.querySelector(needle)
    if (!element) return null
    const rect = element.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return null
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
  }, selector)
  assert.ok(at, `页面上没有可见的 ${selector}`)
  return at
}

/**
 * A real press on what that selector names.
 *
 * Waits for the element to have a box first: the toolbar refolds itself when the
 * caret leaves a table, and a press planned against a button that is still
 * moving (or still inside 更多) would land nowhere.
 */
/**
 * One row of the bar's 插入 menu, pressed where it sits.
 *
 * The rows are buttons whose name is a `.we-menu-text` span, so the row is
 * matched on that text and pressed by its own centre — a real pointer, like the
 * bar's buttons. The press goes through the same click a pointer makes.
 */
async function pressMenuItem(page, label) {
  const at = await page.evaluate((needle) => {
    const rows = [...document.querySelectorAll('[role="menuitem"]')]
    const row = rows.find((element) => element.querySelector('.we-menu-text')?.textContent === needle)
    if (!row) return null
    const rect = row.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return null
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
  }, label)
  assert.ok(at, `菜单里没有可见的「${label}」`)
  await page.mouse.click(at.x, at.y)
  return at
}

/**
 * Opens the size grid the way the reader does.
 *
 * The bar keeps the table action either on a row of its own or inside the 插入
 * menu, so the press follows whichever the bar is showing rather than pinning
 * one shape of the bar. Both end with the same grid under the control pressed.
 */
async function openPicker(page) {
  const onRow = await page.evaluate(() => {
    const button = document.querySelector('.we-bar [aria-label="表格"]')
    const rect = button?.getBoundingClientRect()
    return !!rect && rect.width > 1 && rect.height > 1
  })
  const control = onRow ? '.we-bar [aria-label="表格"]' : '.we-bar [aria-label="插入"]'
  if (onRow) await press(page, control)
  else {
    await press(page, control)
    await pressMenuItem(page, '表格')
  }
  await page.waitForSelector('.we-table-picker:not([hidden])', { timeout: 5000 })
  return control
}

/**
 * The grid hangs under the control that opened it: same left edge, one gap
 * below. Measured, because a panel that drifts off its button still looks like
 * a panel in a screenshot.
 */
async function assertUnderPicker(page, control) {
  const geometry = await page.evaluate((selector) => {
    const panel = document.querySelector('.we-table-picker')?.getBoundingClientRect()
    const trigger = document.querySelector(selector)?.getBoundingClientRect()
    if (!panel || !trigger) return null
    return { left: panel.left, top: panel.top, triggerLeft: trigger.left, triggerBottom: trigger.bottom }
  }, control)
  assert.ok(geometry, '选择器与它挂着的控件都在页面上')
  assert.ok(
    Math.abs(geometry.left - geometry.triggerLeft) <= 2,
    `选择器左沿 ${geometry.left.toFixed(1)} 应与控件的 ${geometry.triggerLeft.toFixed(1)} 对齐`
  )
  assert.ok(
    Math.abs(geometry.top - (geometry.triggerBottom + 6)) <= 2,
    `选择器上沿 ${geometry.top.toFixed(1)} 应在控件下沿 ${geometry.triggerBottom.toFixed(1)} 之下 6px`
  )
}

async function press(page, selector) {
  await page.waitForFunction(
    (needle) => {
      const element = document.querySelector(needle)
      if (!element) return false
      const rect = element.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    },
    selector,
    { timeout: 5000 }
  )
  const at = await point(page, selector)
  await page.mouse.click(at.x, at.y)
  return at
}

/** Every table in the manuscript: rows of cells with their attrs and words. */
async function tables(page) {
  return page.evaluate(() => {
    const doc = window.__asideWritingEditor.getManuscript().doc
    const found = []
    doc.descendants((node) => {
      if (node.type.name !== 'table_block') return true
      const table = node.child(1)
      const rows = []
      table.forEach((row) => {
        const cells = []
        row.forEach((cell) => {
          cells.push({
            header: cell.type.name === 'table_header',
            colspan: cell.attrs.colspan,
            rowspan: cell.attrs.rowspan,
            colwidth: cell.attrs.colwidth,
            text: cell.textContent
          })
        })
        rows.push(cells)
      })
      found.push(rows)
      return false
    })
    return found
  })
}

/** Waits until the manuscript has `count` tables, and answers them. */
async function waitTables(page, count) {
  await page.waitForFunction(
    (expected) => {
      let tables = 0
      window.__asideWritingEditor
        .getManuscript()
        .doc.descendants((node) => {
          if (node.type.name !== 'table_block') return true
          tables += 1
          return false
        })
      return tables === expected
    },
    count,
    { timeout: 5000 }
  )
  return tables(page)
}

/**
 * The first column in *painted* pixels: what the eye measures, and what the
 * pointer moves through.
 *
 * The sheet is painted with a transform (`nav/zoom.ts`), so this is the layout
 * width times the zoom, and at a fitted page it is smaller than the paper says.
 */
async function firstColumnWidth(page) {
  return page.evaluate(() => {
    const cell = document.querySelector('table[data-landmark="we-table"] th, table[data-landmark="we-table"] td')
    return cell ? cell.getBoundingClientRect().width : 0
  })
}

/**
 * The first column in *layout* pixels: the space `colwidth` is written in.
 *
 * `offsetWidth` ignores the transform, so this is the number the document holds
 * however the sheet is painted.
 */
async function firstColumnLayoutWidth(page) {
  return page.evaluate(() => {
    const cell = document.querySelector('table[data-landmark="we-table"] th, table[data-landmark="we-table"] td')
    return cell ? cell.offsetWidth : 0
  })
}

/** The scale the sheet is painted at: 1 at 100%, below 1 on a fitted page. */
async function pageScaleOf(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('.we-page')
    if (!sheet || !sheet.offsetWidth) return 1
    return sheet.getBoundingClientRect().width / sheet.offsetWidth
  })
}

/** Clicks the centre of one cell of the one table on the page. */
async function pressCell(page, row, col) {
  const at = await page.evaluate(
    ([r, c]) => {
      const table = document.querySelector('table[data-landmark="we-table"]')
      const cell = table?.querySelectorAll('tr')[r]?.querySelectorAll('th, td')[c]
      if (!cell) return null
      const rect = cell.getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    },
    [row, col]
  )
  assert.ok(at, `表格里没有第 ${row + 1} 行第 ${col + 1} 列`)
  await page.mouse.click(at.x, at.y)
}

test('表格：选大小插入、光标在 A1、拖列宽、加行、删列、粘贴、逐步撤回', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-table')
  try {
    await openManuscript(page)
    // Wide enough for the sheet at its fit: the grid hangs under its control,
    // and at the 75% floor a narrow column pushes it in from the edge.
    await page.setViewportSize({ width: 1728, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1728, undefined, { timeout: 10000 })
    await settle(page)

    // --- the toolbar's 表格 opens a size grid, not a fixed 3×3 -------------
    await assertUnderPicker(page, await openPicker(page))

    // The pointer picks the size; the label under the grid is the size in numbers.
    const cell = await point(page, '.we-table-picker-cell[data-row="4"][data-col="3"]')
    await page.mouse.move(cell.x, cell.y)
    await page.waitForFunction(
      () => document.querySelectorAll('.we-table-picker-cell.is-on').length === 12,
      undefined,
      { timeout: 3000 }
    )
    assert.equal(await page.locator('.we-table-picker-size').innerText(), '4 × 3')
    await page.mouse.click(cell.x, cell.y)
    await page.waitForSelector('.we-table-picker', { state: 'hidden', timeout: 3000 })

    // --- 4 rows by 3 columns, and the caret in A1 ---------------------------
    let [table] = await waitTables(page, 1)
    assert.equal(table.length, 4, '4 行')
    assert.equal(table[0].length, 3, '3 列')
    assert.equal(table[0][0].header, true, '首行是表头')

    // Typing right after the insert lands in A1 — the audit's complaint was that
    // it went into the paragraph after the table instead.
    await page.keyboard.type('甲')
    table = (await waitTables(page, 1))[0]
    assert.equal(table[0][0].text, '甲', '打出来的字进了 A1')
    assert.equal(table[3][2].text, '')

    // --- dragging the first column's edge makes it narrower -----------------
    const scale = await pageScaleOf(page)
    const before = await firstColumnWidth(page)
    const beforeLayout = await firstColumnLayoutWidth(page)
    const grip = await point(page, '[data-landmark="we-table-col-grip"]')
    await page.mouse.move(grip.x, grip.y)
    await page.mouse.down()
    await page.mouse.move(grip.x - 60, grip.y, { steps: 12 })
    await page.mouse.up()
    await settle(page)
    const after = await firstColumnWidth(page)
    const afterLayout = await firstColumnLayoutWidth(page)
    // The edge follows the pointer: 60 painted px of drag are 60 painted px of
    // column, whatever the sheet is painted at.
    assert.ok(
      Math.abs(after - (before - 60)) <= 8,
      `边缘应跟着指针走 60px：拖前 ${before.toFixed(1)}，拖后 ${after.toFixed(1)}（缩放 ${scale.toFixed(2)}）`
    )
    // …which is 60 / scale layout px, the space the width is written in.
    assert.ok(
      Math.abs(afterLayout - (beforeLayout - 60 / scale)) <= 8,
      `版式 px 应窄 ${(60 / scale).toFixed(1)}：拖前 ${beforeLayout}，拖后 ${afterLayout}`
    )
    table = (await waitTables(page, 1))[0]
    assert.ok(
      Array.isArray(table[0][0].colwidth) && table[0][0].colwidth[0] > 0,
      `列宽写进 colwidth：${JSON.stringify(table[0][0].colwidth)}`
    )
    assert.ok(
      Math.abs(table[0][0].colwidth[0] - afterLayout) <= 1,
      `colwidth 是版式 px，等于屏幕上的那列：${JSON.stringify(table[0][0].colwidth)}，列宽 ${afterLayout}`
    )

    // --- the plus at the bottom edge adds a row ----------------------------
    const edge = await page.evaluate(() => {
      const rect = document.querySelector('table[data-landmark="we-table"]').getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom + 8) }
    })
    await page.mouse.move(edge.x, edge.y)
    await page.waitForSelector('[data-landmark="we-table-add"]:not([hidden])', { timeout: 3000 })
    await press(page, '[data-landmark="we-table-add"]:not([hidden])')
    table = (await waitTables(page, 1))[0]
    assert.equal(table.length, 5, '表格下边的「+」加了一行')

    // --- the right-click rows, and 删除列 through one of them ---------------
    const menu = await page.evaluate(() => {
      const handle = window.__asideWritingEditor
      const doc = handle.getManuscript().doc
      let pos = null
      doc.descendants((node, at) => {
        if (pos !== null) return false
        if (node.type.name === 'table_header' || node.type.name === 'table_cell') {
          pos = at + 2
          return false
        }
        return true
      })
      const target = document.querySelector('table[data-landmark="we-table"] th, table[data-landmark="we-table"] td')
      const items = handle.contextMenuAt(pos, target).flatMap((group) => group.items)
      const state = items.map((item) => ({ label: item.label, disabled: Boolean(item.disabled) }))
      items.find((item) => item.label === '删除列').run()
      return state
    })
    assert.deepEqual(
      menu.map((item) => item.label),
      [
        '上方插入行',
        '下方插入行',
        '左侧插入列',
        '右侧插入列',
        '删除行',
        '删除列',
        '合并单元格',
        '拆分单元格',
        '删除表格'
      ]
    )
    // 合并 needs several cells and 拆分 a merged one: on a plain cell both are off.
    assert.equal(menu.find((item) => item.label === '合并单元格').disabled, true)
    assert.equal(menu.find((item) => item.label === '拆分单元格').disabled, true)
    assert.equal(menu.find((item) => item.label === '删除行').disabled, false)
    table = (await waitTables(page, 1))[0]
    assert.equal(table[0].length, 2, '右键菜单删掉了一列')

    // --- a pasted spreadsheet becomes a table ------------------------------
    // The real clipboard and the reader's own ⌘V: Excel's flavour is tab-separated text.
    await app.app.evaluate(
      ({ clipboard }, text) => clipboard.writeText(text),
      '方法\tPSNR\n双三次\t36.12\n本文\t41.01'
    )
    // The end of the page, outside the table: a paste into a cell is
    // prosemirror-tables' own business and is not what this scenario checks.
    // The page's last paragraph, which is outside any table: clicking the sheet's
    // centre can land on a column's edge, and a press there starts a resize.
    const end = await page.evaluate(() => {
      const paragraphs = document.querySelectorAll('.we-prose > p')
      const last = paragraphs[paragraphs.length - 1]
      const rect = last.getBoundingClientRect()
      return { x: Math.round(rect.left + 30), y: Math.round(rect.top + rect.height / 2) }
    })
    await page.mouse.click(end.x, end.y)
    await page.keyboard.press('Meta+v')
    await settle(page)
    const both = await waitTables(page, 2)
    const pasted = both[1]
    assert.equal(pasted.length, 3, '粘贴出三行')
    assert.deepEqual(
      pasted[0].map((cell) => [cell.header, cell.text]),
      [
        [true, '方法'],
        [true, 'PSNR']
      ]
    )
    assert.equal(pasted[2][1].text, '41.01')

    // --- ⌘Z takes them back one at a time ----------------------------------
    // Each state is at most two presses away: inserting a table as the last block
    // makes the trailing-paragraph plugin append a paragraph, which is a step of
    // its own. What matters is that every state is passed through, not skipped.
    const steps = [
      { what: '粘贴的表格收回', done: (state) => state.length === 1 },
      { what: '删掉的列回来', done: (state) => state[0][0].length === 3 },
      { what: '加的行收回', done: (state) => state[0].length === 4 },
      { what: '列宽收回', done: (state) => state[0][0][0].colwidth === null },
      { what: 'A1 的字收回', done: (state) => state[0][0][0].text === '' },
      { what: '表格收回', done: (state) => state.length === 0 }
    ]
    for (const step of steps) {
      let presses = 0
      let current = await tables(page)
      while (!step.done(current) && presses < 2) {
        await page.keyboard.press('Meta+z')
        await settle(page)
        presses += 1
        current = await tables(page)
      }
      assert.ok(
        step.done(current),
        `${step.what}：按了 ${presses} 次 ⌘Z，现在是 ${JSON.stringify(current).slice(0, 200)}`
      )
      assert.ok(presses > 0, `${step.what}：上一步已经带到了这个状态，这一步没有撤回可做`)
    }
  } catch (error) {
    console.log(await app.screenshot('writing-table-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('表格：Tab 在最后一格加行，行首与列顶选中整行整列', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-table-keys')
  try {
    await openManuscript(page)
    await openPicker(page)
    await press(page, '.we-table-picker-cell[data-row="2"][data-col="2"]')
    await waitTables(page, 1)
    // The landmark the harness and the debug bridge reach a table by.
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-landmark="we-table"]').length), 1)

    // A1 → B1 → A2 → B2 (the last cell), then Tab makes a row, as Word does.
    await pressCell(page, 0, 0)
    for (let step = 0; step < 3; step += 1) await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await settle(page)
    let table = (await waitTables(page, 1))[0]
    assert.equal(table.length, 3, '最后一格按 Tab 加了一行')
    // The caret is in the first cell of the new row: what is typed lands there.
    await page.keyboard.type('尾')
    table = (await waitTables(page, 1))[0]
    assert.equal(table[2][0].text, '尾', '打字进了新行的第一格')

    // The top edge of a column selects the whole column; a cell selection is what
    // the 删一列 / 合并 buttons of the table strip act on.
    const column = await page.evaluate(() => {
      const rect = document.querySelector('table[data-landmark="we-table"]').getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width * 0.75), y: Math.round(rect.top + 3) }
    })
    await page.mouse.click(column.x, column.y)
    await page.waitForFunction(
      () => document.querySelectorAll('.we-prose .selectedCell').length === 3,
      undefined,
      { timeout: 3000 }
    )

    // The left edge of a row selects that row: two cells here.
    const row = await page.evaluate(() => {
      const rows = document.querySelectorAll('table[data-landmark="we-table"] tr')
      const rect = rows[1].getBoundingClientRect()
      return { x: Math.round(rect.left + 3), y: Math.round(rect.top + rect.height / 2) }
    })
    await page.mouse.click(row.x, row.y)
    await page.waitForFunction(
      () => document.querySelectorAll('.we-prose .selectedCell').length === 2,
      undefined,
      { timeout: 3000 }
    )
    // The rows act on that selection rather than on one cell: 删除行 is available,
    // and so is 合并, because this row's selection spans two cells.
    const menu = await page.evaluate(() => {
      const handle = window.__asideWritingEditor
      const doc = handle.getManuscript().doc
      let pos = null
      doc.descendants((node, at) => {
        if (pos !== null) return false
        if (node.type.name === 'table_cell') {
          pos = at + 2
          return false
        }
        return true
      })
      const target = document.querySelector('table[data-landmark="we-table"] td')
      return handle
        .contextMenuAt(pos, target)
        .flatMap((group) => group.items)
        .map((item) => [item.label, Boolean(item.disabled)])
    })
    assert.deepEqual(menu.find(([label]) => label === '删除行'), ['删除行', false])
    assert.deepEqual(menu.find(([label]) => label === '合并单元格'), ['合并单元格', false])
  } catch (error) {
    console.log(await app.screenshot('writing-table-keys-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

/**
 * The pictures: the size picker, the three-line table with words in it, an empty
 * one, and a column width mid-drag — in both themes, from the app's own setting.
 */
test('表格截图：选择器、三线表、空表、拖列宽中，浅色与深色', { timeout: 150_000 }, async (t) => {
  for (const theme of ['light', 'dark']) {
    const { app, page } = await boot(t, `writing-table-shots-${theme}`, { theme })
    try {
      await openManuscript(page)

      await openPicker(page)
      const cell = await point(page, '.we-table-picker-cell[data-row="6"][data-col="4"]')
      await page.mouse.move(cell.x, cell.y)
      await page.waitForFunction(
        () => document.querySelector('.we-table-picker-size')?.textContent === '6 × 4',
        undefined,
        { timeout: 3000 }
      )
      console.log(await app.screenshot(`table-picker-${theme}`))

      await page.mouse.click(cell.x, cell.y)
      await waitTables(page, 1)
      // Words in the head row and numbers below: a table with something in it is
      // what shows whether the three rules read as a table.
      const content = [
        [0, 0, '方法'],
        [0, 1, 'PSNR / dB'],
        [0, 2, 'SAM / °'],
        [0, 3, 'RMSE'],
        [1, 0, '双三次插值'],
        [1, 1, '36.12'],
        [2, 0, '字典融合'],
        [2, 1, '39.87']
      ]
      for (const [row, col, value] of content) {
        await pressCell(page, row, col)
        await page.keyboard.type(value)
      }
      await settle(page)
      console.log(await app.screenshot(`table-filled-${theme}`))

      // Mid-drag, on the table that is on screen: the width line is up and the
      // pointer is down on the column's edge.
      const grip = await point(page, '[data-landmark="we-table-col-grip"]')
      await page.mouse.move(grip.x, grip.y)
      await page.mouse.down()
      await page.mouse.move(grip.x - 40, grip.y, { steps: 8 })
      console.log(await app.screenshot(`table-drag-${theme}`))
      await page.mouse.up()
      await settle(page)

      // The plus sign at the table's bottom edge, which is what adds a row.
      const bottom = await page.evaluate(() => {
        const rect = document.querySelector('table[data-landmark="we-table"]').getBoundingClientRect()
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.bottom + 8) }
      })
      await page.mouse.move(bottom.x, bottom.y)
      await page.waitForSelector('[data-landmark="we-table-add"]:not([hidden])', { timeout: 3000 })
      console.log(await app.screenshot(`table-add-${theme}`))

      // A second, empty table: the grid an author sees before typing into it.
      await page.keyboard.press('Meta+ArrowDown')
      await settle(page)
      await openPicker(page)
      await press(page, '.we-table-picker-cell[data-row="3"][data-col="3"]')
      await waitTables(page, 2)
      await page.keyboard.press('Meta+ArrowDown')
      await settle(page)
      console.log(await app.screenshot(`table-empty-${theme}`))
    } catch (error) {
      console.log(await app.screenshot(`table-shots-${theme}-fail`))
      console.log(app.consoleLines.join('\n'))
      throw error
    }
  }
})

test('表格：拖过列宽之后，屏幕上的比例就是 Word 里的比例，一次 ⌘Z 全收回', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-table-widths')
  try {
    await openManuscript(page)
    await openPicker(page)
    await press(page, '.we-table-picker-cell[data-row="4"][data-col="3"]')
    await waitTables(page, 1)
    await settle(page)

    /** Every column's drawn width, in px, in column order. */
    // Layout pixels: `colwidth` is written in them, and the sheet's zoom paints
    // the page with a transform that `getBoundingClientRect` would include. The
    // proportions below are the same either way; the widths written down are not.
    const rendered = () =>
      page.evaluate(() =>
        [...document.querySelector('table[data-landmark="we-table"]').rows[0].cells].map((cell) => cell.offsetWidth)
      )
    const declared = async () => (await tables(page))[0].map((row) => row.map((cell) => cell.colwidth))

    const before = await rendered()
    assert.equal(before.length, 3, '4×3：三列')
    assert.ok(
      (await declared()).every((row) => row.every((colwidth) => colwidth === null)),
      '还没拖过：这张表不声明列宽，按内容排'
    )

    // One boundary is dragged. The two columns the reader never touched are
    // exactly the ones an export used to have to guess at.
    const grip = await point(page, '[data-landmark="we-table-col-grip"]')
    await page.mouse.move(grip.x, grip.y)
    await page.mouse.down()
    await page.mouse.move(grip.x - 60, grip.y, { steps: 12 })
    await page.mouse.up()
    await settle(page)
    // The widths are written a frame after the drag's own step.
    await page.waitForFunction(
      () => {
        let written = 0
        let cells = 0
        window.__asideWritingEditor
          .getManuscript()
          .doc.descendants((node) => {
            if (node.type.name !== 'table_row') return true
            node.forEach((cell) => {
              cells += 1
              if (Array.isArray(cell.attrs.colwidth)) written += 1
            })
            return true
          })
        return cells > 0 && written === cells
      },
      undefined,
      { timeout: 5000 }
    )

    const after = await rendered()
    assert.ok(after[0] < before[0] - 20, `第一列应被拖窄：${before[0]} → ${after[0]}`)
    // Every cell of every row says what the column is, not only the dragged one:
    // a table with widths is a table that keeps them.
    const widths = await declared()
    for (const [row, cells] of widths.entries()) {
      for (const [column, colwidth] of cells.entries()) {
        assert.ok(Array.isArray(colwidth), `第 ${row + 1} 行第 ${column + 1} 格也写了列宽`)
        assert.ok(
          Math.abs(colwidth[0] - after[column]) <= 1,
          `第 ${column + 1} 列写的是屏幕上的 ${after[column]}，文档里是 ${colwidth[0]}`
        )
      }
    }

    // --- the page prints those proportions --------------------------------
    const target = join(app.userData, 'exports', '表格实验.docx')
    await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.locator('.manuscript-export-menu .library-menu-row', { hasText: 'Word' }).click({ timeout: 5000 })
    await page.waitForFunction(() => /已导出/.test(document.querySelector('.notice')?.textContent ?? ''), undefined, {
      timeout: 30_000
    })

    const document = strFromU8(unzipSync(new Uint8Array(readFileSync(target)))['word/document.xml'])
    const grid = [...document.matchAll(/<w:gridCol w:w="(\d+)"/g)].map((match) => Number(match[1]))
    assert.equal(grid.length, 3, `Word 的表格应是三列：${JSON.stringify(grid)}`)
    const onScreen = after.reduce((sum, width) => sum + width, 0)
    const onPage = grid.reduce((sum, width) => sum + width, 0)
    after.forEach((width, column) => {
      const screenShare = width / onScreen
      const pageShare = grid[column] / onPage
      assert.ok(
        Math.abs(screenShare - pageShare) <= 0.02,
        `第 ${column + 1} 列：屏幕 ${(screenShare * 100).toFixed(1)}%，Word ${(pageShare * 100).toFixed(1)}%（${JSON.stringify(grid)}）`
      )
    })

    // --- one ⌘Z takes the whole drag back ---------------------------------
    // The export left the focus on the menu button; the reader's undo is the
    // editor's, so the caret goes back into the table first.
    await pressCell(page, 1, 0)
    await page.keyboard.press('Meta+z')
    await settle(page)
    assert.ok(
      (await declared()).every((row) => row.every((colwidth) => colwidth === null)),
      '一次 ⌘Z 之后这张表不再声明列宽'
    )
    const restored = await rendered()
    restored.forEach((width, column) => {
      assert.ok(
        Math.abs(width - before[column]) <= 1,
        `第 ${column + 1} 列回到拖之前：${before[column]} → ${width}`
      )
    })
  } catch (error) {
    console.log(await app.screenshot('writing-table-widths-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('表格：右键删列删到最后一列，整块（含表题）消失，⌘Z 一次回来；删除表格同样整块消失', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-table-block')
  try {
    await openManuscript(page)
    await page.setViewportSize({ width: 1728, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1728, undefined, { timeout: 10000 })
    await settle(page)

    /** The real right-click on a cell, then one row of the menu it opened. */
    const menuOnCell = async (label) => {
      const at = await point(page, 'table[data-landmark="we-table"] th, table[data-landmark="we-table"] td')
      await page.mouse.click(at.x, at.y, { button: 'right' })
      await page.waitForSelector('[role="menuitem"]', { timeout: 5000 })
      await pressMenuItem(page, label)
      await settle(page)
    }
    const blocks = () =>
      page.evaluate(() => {
        const doc = window.__asideWritingEditor.getManuscript().doc
        const kinds = []
        let caption = ''
        doc.descendants((node) => {
          if (['table_block', 'table_caption', 'table'].includes(node.type.name)) kinds.push(node.type.name)
          if (node.type.name === 'table_caption') caption = node.textContent
          return true
        })
        return { kinds, caption, rendered: document.querySelectorAll('.we-prose table').length }
      })

    // --- a 2 × 2 table, placed after the paragraph -------------------------
    await assertUnderPicker(page, await openPicker(page))
    const pick = await point(page, '.we-table-picker-cell[data-row="2"][data-col="2"]')
    await page.mouse.click(pick.x, pick.y)
    await page.waitForSelector('.we-table-picker', { state: 'hidden', timeout: 3000 })
    await waitTables(page, 1)
    assert.deepEqual((await blocks()).kinds, ['table_block', 'table_caption', 'table'], 'a block with its caption and table')

    // --- 删除列 twice: the first takes a column, the second the whole block --
    await menuOnCell('删除列')
    let now = await blocks()
    assert.deepEqual(now.kinds, ['table_block', 'table_caption', 'table'], 'one column left, still a table')
    assert.equal((await waitTables(page, 1))[0][0].length, 1, 'one column')

    await menuOnCell('删除列')
    now = await blocks()
    assert.deepEqual(now.kinds, [], 'the last column took the block, caption included')
    assert.equal(now.rendered, 0, 'nothing of the table is on the page')

    // Saved: what is written is the document without the block.
    await page.waitForFunction(
      () => /已保存/.test(document.querySelector('.manuscript-save')?.getAttribute('aria-label') ?? ''),
      undefined,
      { timeout: 10000 }
    )
    await settle(page)
    assert.deepEqual((await blocks()).kinds, [], 'the document that was saved has no table_block')

    // --- one ⌘Z brings the whole block back, caption and table --------------
    await page.keyboard.press('Meta+z')
    await settle(page)
    const back = await blocks()
    assert.deepEqual(back.kinds, ['table_block', 'table_caption', 'table'], 'the block came back in one step, caption included')
    assert.equal(back.rendered, 1, 'and it is drawn again')

    // --- 删除表格 removes the block in one press ---------------------------
    await menuOnCell('删除表格')
    const gone = await blocks()
    assert.deepEqual(gone.kinds, [], '删除表格 removes the block, not just its cells')
    assert.equal(gone.rendered, 0)
  } catch (error) {
    console.log(await app.screenshot('writing-table-block-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
