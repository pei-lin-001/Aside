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
import { launchApp, settled, switchTo } from './harness.mjs'

/**
 * The composer's foot at the narrow end: three chips, and a row that gives way
 * from the least important end instead of cutting every word. The branch pane is
 * 330px wide whatever the window is, so this is measured on the pane rather than
 * on the window.
 */

const PRESET = '主思考（长上下文）'

/** The three controls of one composer, as boxes. */
async function picks(page, scope) {
  return page.evaluate((root) => {
    const row = document.querySelector(`${root} .composer-picks`)
    if (!row) return null
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }
    }
    const value = row.querySelector('.picks-preset .select-value')
    const buttons = [...row.querySelectorAll('.select-button')].map(box)
    return {
      mode: row.getAttribute('data-picks'),
      row: box(row),
      buttons,
      preset: value
        ? { scroll: value.scrollWidth, client: value.clientWidth, text: value.textContent }
        : null,
      permissionHidden: (() => {
        const value = row.querySelector('.picks-permission .select-value')
        return value ? getComputedStyle(value).display === 'none' : false
      })(),
      permissionLabel: row
        .querySelector('.picks-permission .select-button')
        ?.getAttribute('title'),
      lines: new Set([...row.querySelectorAll('.select-button')].map((b) => Math.round(b.getBoundingClientRect().top))).size
    }
  }, scope)
}

function assertRow(measured, where) {
  assert.ok(measured, `${where} 没有底栏`)
  assert.equal(measured.lines, 1, `${where}：三个选择在一行上，不折行`)
  // No two chips overlap, and none leaves the row's box.
  for (let index = 1; index < measured.buttons.length; index += 1) {
    assert.ok(
      measured.buttons[index].left >= measured.buttons[index - 1].right - 0.5,
      `${where}：第 ${index + 1} 个控件不与前一个相交`
    )
  }
  for (const button of measured.buttons) {
    assert.ok(button.left >= measured.row.left - 0.5, `${where}：控件不越过行的左边`)
    assert.ok(button.right <= measured.row.right + 0.5, `${where}：控件不越过行的右边`)
  }
  // The preset's own name is never cut before both other chips are icons.
  if (measured.mode !== 'preset') {
    assert.ok(
      measured.preset && measured.preset.scroll <= measured.preset.client + 1,
      `${where}：预设名完整（${measured.preset?.scroll} / ${measured.preset?.client}）`
    )
  }
}

async function boot(t, label) {
  const folder = await makeProjectFolder('picks')
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.presets[0].name = PRESET
      await writeSettings(userData, settings)
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(
        userData,
        makeSession({
          id: 'conv-p',
          title: '底栏',
          projectId: 'p1',
          nodes: {
            q1: { id: 'q1', role: 'user', content: '第一问', createdAt: 1 },
            a1: {
              id: 'a1',
              role: 'assistant',
              content: '这条回答可以开一条分支，看看窄栏里的底栏。',
              createdAt: 2
            }
          },
          nodeIds: ['q1', 'a1']
        })
      )
      return undefined
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 700))
  await page.waitForTimeout(350)
  return { app, page }
}

/** The pane is clamped to its 330px minimum once the window cannot spare more. */
async function windowWidth(app, page, width) {
  await app.app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0].setSize(size.width, size.height)
  }, { width, height: 700 })
  await page.waitForTimeout(450)
  return page.evaluate(() => ({
    pane: Math.round(document.querySelector('.margin').getBoundingClientRect().width),
    window: window.innerWidth
  }))
}

test('窄窗底栏：主栏与 330px 分支栏里三个选择不重叠、不折行，预设名不被截', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'picks-1024')
  try {
    await switchTo(page, 'conv-p')
    await settled(page)
    const main = await picks(page, '.page')
    assert.ok(main.buttons.length >= 2, `主栏底栏有选择（读到 ${main.buttons.length}）`)
    assertRow(main, '主栏')
    await app.screenshot('picks-main-light')

    // Open a branch, then the project's file beside it: with a file open the
    // branch pane gives way to the sheet and lands on its 330px minimum — the
    // arrangement the report measured.
    await page.locator('.msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .composer-margin', { timeout: 8000 })
    await page.keyboard.press('Meta+p')
    await page.waitForSelector('.quick-search input', { timeout: 5000 })
    await page.keyboard.type('notes')
    await page.waitForTimeout(300)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.file-head .file-name', { timeout: 5000 })
    await settled(page)
    const width = await page.evaluate(() =>
      Math.round(document.querySelector('.margin').getBoundingClientRect().width)
    )
    assert.ok(width >= 328 && width <= 340, `右栏停在 330px（读到 ${width}）`)

    const branch = await picks(page, '.margin')
    assertRow(branch, '右栏 330px')
    assert.ok(branch.buttons.length >= 3, `右栏三颗控件都在（读到 ${branch.buttons.length}）`)
    // The permission chip gave way first, and its name is still readable.
    assert.notEqual(branch.mode, 'full', `窄栏里权限收成了图标（模式 ${branch.mode}）`)
    assert.match(branch.permissionLabel ?? '', /权限模式：/, '图标上的 title 是完整名称')
    assert.equal(branch.permissionHidden, true, '图标态不再显示（也不截断）权限名')

    await app.screenshot('picks-narrow-light')

    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    await page.waitForTimeout(250)
    await app.screenshot('picks-narrow-dark')
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light'
    })

    // Closing the file gives the pane its room back, and the words come back.
    await page.locator('.file-head .close').first().click()
    await page.waitForTimeout(700)
    const wider = await picks(page, '.margin')
    assertRow(wider, '放回宽栏')
    assert.ok(
      wider.mode === 'full' || wider.mode === 'permission',
      `放得下就恢复（模式 ${wider.mode}）`
    )
  } catch (error) {
    console.log(await app.screenshot('picks-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
