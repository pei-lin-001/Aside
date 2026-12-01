import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { launchApp } from './harness.mjs'

/**
 * 文稿, end to end: the rail entry, the list, 新建, and what a save leaves on
 * disk.
 *
 * The disk is the assertion here, not the DOM: a manuscript view that says
 * 已保存 while `document.json` still holds the seeded sentence would pass every
 * screen check and lose the reader's writing. So the scenario types, waits, and
 * reads the file the main process wrote.
 */

const SETTINGS = (fake) => settingsFor({ baseURL: fake.baseURL })

/** Waits until `document.json` says `needle`, or fails with what it does say. */
async function documentSays(page, path, needle, timeout = 8000) {
  const deadline = Date.now() + timeout
  let last = ''
  for (;;) {
    last = await page.evaluate((file) => window.api.e2e.readFile(file), path).catch(() => '')
    if (last.includes(needle)) return last
    if (Date.now() > deadline)
      throw new Error(`document.json 里没有「${needle}」，现在是：${last.slice(0, 400)}`)
    await page.waitForTimeout(100)
  }
}

async function boot(t, label, { seed } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, SETTINGS(fake))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      // `folder` is the project (the harness's own notes.md, second.md, code.ts
      // are in it); `mkdtemp` keeps each launch's manuscripts apart.
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...(seed ? await seed({ userData, root: project, fake }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

const entry = (page, label) => page.locator(`.rail-entry[aria-label="${label}"]`)

async function openList(page, rows) {
  console.error('[step] open list')
  await entry(page, '文稿').click()
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (count) => document.querySelectorAll('.manuscript-row').length === count,
    rows,
    { timeout: 10000 }
  )
}

test('左栏进文稿列表：一行是标题、项目、字数、时间；空的列表只有新建', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-list', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('面向长文档的增量排版', '正文一句。'))
      return { dir }
    }
  })
  try {
    // The entry is a place with a count, like 论文库, and the count is read
    // with the boot rather than with the first click.
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.rail-entry').length === 3 &&
        document.querySelector('.rail-entry[aria-label="文稿"]')?.textContent?.includes('1'),
      undefined,
      { timeout: 10000 }
    )

    await openList(page, 1)
    assert.equal(await entry(page, '文稿').getAttribute('aria-current'), 'page')
    const row = await page.locator('.manuscript-row').first().innerText()
    assert.match(row, /面向长文档的增量排版/)
    assert.match(row, /NOBLE/)
    // 标题 10 + 正文 5, non-whitespace only.
    assert.match(row, /15 字/)
    assert.match(row, /刚刚/)
  } catch (error) {
    console.log(await app.screenshot('writing-list-fail'))
    throw error
  }
})

test('新建文稿：建在当前筛选的项目里，立刻打开，名字不冲突', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-create', {
    seed: async ({ root }) => {
      await writeManuscript(root, '未命名文稿', manuscript('已有的一篇', '正文'))
      return {}
    }
  })
  try {
    await openList(page, 1)
    await page.locator('.library-import').click()
    // The new one opens at once: a list that stays put after 新建 is a click
    // with nothing to show for it.
    await page.waitForSelector('.we-page', { timeout: 5000 })
    assert.equal(await page.locator('.manuscript-head-title').innerText(), '未命名文稿 2')
    assert.match(await page.locator('.manuscript-save').innerText(), /已保存/)

    // The folder is the name, and it is inside the project's 文稿 folder.
    const written = await page.evaluate(
      (dir) => window.api.e2e.dir(dir),
      join(app.seed.project, '文稿')
    )
    assert.deepEqual(written.sort(), ['未命名文稿', '未命名文稿 2'])
  } catch (error) {
    console.log(await app.screenshot('writing-create-fail'))
    throw error
  }
})

test('输入后自动保存到磁盘；重开内容还在', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-save', {
    seed: async ({ root }) => writeManuscript(root, '开题报告', manuscript('第一次打开', '原来的正文'))
  })
  try {
    await openList(page, 1)
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 5000 })
    const file = join(app.seed.project, '文稿', '开题报告', 'document.json')

    // Typing lands in the document, and the debounced save writes it.
    await page.locator('.we-page p').last().click()
    await page.keyboard.press('End')
    await page.keyboard.type('加一句。')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 5000 }
    )
    await documentSays(page, file, '加一句')

    // Reopening reads what is on disk: the file is the manuscript, not the view.
    await page.locator('.manuscript-back').click()
    await openList(page, 1)
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.we-page')?.textContent?.includes('加一句'),
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await app.screenshot('writing-save-fail'))
    throw error
  }
})

test('保存中切到别的文稿：先写完再走，两边都对', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-switch', {
    seed: async ({ root }) => {
      await writeManuscript(root, '甲', manuscript('甲文稿', '甲的正文'))
      await writeManuscript(root, '乙', manuscript('乙文稿', '乙的正文'))
    }
  })
  try {
    await openList(page, 2)
    await page.locator('.manuscript-row[data-manuscript-folder="甲"] .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 5000 })
    await page.locator('.we-page p').last().click()
    await page.keyboard.press('End')
    await page.keyboard.type('交代一句。')
    // Leave before the 800 ms debounce has had time to fire.
    await page.locator('.manuscript-back').click()
    await openList(page, 2)
    await documentSays(page, join(app.seed.project, '文稿', '甲', 'document.json'), '交代一句')
    // The next manuscript is its own: nothing from 甲 leaked into it.
    await page.locator('.manuscript-row[data-manuscript-folder="乙"] .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 5000 })
    const shown = await page.locator('.we-page').innerText()
    assert.match(shown, /乙的正文/)
    assert.equal(shown.includes('交代一句'), false)
  } catch (error) {
    console.log(await app.screenshot('writing-switch-fail'))
    throw error
  }
})

test('文稿文件夹被外面删掉：视图显示缺失，不重建文件夹', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-missing', {
    seed: async ({ root }) =>
      writeManuscript(root, '开题报告', manuscript('开题报告', '正文'))
  })
  try {
    await openList(page, 1)
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 5000 })
    const dir = join(app.seed.project, '文稿', '开题报告')
    await page.evaluate((target) => window.api.e2e.remove(target), dir)

    // Back to the list: the row is gone, because a folder without a
    // document.json is not a row that could be opened.
    await page.locator('.manuscript-back').click()
    await page.waitForSelector('.library-sheet', { timeout: 10000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.manuscript-row').length === 0,
      undefined,
      { timeout: 10000 }
    )
    // Opening the path again — what a project browser would do — says missing
    // and creates nothing.
    const state = await page.evaluate(async (folder) => {
      return window.api.writing.read({ projectId: 'p1', folder })
    }, '开题报告')
    assert.equal(state.status, 'missing')
    const names = await page.evaluate(
      (target) => window.api.e2e.dir(target),
      join(app.seed.project, '文稿')
    )
    assert.deepEqual(names, [])
  } catch (error) {
    console.log(await app.screenshot('writing-missing-fail'))
    throw error
  }
})

test('删除：二次确认后文件夹进废纸篓，行和视图都让位', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-delete', {
    seed: async ({ root }) => {
      await writeManuscript(root, '要删的', manuscript('要删的', '正文'))
      await writeManuscript(root, '留下的', manuscript('留下的', '正文'))
    }
  })
  try {
    await openList(page, 2)
    await page.locator('.manuscript-row[data-manuscript-folder="要删的"]').hover()
    await page
      .locator('.manuscript-row[data-manuscript-folder="要删的"] .library-act[aria-label="更多"]')
      .click()
    await page.locator('.manuscript-menu [role="menuitem"]', { hasText: '删除' }).click()
    await page.waitForSelector('.scrim-confirm', { timeout: 5000 })
    assert.match(await page.locator('.scrim-confirm').innerText(), /要删的/)
    await page.locator('.scrim-confirm button', { hasText: '删除' }).click()

    await page.waitForFunction(
      () => document.querySelectorAll('.manuscript-row').length === 1,
      undefined,
      { timeout: 5000 }
    )
    // The trash, not rm: the folder is not where it was, and the stubbed trash
    // holds it by name (`e2eWriting.ts` — macOS TCC refuses a test process the
    // real one).
    const names = await page.evaluate(
      (target) => window.api.e2e.dir(target),
      join(app.seed.project, '文稿')
    )
    assert.deepEqual(names, ['留下的'])
    const trash = await page.evaluate(() => window.api.e2e.trash())
    assert.equal(trash.length, 1)
    assert.match(trash[0], /要删的$/)
  } catch (error) {
    console.log(await app.screenshot('writing-delete-fail'))
    throw error
  }
})

test('Esc：文稿视图里不关视图，浮层里的 Esc 只关浮层', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-escape', {
    seed: async ({ root }) => writeManuscript(root, '开题报告', manuscript('开题报告', '正文'))
  })
  try {
    await openList(page, 1)
    await page.locator('.manuscript-row .library-main').click()
    await page.waitForSelector('.we-page', { timeout: 5000 })

    // The editor needs Escape (it closes a suggestion, a formula panel); the
    // view itself is not a surface and must stay.
    await page.locator('.we-page p').first().click()
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('.we-page').count(), 'Esc 把文稿关掉了')

    // A menu closed by Escape leaves the view alone too.
    await page.locator('.manuscript-export').click()
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => !document.querySelector('.manuscript-export-menu'),
      undefined,
      { timeout: 5000 }
    )
    assert.ok(await page.locator('.we-page').count())
  } catch (error) {
    console.log(await app.screenshot('writing-escape-fail'))
    throw error
  }
})
