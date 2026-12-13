import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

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
  let last = ''
  try {
    await waitUntil(
      async () => {
        last = await page.evaluate((file) => window.api.e2e.readFile(file), path).catch(() => '')
        return last.includes(needle)
      },
      { timeoutMs: timeout, what: `document.json 里出现「${needle}」` }
    )
  } catch {
    throw new Error(`document.json 里没有「${needle}」，现在是：${last.slice(0, 400)}`)
  }
  return last
}

async function boot(t, label, { seed, session = true } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, SETTINGS(fake))
      // A window that starts with nothing open is a reader who has not typed
      // anything yet: the app's own empty conversation, no project.
      if (session)
        await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      // `folder` is the project (the harness's own notes.md, second.md, code.ts
      // are in it); `mkdtemp` keeps each launch's manuscripts apart.
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...(seed ? await seed({ userData, root: project, folder, fake }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** Every conversation on disk that a manuscript owns, read from its files. */
async function manuscriptSessions(userData) {
  const dir = join(userData, 'sessions')
  const names = (await readdir(dir)).filter(
    (name) => name.endsWith('.json') && name !== 'index.json'
  )
  const sessions = []
  for (const name of names) {
    const session = JSON.parse(await readFile(join(dir, name), 'utf8'))
    if (session.manuscript) sessions.push(session)
  }
  return sessions
}

/**
 * Waits for the conversation a question under `folder` wrote, and answers it.
 *
 * The session file is the fact: the page can look still while the first
 * question is still being written, so this polls the folder, not a timer.
 */
async function manuscriptSession(userData, folder, timeout = 8000) {
  return waitUntil(
    async () =>
      (await manuscriptSessions(userData)).find((session) => session.manuscript.folder === folder),
    { timeoutMs: timeout, intervalMs: 20, what: `「${folder}」的会话文件` }
  )
}

const entry = (page, label) => page.locator(`.rail-entry[aria-label="${label}"]`)

/**
 * 文稿: the list fills the middle column and its rows are the reader's click.
 *
 * `goto` takes the same store action the rail entry calls, so the place is
 * reached the reader's way without depending on where the pointer happens to
 * be; the row count is still a condition, because a list drawn empty and filled
 * a frame later is not the list.
 */
async function openList(page, rows) {
  await goto(page, 'manuscripts')
  await page.waitForFunction(
    (count) => document.querySelectorAll('.manuscript-row').length === count,
    rows,
    { timeout: 10000 }
  )
  await settle(page)
}

/** A list row by folder; the row is the landmark, the name is the seed's. */
async function rowIndex(page, folder) {
  const index = await page.evaluate(
    (name) =>
      [...document.querySelectorAll('.manuscript-row')].findIndex(
        (row) => row.dataset.manuscriptFolder === name
      ),
    folder
  )
  assert.ok(index >= 0, `文稿列表里没有「${folder}」`)
  return index
}

/** Opens one manuscript from the list the way the reader does: its main button. */
async function openManuscriptRow(page, folder) {
  await act(page, { kind: 'click', landmark: 'manuscript-row', index: await rowIndex(page, folder) })
  await page.waitForSelector('.we-page', { timeout: 10000 })
}

test('左栏进文稿列表：一行是标题、项目、字数、时间；空的列表只有新建', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-list', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('面向长文档的增量排版', '正文一句。'))
      return { dir }
    }
  })
  try {
    // The entry is a place with a count, and the count is read with the boot
    // rather than with the first click. This build has one such entry: 文稿.
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.rail-entry').length === 1 &&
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
    // `act` names a control by its aria-label and 新建文稿 is named by its own
    // words, so this press is the locator's (see the report).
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
    await openManuscriptRow(page, '开题报告')
    const file = join(app.seed.project, '文稿', '开题报告', 'document.json')

    // Typing lands in the document, and the debounced save writes it.
    await act(page, 'click:sheet-text')
    await page.keyboard.press('End')
    await page.keyboard.type('加一句。')
    await documentSays(page, file, '加一句')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 5000 }
    )

    // Reopening reads what is on disk: the file is the manuscript, not the view.
    await act(page, 'click:page-head control=文稿')
    await openList(page, 1)
    await openManuscriptRow(page, '开题报告')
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
    await openManuscriptRow(page, '甲')
    await act(page, 'click:sheet-text')
    await page.keyboard.press('End')
    await page.keyboard.type('交代一句。')
    // Leave before the 800 ms debounce has had time to fire.
    await act(page, 'click:page-head control=文稿')
    await openList(page, 2)
    await documentSays(page, join(app.seed.project, '文稿', '甲', 'document.json'), '交代一句')
    // The next manuscript is its own: nothing from 甲 leaked into it.
    await openManuscriptRow(page, '乙')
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
    await openManuscriptRow(page, '开题报告')
    const dir = join(app.seed.project, '文稿', '开题报告')
    await page.evaluate((target) => window.api.e2e.remove(target), dir)

    // Back to the list: the row is gone, because a folder without a
    // document.json is not a row that could be opened.
    await act(page, 'click:page-head control=文稿')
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
    // The row's menu button is revealed on hover; a row the pointer is not on
    // draws it transparent, and a transparent control is not a control the
    // reader can press.
    await act(page, { kind: 'hover', landmark: 'manuscript-row', index: await rowIndex(page, '要删的') })
    await act(page, {
      kind: 'click',
      landmark: 'manuscript-row',
      index: await rowIndex(page, '要删的'),
      control: '更多'
    })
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
    await openManuscriptRow(page, '开题报告')

    // The editor needs Escape (it closes a suggestion, a formula panel); the
    // view itself is not a surface and must stay.
    await act(page, 'click:sheet-text')
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('.we-page').count(), 'Esc 把文稿关掉了')

    // A menu closed by Escape leaves the view alone too.
    await act(page, 'click:page-head control=导出')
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

/**
 * 文稿 is a place of the left rail, beside the paper library: opening one is
 * the list's to decide, not the conversation that happens to be on screen.
 * These three scenarios are the reader's report — a click that did nothing
 * whenever no conversation, or another project's conversation, was open. The
 * conversation beside the manuscript is the manuscript's own: not the one that
 * was open, and not its project's either.
 */

test('没有打开的对话：新建文稿直接进编辑器，能写字', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-idle', { session: false })
  try {
    // The app opens on its own empty conversation: no project, no question.
    await page.waitForSelector('.composer-page textarea.composer-input', { timeout: 20000 })
    await openList(page, 0)
    await page.locator('.library-import').click()
    await page.waitForSelector('.we-page', { timeout: 10000 })

    // The right column is the new manuscript's own conversation: its blank
    // input box. It belongs to the manuscript, so the rail shows no row for it.
    await page.waitForFunction(
      () =>
        document.querySelector('.margin textarea.composer-input')?.getAttribute('placeholder') ===
        '问点什么…',
      undefined,
      { timeout: 10000 }
    )
    assert.equal(await page.locator('.rail-item.is-active').count(), 0, '文稿的对话不在左栏')
    assert.equal(await page.locator('.rail-item').count(), 1, '左栏还是启动时那一场空对话')

    await act(page, 'click:sheet-text')
    await page.keyboard.press('End')
    await page.keyboard.type('刚建的一份。')
    await documentSays(page, join(app.seed.project, '文稿', '未命名文稿', 'document.json'), '刚建的一份。')
  } catch (error) {
    console.log(await app.screenshot('writing-idle-fail'))
    throw error
  }
})

test('对话在项目 A：打开项目 B 的文稿，右侧是这篇文稿自己的对话', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-other-project', {
    seed: async ({ userData, root, folder }) => {
      const other = await makeFolder(folder, 'manuscripts-b')
      await writeProject(userData, [
        projectRow({ id: 'p1', name: 'NOBLE', root }),
        projectRow({ id: 'p2', name: 'HSISR', root: other })
      ])
      await writeManuscript(other, 'B 的文稿', manuscript('B 的文稿', 'B 的正文'))
      // Two conversations in B: they stay in the rail and keep what they hold;
      // the manuscript has a conversation of its own.
      await writeSession(
        userData,
        makeSession({
          id: 'conv-old',
          title: 'B 早先的对话',
          projectId: 'p2',
          createdAt: 1000,
          updatedAt: 1000,
          nodes: { u: { id: 'u', role: 'user', content: 'B 较早的一问' } }
        })
      )
      await writeSession(
        userData,
        makeSession({
          id: 'conv-new',
          title: 'B 最近的对话',
          projectId: 'p2',
          createdAt: 2000,
          updatedAt: 2000,
          nodes: { v: { id: 'v', role: 'user', content: 'B 最近的一问' } }
        })
      )
      return {}
    }
  })
  try {
    // The window starts in project A; the manuscript is B's.
    await page.waitForFunction(
      () => document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id') === 'conv-a',
      undefined,
      { timeout: 10000 }
    )
    await openList(page, 1)
    await openManuscriptRow(page, 'B 的文稿')

    assert.equal(await page.locator('.rail-item.is-active').count(), 0, '文稿的对话不在左栏')
    assert.equal(await page.locator('.rail-item').count(), 3, 'A 和 B 的三场普通对话还在')
    const margin = await page.locator('.margin').innerText()
    assert.equal(margin.includes('B 最近的一问'), false, '右侧开的是 B 的对话')
    assert.equal(margin.includes('B 较早的一问'), false, '右侧开的是 B 的对话')
    assert.equal(
      await page.locator('.margin textarea.composer-input').getAttribute('placeholder'),
      '问点什么…'
    )

    // A question here lands in the manuscript's own conversation. It keeps B's
    // project, so the question still sees the draft's files, and B's own
    // conversations are left as they were.
    const box = page.locator('.margin textarea.composer-input')
    await box.fill('B 的文稿第二段靠谱吗')
    await box.press('Enter')
    await page.waitForSelector('.margin .msg-reply .prose', { timeout: 15000 })
    const session = await manuscriptSession(app.userData, 'B 的文稿')
    assert.equal(session.projectId, 'p2', '文稿的对话不在文稿的项目里')
    assert.ok(
      Object.values(session.nodes).some((node) =>
        node.content?.includes('B 的文稿第二段靠谱吗')
      ),
      '问题没有落在文稿自己的对话里'
    )
    const untouched = JSON.parse(
      await readFile(join(app.userData, 'sessions', 'conv-new.json'), 'utf8')
    )
    assert.deepEqual(Object.keys(untouched.nodes), ['v'], 'B 的对话被写进了问题')
  } catch (error) {
    console.log(await app.screenshot('writing-other-project-fail'))
    throw error
  }
})

test('文稿自己的对话：空白输入框，提问后才落盘', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-new-project-convo', {
    seed: async ({ userData, root, folder }) => {
      const other = await makeFolder(folder, 'manuscripts-b')
      await writeProject(userData, [
        projectRow({ id: 'p1', name: 'NOBLE', root }),
        projectRow({ id: 'p2', name: 'HSISR', root: other })
      ])
      await writeManuscript(other, 'B 的文稿', manuscript('B 的文稿', 'B 的正文'))
      return {}
    }
  })
  try {
    await openList(page, 1)
    await openManuscriptRow(page, 'B 的文稿')

    // Blank, and nothing is on disk yet: an unwritten conversation that never
    // gets a question must leave no trace.
    await page.waitForFunction(
      () =>
        document.querySelector('.margin textarea.composer-input')?.getAttribute('placeholder') ===
        '问点什么…',
      undefined,
      { timeout: 10000 }
    )
    assert.equal(await page.locator('.rail-item.is-active').count(), 0, '文稿的对话不在左栏')
    assert.deepEqual(await manuscriptSessions(app.userData), [], '提问前不写盘')

    // The first question writes it, with the manuscript's own address.
    const box = page.locator('.margin textarea.composer-input')
    await box.fill('这段结论成立吗')
    await box.press('Enter')
    await page.waitForSelector('.margin .msg-reply .prose', { timeout: 15000 })
    const session = await manuscriptSession(app.userData, 'B 的文稿')
    assert.deepEqual(session.manuscript, { projectId: 'p2', folder: 'B 的文稿' })
    assert.equal(session.projectId, 'p2', '文稿的对话不在文稿的项目里')

    // A closed layer comes back from the head's 对话, exactly as on a file, and
    // it is the same conversation. (That button has no aria-label — it is named
    // by its own words — so its press is a locator's; see the report.)
    await act(page, 'click:right-pane control=关闭对话')
    const talk = page.locator('.manuscript-head .file-act')
    await talk.waitFor({ timeout: 5000 })
    await talk.click()
    await page.waitForFunction(
      () =>
        document
          .querySelector('.margin .msg-ask .ask-text')
          ?.textContent?.includes('这段结论成立吗'),
      undefined,
      { timeout: 10000 }
    )
  } catch (error) {
    console.log(await app.screenshot('writing-new-project-convo-fail'))
    throw error
  }
})

/**
 * The page's three bands are one column: the head, the toolbar and the sheet
 * share their left and right edges and sit centred in the middle column. The
 * head is laid out by the view, the toolbar and paper by the editor, so a
 * geometry that only holds at one width or one view switch is exactly the bug
 * this measures — the sheet used to size itself to its content and stay left.
 */
/**
 * The writing view's geometry, read only once it has stopped moving.
 *
 * Resizing the window, opening the right pane and reopening a manuscript all
 * animate, so the numbers are taken after `settle` has seen the layout stop: a
 * fixed wait can land between two frames and catch the bar and the paper from
 * different layouts, which reads as the shared-edge rule failing. `pane` is the
 * scroller's content box — the box the paper is centred in — not `.page`, so a
 * classic scrollbar does not shift the compared centre.
 */
async function settledLayout(page) {
  await settle(page)
  return page.evaluate(() => {
    const snapshot = () => {
      const edge = (selector) => {
        const node = document.querySelector(selector)
        if (!node) return null
        const box = node.getBoundingClientRect()
        return { left: box.left, right: box.right }
      }
      const bar = document.querySelector('.we-bar')
      const barStyle = getComputedStyle(bar)
      const groups = [...bar.querySelectorAll('.we-bar-group, .we-bar-more')].filter(
        (node) => node.offsetParent !== null
      )
      const tops = groups.map((node) => node.getBoundingClientRect().top)
      const paperBox = document.querySelector('.we-page').getBoundingClientRect()
      const paperWidth = paperBox.width
      // The scale painted on the paper (`nav/zoom.ts`): the paper is laid out as
      // A4 and painted at this factor, so a length on screen is a layout length
      // times it. `auto` fits the paper to the pane, so at a narrow window the
      // screen shows a proportionally smaller page, not a narrower one.
      const zoom = paperBox.width / parseFloat(getComputedStyle(document.querySelector('.we-page')).width)
      const scroller = document.querySelector('.we-scroll')
      const scrollerBox = scroller.getBoundingClientRect()
      // 96dpi, the unit the browser lays out in.
      const cm = 96 / 2.54
      return {
        zoom,
        paperLayout: parseFloat(getComputedStyle(document.querySelector('.we-page')).width),
        bar: edge('.we-bar'),
        paper: edge('.we-page'),
        pane: { left: scrollerBox.left, right: scrollerBox.left + scroller.clientWidth },
        oneRow: tops.every((top) => Math.abs(top - tops[0]) <= 1),
        barHeight: bar.clientHeight,
        barOneLine: parseFloat(barStyle.paddingTop) + parseFloat(barStyle.paddingBottom) + 26,
// A control past the bar's right edge. The bar's full-bleed fade
        // (::after, ±100vmax) inflates bar.scrollWidth but is clipped by the pane.
        // The page's own sideways scroll is separate: at the 75% fit floor a
        // column too narrow for the sheet scrolls it (ED-2), and that is not a
        // toolbar that overflowed.
        barOverflow: Math.max(
          ...[...bar.querySelectorAll('.we-bar-group, .we-bar-more')]
            .filter((node) => node.offsetParent !== null)
            .map((node) => node.getBoundingClientRect().right - bar.getBoundingClientRect().right)
        ),
        pageOverflow: document.querySelector('.we-scroll').scrollWidth - document.querySelector('.we-scroll').clientWidth,
        prose: document.querySelector('.we-prose').getBoundingClientRect().width,
        // The measure the request guarantees, in the paper's own layout pixels:
        // the printed 16cm, or the paper minus the 24px floor of its two side
        // margins. The screen length is this times the painted scale, and it is
        // the layout length that has to hold — a fitted page is the same page.
        measure: Math.min(16 * cm, paperWidth - 48),
        more: !document.querySelector('.we-bar-more').hidden
      }
    }
    return snapshot()
  })
}

test('文稿页眉、工具条、纸面共用一条边，三档宽度与切换之后都对', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-layout', {
    seed: async ({ root }) =>
      writeManuscript(
        root,
        '开题报告',
        manuscript('开题报告', '长文档的排版长期依赖人工逐段调整，费时且容易前后不一致。')
      )
  })
  try {
    await openList(page, 1)
    await openManuscriptRow(page, '开题报告')
    await page.waitForSelector('.we-prose', { timeout: 10000 })

    // Opening a blank page puts the caret at its first line; there is no
    // picture-of-a-page state a reader has to click into.
    const focus = await page.evaluate(() => {
      const prose = document.querySelector('.we-prose')
      const selection = window.getSelection()
      return {
        active: Boolean(prose && prose.contains(document.activeElement)),
        offset: selection?.anchorOffset ?? -1
      }
    })
    assert.equal(focus.active, true, '打开文稿后编辑器没有拿到焦点')
    assert.equal(focus.offset, 0, '光标不在正文开头')

    const measurements = []
    const check = async (label) => {
      for (const width of [1280, 1728, 2560]) {
        // A hidden window cannot grow past the screen; the emulated viewport
        // gives the renderer the width the reader would have on a 2560 display.
        await page.setViewportSize({ width, height: 900 })
        await page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 10000 })
        measurements.push({ label, width, ...(await settledLayout(page)) })
      }
    }

    await check('右栏开着')
    await act(page, 'click:right-pane control=关闭对话')
    await page.waitForFunction(() => !document.querySelector('.margin'), undefined, { timeout: 5000 })
    await check('右栏收起')
    await page.locator('.manuscript-head .file-act').click()
    await page.waitForSelector('.margin textarea.composer-input', { timeout: 5000 })
    await check('右栏叫回')
    await act(page, 'click:page-head control=文稿')
    await page.waitForSelector('.manuscript-row', { timeout: 5000 })
    await openManuscriptRow(page, '开题报告')
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await check('列表来回')

    for (const item of measurements) {
      const where = `${item.label} @${item.width}`
      assert.ok(item.paper && item.pane, `${where}：缺少纸面`)
      // The bands' edges against the paper are the page's own invariant and are
      // measured where it lives (`e2e/writing-page.e2e.mjs`). This scenario keeps
      // the sheet itself: centred in the pane, one row, painted A4 at the scale
      // the fit chose, and a measure that never goes under the printed one.
      const center = (item.paper.left + item.paper.right) / 2
      const paneCenter = (item.pane.left + item.pane.right) / 2
      if (item.pageOverflow <= 1) {
        assert.ok(
          Math.abs(center - paneCenter) <= 2,
          `${where}：纸面中心 ${center} ≠ 中栏中心 ${paneCenter}`
        )
      } else {
        // The fit has a floor (75%): in a column too narrow for it the sheet is
        // wider than the pane and scrolls sideways. Centring is impossible by
        // construction; the page starts inside the pane and its right edge is
        // reachable by scrolling.
        assert.ok(
          item.paper.left >= item.pane.left - 1,
          `${where}：纸面左沿 ${item.paper.left} 跑出中栏 ${item.pane.left}`
        )
        assert.ok(
          item.paper.right <= item.pane.left + (item.pane.right - item.pane.left) + item.pageOverflow + 1,
          `${where}：纸面右沿 ${item.paper.right} 滚动也到不了`
        )
      }
      // The bar keeps one row whatever the width: every group sits on the same
      // line, and the band is no taller than a single line of buttons.
      assert.equal(item.oneRow, true, `${where}：工具条分组不在同一行`)
      assert.ok(
        item.barHeight <= item.barOneLine + 2,
        `${where}：工具条高 ${item.barHeight}，单行应为 ${item.barOneLine}`
      )
      assert.ok(item.barOverflow <= 1, `${where}：工具条横向溢出 ${item.barOverflow}px`)
      // The paper is painted, never re-laid out: what is on screen is A4 times
      // the zoom (`nav/zoom.ts`), so the fit at a narrow pane shows the same
      // page smaller rather than a narrower page with other line breaks.
      assert.ok(
        Math.abs(item.paperLayout - (21 * 96) / 2.54) <= 1,
        `${where}：纸面的版式宽 ${item.paperLayout} 不是 A4`
      )
      assert.ok(
        Math.abs(item.paper.right - item.paper.left - item.paperLayout * item.zoom) <= 1,
        `${where}：纸面不是按 ${item.zoom} 画出来的`
      )
      // The measure: the margin gives way before the text column does. Compared
      // in the paper's own pixels — the screen length divided by the painted
      // scale — because the guarantee is about the line the exporters print,
      // and a fitted page is that same line drawn smaller.
      assert.ok(
        item.prose / item.zoom >= item.measure - 1,
        `${where}：正文行宽 ${(item.prose / item.zoom).toFixed(1)} < 保底 ${item.measure.toFixed(1)}`
      )
    }

    // 更多: at 900 the row does not fit the narrow middle even after the rail
    // auto-folds (ED-2), so the list and indent groups fold; the menu carries
    // their buttons with the same glyph and name, and choosing one runs the real
    // button.
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await settledLayout(page)
    const fold = await page.evaluate(() => ({
      more: !document.querySelector('.we-bar-more').hidden,
      folded: document.querySelectorAll('.we-bar-group.is-folded').length,
      barHeight: document.querySelector('.we-bar').clientHeight
    }))
    assert.equal(fold.more, true, '1024 右栏开着时没有出现「更多」')
    assert.ok(fold.folded > 0, '「更多」出现了，却没有分组收起')
    await act(page, 'click:toolbar control=更多')
    await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
    const moreItems = await page.evaluate(() => {
      const menu = document.querySelector('.we-menu-more')
      const box = menu.getBoundingClientRect()
      const bar = document.querySelector('.we-bar').getBoundingClientRect()
      return {
        items: [...menu.querySelectorAll('.we-menu-item')].map((item) => ({
          name: item.querySelector('.we-menu-text')?.textContent ?? '',
          icon: Boolean(item.querySelector('svg'))
        })),
        right: box.right,
        barRight: bar.right
      }
    })
    assert.ok(moreItems.items.length > 0, '「更多」菜单是空的')
    for (const item of moreItems.items) {
      assert.ok(item.name, '「更多」菜单里有没名字的项')
      assert.equal(item.icon, true, `「更多」里的「${item.name}」没有图标`)
    }
    assert.ok(moreItems.right <= moreItems.barRight + 0.5, '「更多」菜单超出工具条右缘')
    // A real Escape closes it, like every other surface the bar opens.
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.querySelector('.we-menu-more')?.hidden !== false, undefined, {
      timeout: 5000
    })
    // Choosing an item runs the button it stands for: 无序列表 is one of the
    // folded rows here, and the paragraph under the caret becomes a list — a
    // change in the document, not only in the bar.
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    await act(page, 'click:toolbar control=更多')
    await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
    await page.locator('.we-menu-more .we-menu-item', { hasText: '无序列表' }).click()
    await page.waitForSelector('.we-prose ul li', { timeout: 5000 })
    // Turn it back off through the same menu, then check the row survived it.
    await act(page, 'click:toolbar control=更多')
    await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
    await page.locator('.we-menu-more .we-menu-item', { hasText: '无序列表' }).click()
    await page.waitForFunction(
      () => document.querySelectorAll('.we-prose ul').length === 0,
      undefined,
      { timeout: 5000 }
    )
    const afterMenu = await page.evaluate(() => {
      const bar = document.querySelector('.we-bar')
      const tops = [...bar.querySelectorAll('.we-bar-group, .we-bar-more')]
        .filter((node) => node.offsetParent !== null)
        .map((node) => node.getBoundingClientRect().top)
      return {
        oneRow: tops.every((top) => Math.abs(top - tops[0]) <= 1),
        height: bar.clientHeight,
        // A control past the bar's right edge; the bar's full-bleed fade
        // (::after, ±100vmax) inflates scrollWidth but is clipped by the pane.
        overflow: Math.max(
          ...[...bar.querySelectorAll('.we-bar-group, .we-bar-more')]
            .filter((node) => node.offsetParent !== null)
            .map((node) => node.getBoundingClientRect().right - bar.getBoundingClientRect().right)
        )
      }
    })
    assert.equal(afterMenu.oneRow, true, '点过「更多」之后工具条折行了')
    assert.ok(afterMenu.height <= fold.barHeight + 1, '点过「更多」之后工具条变高了')
    assert.ok(afterMenu.overflow <= 1, '点过「更多」之后工具条横向溢出')

    // 导出菜单: real Escape and a real press outside both close it, and it
    // grows left from the button so its right edge stays inside the head.
    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    const menu = await page.evaluate(() => {
      const box = document.querySelector('.manuscript-export-menu').getBoundingClientRect()
      const head = document.querySelector('.manuscript-head-row').getBoundingClientRect()
      return { right: box.right, top: box.top, headRight: head.right, width: window.innerWidth }
    })
    assert.ok(menu.right <= menu.headRight + 0.5, `菜单右 ${menu.right} 超出页眉右 ${menu.headRight}`)
    assert.ok(menu.right <= menu.width, '菜单跑出了窗口右边')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.manuscript-export-menu'), undefined, {
      timeout: 5000
    })

    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.mouse.click(menu.headRight - 40, menu.top + 200)
    await page.waitForFunction(() => !document.querySelector('.manuscript-export-menu'), undefined, {
      timeout: 5000
    })
  } catch (error) {
    console.log(await app.screenshot('writing-layout-fail'))
    throw error
  }
})

test('左栏收起：展开按钮仍能按到，不被文稿页头盖住', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-rail-unfold', {
    seed: async ({ root }) => {
      await writeManuscript(root, '开题报告', manuscript('开题报告', '原来的正文'))
    }
  })
  try {
    await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '开题报告' })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await settle(page)

    // At 1280 with the right pane open the manuscript's fit already folded the
    // rail (ED-2); a wider window still has it to press.
    const foldedAlready = await page.evaluate(() =>
      document.querySelector('.shell').classList.contains('rail-folded')
    )
    if (!foldedAlready) {
      await page.locator('.rail-fold').click({ timeout: 5000 })
      await settle(page)
    }
    assert.equal(
      await page.evaluate(() => document.querySelector('.shell').classList.contains('rail-folded')),
      true
    )

    // The one way back to the rail is in the page band, on the back arrow's
    // baseline and to its left — the same row, not the toolbar underneath.
    const hit = await page.evaluate(() => {
      const unfold = document.querySelector('.rail-unfold')
      const back = document.querySelector('.manuscript-back')
      if (!unfold || !back) return null
      const u = unfold.getBoundingClientRect()
      const b = back.getBoundingClientRect()
      const top = document.elementFromPoint((u.left + u.right) / 2, (u.top + u.bottom) / 2)
      return {
        onButton: Boolean(top?.closest('.rail-unfold')),
        left: u.right <= b.left + 0.5,
        sameRow: Math.abs((u.top + u.bottom) / 2 - (b.top + b.bottom) / 2) <= 1
      }
    })
    assert.deepEqual(hit, { onButton: true, left: true, sameRow: true })

    await page.locator('.rail-unfold').click({ timeout: 5000 })
    await page.waitForFunction(
      () => !document.querySelector('.shell').classList.contains('rail-folded'),
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await app.screenshot('writing-rail-unfold-fail'))
    throw error
  }
})

test('数值缩放：两条带落到同一纸沿，笔记钮在窗格右沿', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-zoom-edges', {
    seed: async ({ root }) => {
      await writeManuscript(root, '开题报告', manuscript('开题报告', '原来的正文'))
    }
  })
  try {
    // Wide enough that a numeric zoom still leaves the paper wholly on screen:
    // the right-edge invariant is about the bands following the page, not about
    // a sheet that overflows at the 75% fit floor.
    await page.setViewportSize({ width: 1920, height: 900 })
    await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '开题报告' })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await settle(page)
    await page.keyboard.press('Meta+=')
    await settle(page)

    const edges = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null
      const pageBox = box('.page')
      const paper = box('.we-page')
      const head = box('.manuscript-head-row')
      const bar = box('.we-bar')
      const dock = box('.note-dock')
      return {
        mode: document.querySelector('.we')?.dataset.zoomMode,
        paper: { left: paper?.left, right: paper?.right },
        head: { left: head?.left, right: head?.right },
        bar: { left: bar?.left, right: bar?.right },
        pageRight: pageBox?.right,
        dockRight: dock?.right
      }
    })
    assert.equal(edges.mode, 'number', '⌘= 之后不是数值缩放')
    const near = (a, b) => Math.abs(a - b) <= 1
    assert.ok(near(edges.head.left, edges.paper.left), `页眉左 ${edges.head.left} 不在纸左`)
    assert.ok(near(edges.bar.left, edges.paper.left), `工具条左 ${edges.bar.left} 不在纸左`)
    assert.ok(near(edges.head.right, edges.paper.right), `页眉右 ${edges.head.right} 不在纸右`)
    assert.ok(near(edges.bar.right, edges.paper.right), `工具条右 ${edges.bar.right} 不在纸右`)
    assert.ok(near(edges.dockRight, edges.pageRight), `笔记钮右 ${edges.dockRight} 不在窗格右`)
  } catch (error) {
    console.log(await app.screenshot('writing-zoom-edges-fail'))
    throw error
  }
})
