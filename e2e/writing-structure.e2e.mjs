/**
 * 文稿的结构, end to end: the title line, headings that carry no number, the
 * table of contents, and what the four exports write for them.
 *
 * The assertions are on the file the app wrote (`document.json`), and on the
 * export's own bytes — a menu that offers 目录 while the document has no `toc`
 * node, or a heading that still prints "1" in the .docx after 编号 was switched
 * off, would pass every screen check and fail the reader at the deadline.
 *
 *   ASIDE_E2E_OUT=out-e2e-struct node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --test e2e/writing-structure.e2e.mjs
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

async function boot(t, label, seed) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...((await seed?.({ userData, root: project })) ?? {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** 文稿列表, then one of its rows: `goto` is the store action behind both. */
async function openList(page, rows) {
  await goto(page, 'manuscripts')
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (count) => document.querySelectorAll('.manuscript-row').length === count,
    rows,
    { timeout: 10000 }
  )
}

async function openManuscript(page, folder) {
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder })
  await page.waitForSelector('.we-prose', { timeout: 10000 })
}

/**
 * Waits until `document.json` satisfies `check`, then returns the parsed file.
 *
 * The file is the fact: a save is debounced, and the page is still while it is
 * queued. A half-written file is re-read, not treated as an answer.
 */
async function documentSays(app, folder, check, timeout = 10000) {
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
      { timeoutMs: timeout, intervalMs: 100, what: 'document.json 符合预期' }
    )
  } catch {
    throw new Error(`document.json 不符合预期：${last.slice(0, 600)}`)
  }
}

/**
 * The toolbar's fold, read once the column it measures against has held still
 * for two frames.
 *
 * `offsetParent` alone is not a state that can be waited for: it answers where
 * the button is *now*, and the bar moves after it answers. Opening a manuscript
 * from the list lets the right pane's entrance widen the middle column, and the
 * bar follows it from the A4 width down to the pane's own — 793.7px → 536px in
 * ~150ms here. Part of that travel is invisible to the bar's width, because it
 * is pinned at `min(100% - 2 * --page-pad, 21cm)` and only narrows once the
 * pane drops under 21cm: at 7ms the bar still reads 648px with the insert
 * group on the row, and that group stays on the row for the first ~60ms of the
 * slide before `fit()` folds it into 更多. A read taken in there answers `on
 * the row`; the press is then aimed at a button that is `display: none` by the
 * time it lands, and Playwright waits out its timeout retrying it — eight of
 * ten opens in the probe this was found with. The pane's width is the input
 * that moves through the whole entrance, so it is what both the wait and the
 * read use.
 */
async function settledFold(page, name) {
  return page.evaluate(async (label) => {
    const read = () => {
      const pane = document.querySelector('.page')
      return {
        // The pane is what `fit()` measures the bar against, and the only
        // width that is still changing when the bar has already hit its cap.
        pane: pane ? Math.round(pane.getBoundingClientRect().width * 10) / 10 : -1,
        folded: [...document.querySelectorAll('.we-bar-group')]
          .map((group) => (group.classList.contains('is-folded') ? '1' : '0'))
          .join(''),
        onRow: Boolean(document.querySelector(`.we-bar-button[aria-label="${label}"]`)?.offsetParent)
      }
    }
    // A pane that never holds still is a finding of its own, not something to
    // paper over with a longer timeout: say what it kept doing. `pane > 0`
    // keeps a missing column from reading as a stable one.
    const same = (a, b) => a.pane > 0 && a.pane === b.pane && a.folded === b.folded
    let state = read()
    let still = 0
    const deadline = performance.now() + 5000
    while (still < 2 && performance.now() < deadline) {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()))
      const next = read()
      still = same(next, state) ? still + 1 : 0
      state = next
    }
    if (still < 2) throw new Error(`工具条所在的栏没有稳定：${JSON.stringify(state)}`)
    return state
  }, name)
}

/** The rows the bar keeps in its 插入 menu rather than on the row. */
const INSERT_ROWS = new Set(['图片', '表格', '公式', '行内公式', '脚注', '引用文献', '交叉引用', '目录', '分页符'])

/**
 * The 目录 row, opened from the 插入 menu it lives in.
 *
 * The caller presses Escape (or picks the row) itself: this leaves the menu on
 * screen so the assertion can read the row's own state.
 */
async function tocRow(page) {
  await page.locator('.we-bar-button[aria-label="插入"]').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
  const row = page.locator('.we-menu-insert .we-menu-item', { hasText: '目录' })
  await row.waitFor({ timeout: 5000 })
  return row
}

/**
 * One toolbar action by name, along both of the reader's paths: on the row, as
 * a row of the 插入 menu, or — when the row is narrow — inside 更多.
 */
async function barAction(page, name) {
  const { onRow } = await settledFold(page, name)
  if (onRow) {
    // `act` checks the press would land before it sends it: the fold moved a
    // moment ago, and a button that is `display: none` by the time the press
    // arrives is the failure this whole wait exists for.
    await act(page, `click:toolbar control=${name}`)
    return
  }
  if (INSERT_ROWS.has(name)) {
    // 插入 is itself one of the groups that can fold; at a wide row it is there.
    if (await page.locator('.we-bar-button[aria-label="插入"]').isVisible()) {
      await act(page, 'click:toolbar control=插入')
      await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
      await page.locator('.we-menu-insert .we-menu-item', { hasText: name }).click({ timeout: 5000 })
      return
    }
  }
  await act(page, 'click:toolbar control=更多')
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  await page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
}

/** The paragraph-style menu, opened from the row. */
async function openStyleMenu(page) {
  await page.locator('.we-bar-style-button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu:not(.we-menu-more):not([hidden])', { timeout: 5000 })
  // What the menu says is read right after this: a panel still sliding into
  // place would be read at the position it is about to leave.
  await settle(page)
}

/**
 * Waits for a file an export writes and answers it: text, or bytes.
 *
 * The file is the assertion here, and it appears a whole write after the press;
 * polling the disk says what is being waited for, where a pause would only say
 * how long.
 */
async function waitForWrittenFile(path, { binary = false, timeout = 30000 } = {}) {
  return waitUntil(
    () => (binary ? readFile(path) : readFile(path, 'utf8')).catch(() => null),
    { timeoutMs: timeout, what: `写出 ${path}` }
  )
}

const styleMenu = '.we-menu:not(.we-menu-more):not(.we-menu-list)'

test('新建：空标题行带占位符，输入标题后页眉和列表都跟着变', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-new', null)
  try {
    await openList(page, 0)
    await page.locator('.library-import').click({ timeout: 10000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })

    // The caret is on the title line, which is empty and says 标题.
    await page.waitForFunction(
      () => {
        const node = window.getSelection()?.anchorNode
        const element = node?.nodeType === 1 ? node : node?.parentElement
        return Boolean(element?.closest('.manuscript-title'))
      },
      undefined,
      { timeout: 5000 }
    )
    const placeholder = await page.evaluate(() => {
      const title = document.querySelector('.manuscript-title')
      return getComputedStyle(title, '::before').content
    })
    assert.match(placeholder, /标题/, '空标题行没有占位符')
    // The head shows the folder's name until there is a title.
    assert.equal(await page.locator('.manuscript-head-title').innerText(), '未命名文稿')

    await page.keyboard.type('开题报告')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-head-title')?.textContent === '开题报告',
      undefined,
      { timeout: 5000 }
    )

    const file = await documentSays(
      app,
      '未命名文稿',
      (json) => json.doc.content[0]?.content?.[0]?.text === '开题报告'
    )
    assert.equal(file.doc.content[1].type, 'paragraph', '标题下面没有正文段落')

    // The list reads the same file: the row is the title, not the folder.
    await act(page, 'click:page-head control=文稿')
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForFunction(
      () =>
        document
          .querySelector('.manuscript-row')
          ?.textContent?.includes('开题报告'),
      undefined,
      { timeout: 10000 }
    )
  } catch (error) {
    console.log(await app.screenshot('structure-new-fail'))
    throw error
  }
})

test('标题行里回车：进第一段，不把标题拆成两个', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-enter', async ({ root }) => {
    await writeManuscript(root, '甲', manuscript('甲文稿', '甲的第一段'))
    return {}
  })
  try {
    await openList(page, 1)
    await openManuscript(page, '甲')
    await page.locator('.manuscript-title').click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('新的一段。')

    const file = await documentSays(app, '甲', (json) =>
      JSON.stringify(json).includes('新的一段')
    )
    const blocks = file.doc.content.map((node) => node.type)
    // One title, one paragraph: Enter moves into the paragraph below instead of
    // splitting the title into two.
    assert.deepEqual(blocks, ['title', 'paragraph'], `块序列是 ${blocks.join(',')}`)
    assert.equal(file.doc.content[0].content[0].text, '甲文稿', '标题被拆开了')
    assert.match(file.doc.content[1].content[0].text, /^新的一段/, '回车没有落在第一段')
  } catch (error) {
    console.log(await app.screenshot('structure-enter-fail'))
    throw error
  }
})

test('旧文稿没有标题节点：样式菜单里的「文稿标题」把它变成标题', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-title-old', async ({ root }) => {
    // A manuscript written before the title node existed: a paragraph first.
    await writeManuscript(root, '旧文稿', {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧稿的题目' }] }]
      }
    })
    return {}
  })
  try {
    await openList(page, 1)
    await openManuscript(page, '旧文稿')
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    await openStyleMenu(page)
    const titleItem = page.locator(`${styleMenu} [data-title-item]`)
    await titleItem.waitFor({ timeout: 5000 })
    assert.equal(await titleItem.isVisible(), true, '第一段上没出现「文稿标题」')
    await titleItem.click({ timeout: 5000 })

    const file = await documentSays(app, '旧文稿', (json) => json.doc.content[0]?.type === 'title')
    assert.equal(file.doc.content[0].content[0].text, '旧稿的题目')
    // The title turned the only paragraph into the title, so a body block is put
    // back under it in the same edit — a document is its title plus at least one
    // block. Nothing else appears: two blocks, the second one empty.
    assert.equal(file.doc.content.length, 2, '多出来的块：' + JSON.stringify(file.doc.content.slice(1)))
    assert.equal(file.doc.content[1].type, 'paragraph', '第二块不是正文段')
    assert.deepEqual(file.doc.content[1].content ?? [], [], '第二块不是空的')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-head-title')?.textContent === '旧稿的题目',
      undefined,
      { timeout: 5000 }
    )

    // Once it is the title, the item is gone: the document has one.
    await openStyleMenu(page)
    assert.equal(await page.locator(`${styleMenu} [data-title-item]`).isVisible(), false)
    await page.keyboard.press('Escape')
  } catch (error) {
    console.log(await app.screenshot('structure-title-old-fail'))
    throw error
  }
})

test('编号关掉：标题不带号，导出的 Markdown 与 Word 也不再带', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-numbering', async ({ root }) => {
    await writeManuscript(root, '开题报告', {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
          { type: 'heading', attrs: { level: 1, id: 'h-abstract' }, content: [{ type: 'text', text: '摘要' }] },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '摘要的一段。' }]
          },
          { type: 'heading', attrs: { level: 1, id: 'h-bg' }, content: [{ type: 'text', text: '研究背景' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '背景的一段。' }] }
        ]
      }
    })
    return {}
  })
  try {
    await openList(page, 1)
    await openManuscript(page, '开题报告')
    // The first heading prints its number; the abstract is about to lose it.
    await page.locator('.we-prose h2').first().click({ timeout: 5000 })
    await openStyleMenu(page)
    const numbering = page.locator(`${styleMenu} [data-numbering-item]`)
    await numbering.waitFor({ timeout: 5000 })
    assert.equal(await numbering.isVisible(), true, '标题上没出现「编号」')
    assert.equal(await numbering.getAttribute('aria-checked'), 'true')
    await numbering.click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.we-menu [data-numbering-item]')?.getAttribute('aria-checked') === 'false',
      undefined,
      { timeout: 5000 }
    )
    await page.keyboard.press('Escape')

    const file = await documentSays(app, '开题报告', (json) => {
      const heading = json.doc.content.find((node) => node.attrs?.id === 'h-abstract')
      return heading?.attrs?.numbered === false
    })
    assert.equal(
      file.doc.content.find((node) => node.attrs?.id === 'h-bg').attrs.numbered ?? true,
      true
    )

    // The next heading keeps counting from 1: the abstract consumed no number.
    const numbers = await page.evaluate(() =>
      [...document.querySelectorAll('.we-prose h2')].map((node) => node.dataset.number ?? '')
    )
    assert.deepEqual(numbers, ['', '1'], `屏幕上的编号是 ${numbers.join(',')}`)

    const out = join(app.userData, 'exports')
    for (const [label, name] of [
      ['Markdown', '编号.md'],
      ['Word', '编号.docx']
    ]) {
      const target = join(out, name)
      await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
      await act(page, 'click:page-head control=导出')
      await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
      await page
        .locator('.manuscript-export-menu .library-menu-row', { hasText: label })
        .click({ timeout: 5000 })
      if (label === 'Markdown') {
        const read = await waitForWrittenFile(target, { timeout: 20000 })
        assert.ok(read, `${label} 没有写出文件`)
        assert.equal(read.includes('# 1 摘要'), false, '摘要带了编号')
        assert.match(read, /# 摘要/, '摘要的标题不见了')
        assert.match(read, /# 1 研究背景/, '下一个标题没有从 1 开始')
      } else {
        const bytes = await waitForWrittenFile(target, { binary: true })
        assert.ok(bytes, `${label} 没有写出文件`)
        const xml = strFromU8(unzipSync(new Uint8Array(bytes))['word/document.xml'])
        const text = [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')
        assert.ok(text.includes('摘要'), 'docx 里没有摘要')
        assert.equal(/1\s*摘要/.test(text), false, 'docx 里的摘要带了编号')
        assert.match(text, /1\s*研究背景/, 'docx 里的下一个标题没有从 1 开始')
      }
      await page.waitForFunction(() => !document.querySelector('.notice.is-state'), undefined, {
        timeout: 8000
      })
    }
  } catch (error) {
    console.log(await app.screenshot('structure-numbering-fail'))
    throw error
  }
})

test('目录：只能有一处，插在光标所在的块后面，屏幕上跟着标题走', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-toc', async ({ root }) => {
    await writeManuscript(root, '开题报告', {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
          { type: 'heading', attrs: { level: 1, id: 'h-bg' }, content: [{ type: 'text', text: '研究背景' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '背景的一段。' }] }
        ]
      }
    })
    return {}
  })
  try {
    await openList(page, 1)
    await openManuscript(page, '开题报告')
    await page.locator('.manuscript-title').click({ timeout: 5000 })
    await barAction(page, '目录')

    const file = await documentSays(app, '开题报告', (json) =>
      json.doc.content.some((node) => node.type === 'toc')
    )
    assert.equal(file.doc.content[1].type, 'toc', '目录不在标题后面')
    assert.equal(
      file.doc.content.filter((node) => node.type === 'toc').length,
      1,
      '目录不止一处'
    )

    // On screen: the heading list, and the item that would add a second one is
    // disabled.
    await page.waitForSelector('.we-prose .toc-atom', { timeout: 5000 })
    const shown = await page.locator('.we-prose .toc-entry').allInnerTexts()
    assert.deepEqual(shown, ['1　研究背景'])

    // A heading typed below shows up in the list without touching it.
    await page.locator('.we-prose p').last().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('新的小节')
    await openStyleMenu(page)
    await page.locator(`${styleMenu} .we-menu-item[data-level="1"]`).click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.we-prose .toc-entry').length === 2,
      undefined,
      { timeout: 5000 }
    )
    assert.deepEqual(await page.locator('.we-prose .toc-entry').allInnerTexts(), [
      '1　研究背景',
      '2　新的小节'
    ])

    // A second list is not offered: the row is there, drawn unavailable.
    const toc = await tocRow(page)
    assert.equal(await toc.isDisabled(), true, '已有目录时「目录」仍可点击')
    await page.keyboard.press('Escape')

    // The 「目录」 label selects the block as a whole (entries jump to their
    // heading instead); Delete then removes it.
    await page.locator('.we-prose .toc-atom .toc-label').click({ timeout: 5000 })
    await page.keyboard.press('Delete')
    await documentSays(app, '开题报告', (json) => !json.doc.content.some((node) => node.type === 'toc'))
  } catch (error) {
    console.log(await app.screenshot('structure-toc-fail'))
    throw error
  }
})

test('导出菜单：有未处理建议时写「N 处建议」，Word 仍是修订', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-suggestions', async ({ root }) => {
    await writeManuscript(root, '开题报告', manuscript('开题报告', '原来的句子。'))
    return {}
  })
  try {
    await openList(page, 1)
    await openManuscript(page, '开题报告')

    // A suggestion to count: 建议模式, then one typed sentence.
    await barAction(page, '建议模式')
    await page.locator('.we-prose p').last().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.type('加一句。')
    await page.waitForFunction(
      () => Boolean(document.querySelector('.we-prose .suggestion-insert')),
      undefined,
      { timeout: 5000 }
    )

    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    const status = await page.locator('.manuscript-export-pending').innerText({ timeout: 5000 })
    assert.equal(status, '1 处建议')

    const target = join(app.userData, 'exports', '建议.docx')
    await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
    await page
      .locator('.manuscript-export-menu .library-menu-row', { hasText: 'Word' })
      .click({ timeout: 5000 })
    const bytes = await waitForWrittenFile(target, { binary: true })
    assert.ok(bytes, 'Word 没有写出文件')
    const xml = strFromU8(unzipSync(new Uint8Array(bytes))['word/document.xml'])
    assert.match(xml, /<w:ins [^>]*w:author="/, 'Word 里没有修订插入')
    assert.match(xml, /加一句/)
  } catch (error) {
    console.log(await app.screenshot('structure-suggestions-fail'))
    throw error
  }
})

test('空标题导出：文件按文件夹名，正文照常；清空标题后页眉回到文件夹名', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-empty-title', null)
  try {
    await openList(page, 0)
    await page.locator('.library-import').click({ timeout: 10000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })

    // A body without a title: the line stays empty and the folder's name is the
    // file's, exactly as the header says.
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    await page.keyboard.type('没有题目的正文。')
    const target = join(app.userData, 'exports', '未命名文稿.md')
    await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.locator('.manuscript-export-menu .library-menu-row', { hasText: 'Markdown' }).click({
      timeout: 5000
    })
    const written = await waitForWrittenFile(target)
    assert.ok(written, '空标题的导出没有写出文件')
    assert.match(written, /没有题目的正文/)
    // No empty heading at the top: the placeholder is a screen-only affordance.
    assert.equal(/^#\s*$/m.test(written), false, '空标题被导出成一个空标题行')

    // A title typed and then cleared is the same state from the other side: the
    // header falls back to the folder's name and the file keeps its body.
    await page.locator('.manuscript-title').click({ timeout: 5000 })
    await page.keyboard.type('临时的题目')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-head-title')?.textContent === '临时的题目',
      undefined,
      { timeout: 5000 }
    )
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('Backspace')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-head-title')?.textContent === '未命名文稿',
      undefined,
      { timeout: 5000 }
    )
    // The title block stays (an empty line at the top), so typing a title again
    // is one click away instead of a menu.
    const file = await documentSays(app, '未命名文稿', (json) => json.doc.content[0]?.type === 'title')
    assert.equal(file.doc.content[0].content, undefined, '标题没有清空')
    assert.equal(file.doc.content[1].type, 'paragraph', '正文那一段不见了')
  } catch (error) {
    console.log(await app.screenshot('structure-empty-title-fail'))
    throw error
  }
})

test('窄窗口：目录在「插入」菜单里，样式菜单里也有编号', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'structure-narrow', async ({ root }) => {
    await writeManuscript(root, '开题报告', {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
          { type: 'heading', attrs: { level: 1, id: 'h-bg' }, content: [{ type: 'text', text: '研究背景' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '背景的一段。' }] }
        ]
      }
    })
    return {}
  })
  try {
    // The window the app opens at, with the right pane open, leaves the bar
    // 500px: the insertions are one button there, and the menu holds 目录.
    await openList(page, 1)
    await openManuscript(page, '开题报告')
    await barAction(page, '目录')
    await page.waitForSelector('.we-prose .toc-atom', { timeout: 5000 })

    // A second 目录 is not offered, and the row stays reachable at the narrowest
    // window the app allows: 900 folds the left column and leaves the row 500.
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await settle(page)
    assert.equal(
      await page.locator('.we-bar-button[aria-label="插入"]').isVisible(),
      true,
      '900 宽时「插入」被折进「更多」了'
    )
    const secondToc = await tocRow(page)
    assert.equal(await secondToc.isDisabled(), true, '已有目录时「插入」里的「目录」还能点')
    await page.keyboard.press('Escape')

    // The heading's 编号 is in the style menu, folded or not.
    await page.locator('.we-prose h2').first().click({ timeout: 5000 })
    await openStyleMenu(page)
    assert.equal(await page.locator(`${styleMenu} [data-numbering-item]`).isVisible(), true)
    await page.keyboard.press('Escape')
  } catch (error) {
    console.log(await app.screenshot('structure-narrow-fail'))
    throw error
  }
})
