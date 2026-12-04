/**
 * 写作区, end to end: the second reader walkthrough's fixes, driven with real keys
 * and real clicks in the real app.
 *
 * Each case here is a place the walk found the page doing something the reader
 * could not undo with their hands: Enter after a heading becoming a second
 * manuscript title, Enter in a table caption putting the new line inside the
 * table, a citation landing at the paragraph's end instead of the caret, a
 * rewrite that doubled its sentence on 全部接受, and the paper squeezed to a
 * clipped column at 900 with the right column open. The unit tests pin the same
 * arithmetic without a browser (`tests/writing/editorEdges.test.mjs`,
 * `rewriteLanding.test.mjs`, `importCaption.test.mjs`); this file pins the part
 * that only exists once a key is pressed.
 *
 *   ASIDE_E2E_OUT=out-e2e-perf node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --test e2e/perf/writing-fixes.e2e.mjs
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from '../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../scripts/e2eWriting.mjs'
import { launchApp, settle, waitUntil } from '../harness.mjs'

const TITLE = { type: 'title', content: [{ type: 'text', text: '开题报告' }] }
const heading = (text, level = 1, attrs = {}) => ({
  type: 'heading',
  attrs: { level, id: `h${level}-${text}`, numbered: true, ...attrs },
  content: [{ type: 'text', text }]
})
const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

function docOf(...content) {
  return {
    schemaVersion: 1,
    doc: { type: 'doc', attrs: { lang: 'zh', headingNumbering: true }, content }
  }
}

function tableBlock(caption, cells) {
  const row = (values) => ({
    type: 'table_row',
    content: values.map((value) => ({
      type: 'table_header',
      attrs: { colspan: 1, rowspan: 1, colwidth: null },
      content: [para(value)]
    }))
  })
  return {
    type: 'table_block',
    attrs: { id: 'tbl-1' },
    content: [
      { type: 'table_caption', content: caption ? [{ type: 'text', text: caption }] : [] },
      {
        type: 'table',
        attrs: { grid: cells[0].map(() => 1) },
        content: cells.map(row)
      }
    ]
  }
}

async function boot(t, label, seed) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      return { project, ...((await seed?.({ userData, root: project, fake })) ?? {}) }
    }
  })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page: app.page }
}

async function openManuscript(page, folder) {
  await page.locator('.rail-entry[aria-label="文稿"]').click()
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  await page.locator(`.manuscript-row[data-manuscript-folder="${folder}"] .library-main`).click()
  await page.waitForSelector('.we-prose', { timeout: 10000 })
  // The sheet is drawn before the document inside it is read: the page's own
  // quiet is that read landing, not a guess at how long it takes.
  await settle(page)
}

/** The blocks on the page, as the reader sees them. */
function blocks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.we-prose > *')].map((node) => {
      const title = node.classList.contains('manuscript-title')
      // A table is drawn as a figure holding its caption and grid; the reader
      // sees one block, so the shape reports one.
      const tag = node.hasAttribute('data-table-block') ? 'table' : node.tagName.toLowerCase()
      return {
        tag,
        title,
        text: node.textContent?.replace(/\s+/g, ' ').slice(0, 60)
      }
    })
  )
}

/**
 * Puts the caret `offset` characters into the first paragraph, as a click at
 * that character's left edge does, then makes sure it landed there: a click is
 * rounded to the nearest character, a caret in the wrong place would prove
 * nothing about where the citation went.
 */
async function caretIn(page, selector, offset) {
  const point = await page.evaluate(({ selector, at }) => {
    const paragraph = document.querySelector(selector)
    const text = paragraph?.firstChild
    if (!text || text.nodeType !== 3) return null
    const range = document.createRange()
    range.setStart(text, at)
    range.setEnd(text, Math.min(at + 1, text.length))
    const rect = range.getBoundingClientRect()
    return { x: rect.left, y: rect.top + rect.height / 2 }
  }, { selector, at: offset })
  assert.ok(point, '这一段里没有文字节点')
  await page.mouse.click(point.x, point.y)
  // The press sets the caret; the offset below is only worth correcting once
  // the page has stopped, which is what the click's own update settles into.
  await settle(page)
  const actual = await page.evaluate(() => window.getSelection()?.anchorOffset ?? -1)
  const gap = offset - actual
  for (let step = 0; step < Math.abs(gap); step += 1) {
    await page.keyboard.press(gap > 0 ? 'ArrowRight' : 'ArrowLeft')
  }
  await page.waitForFunction((wanted) => window.getSelection()?.anchorOffset === wanted, offset, {
    timeout: 5000
  })
}

/**
 * Waits for a save that carries `check`, then returns the parsed file.
 *
 * The file is the fact, so the wait is a poll of the file rather than a sleep
 * followed by the assumption that the debounce is over. `last` is kept for the
 * failure message: what the disk said the last time it could be parsed.
 */
/**
 * 引用文献: one row of the toolbar's 插入 menu.
 *
 * The bar keeps every insertion in that menu (`[data-insert="cite"]`, the
 * stable handle `writing/editor/formatBar.ts` puts on each row); a bar narrow
 * enough to fold 插入 keeps the same rows in 更多, flattened.
 */
async function citeRow(page) {
  const insertButton = '.we-bar-button[aria-label="插入"]'
  const onRow = await page.evaluate(
    (selector) => Boolean(document.querySelector(selector)?.offsetParent),
    insertButton
  )
  if (onRow) {
    await page.locator(insertButton).click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator('[data-insert="cite"]').click({ timeout: 5000 })
    return
  }
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  await page.locator('.we-menu-more .we-menu-item', { hasText: '引用文献' }).click({ timeout: 5000 })
}

async function savedDocument(app, folder, check, timeout = 10000) {
  const path = join(app.seed.project, '文稿', folder, 'document.json')
  let last = ''
  try {
    return await waitUntil(
      async () => {
        try {
          last = await readFile(path, 'utf8')
          const file = JSON.parse(last)
          return check(file) ? file : null
        } catch {
          // A save in flight can leave the file unreadable for a moment.
          return null
        }
      },
      { timeoutMs: timeout, intervalMs: 120, what: `文稿 ${folder} 落盘` }
    )
  } catch {
    throw new Error(`document.json 不符合预期：${last.slice(0, 700)}`)
  }
}

async function ready(page) {
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 10000 }
  )
}

// ---------------------------------------------------------------------------
// 1. Enter after a heading
// ---------------------------------------------------------------------------

test('标题后的回车得到正文段落，不是第二个稿件标题', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-enter', async ({ root }) => {
    await writeManuscript(
      root,
      '回车',
      docOf(TITLE, heading('研究内容'), para('本文提出了一种新的方法用于目标检测。'))
    )
    return {}
  })
  try {
    await openManuscript(page, '回车')
    assert.equal(await page.locator('.manuscript-title').count(), 1, '稿件标题只有一个')

    const headingNode = page.locator('.we-prose h2').first()
    await headingNode.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('新的正文')

    const shown = await blocks(page)
    assert.deepEqual(
      shown.map((block) => [block.tag, block.title]),
      [
        ['h1', true],
        ['h2', false],
        ['p', false],
        ['p', false]
      ],
      `回车后的块序不对：${JSON.stringify(shown)}`
    )
    assert.equal(await page.locator('.manuscript-title').count(), 1, '回车不能多出稿件标题')
    assert.equal(shown[2].text, '新的正文')

    await ready(page)
    const file = await savedDocument(app, '回车', (parsed) => parsed.doc.content.length === 4)
    assert.equal(file.doc.content[2].type, 'paragraph', '保存后的第三个块是段落')
    assert.match(file.doc.content[2].content[0].text, /新的正文/)
  } catch (error) {
    console.log(await app.screenshot('fix-enter-fail'))
    throw error
  }
})

// ---------------------------------------------------------------------------
// 2. Table captions and what comes after a table
// ---------------------------------------------------------------------------

test('表题里回车把新段落放到表后，表格在末尾也留得下落笔处', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-caption', async ({ root }) => {
    // The table is the last block, as it is after deleting what followed it.
    await writeManuscript(
      root,
      '表格',
      docOf(TITLE, heading('研究方法'), tableBlock('表的题注', [['方法', '耗时'], ['整篇重排', '820 ms']]))
    )
    return {}
  })
  try {
    await openManuscript(page, '表格')

    // A table with no text after it gets a paragraph for the caret, on open.
    const start = await blocks(page)
    assert.equal(start.at(-1).tag, 'p', `表格后没有落笔处：${JSON.stringify(start)}`)

    // Enter in the caption: the paragraph belongs after the whole table.
    await page.locator('figcaption[data-table-caption]').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('表后正文')

    const shown = await blocks(page)
    assert.deepEqual(
      shown.map((block) => block.tag),
      ['h1', 'h2', 'table', 'p'],
      `表题回车后的块序不对：${JSON.stringify(shown)}`
    )
    assert.equal(shown[3].text, '表后正文', '新段落应在表后')
    // Nothing landed inside the table.
    const cells = await page.evaluate(() =>
      [...document.querySelectorAll('.we-prose table td, .we-prose table th')].map((cell) =>
        cell.textContent?.trim()
      )
    )
    assert.deepEqual(cells, ['方法', '耗时', '整篇重排', '820 ms'], `表格里多出了文字：${cells}`)

    await ready(page)
    const file = await savedDocument(
      app,
      '表格',
      (parsed) => parsed.doc.content.some((node) => node.type === 'paragraph' && node.content?.[0]?.text === '表后正文')
    )
    const order = file.doc.content.map((node) => node.type)
    // One paragraph after the table: the trailing one the page keeps for the
    // caret, now holding what was typed.
    assert.deepEqual(order, ['title', 'heading', 'table_block', 'paragraph'])
  } catch (error) {
    console.log(await app.screenshot('fix-caption-fail'))
    throw error
  }
})

// ---------------------------------------------------------------------------
// 3. Where a citation lands
// ---------------------------------------------------------------------------

const REFERENCE = {
  id: 'li2020',
  type: 'article-journal',
  title: '面向长文档的增量排版方法',
  author: [{ family: '李', given: '明' }],
  'container-title': '计算机学报',
  issued: { 'date-parts': [[2020]] }
}

test('引用标插在光标处，不是段落末尾', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-citation', async ({ userData, root }) => {
    await writeManuscript(
      root,
      '引用',
      docOf(TITLE, para('第一段，这里有一个光标。第二句保持不动。')),
      [REFERENCE]
    )
    // The picker lists the paper library, so the row to click is a paper.
    await writePaper(
      userData,
      { id: 'aaaaaaaaaaaaaaaa', title: 'A Small Fixture Paper', authors: ['Ada Lovelace'], year: 1998 },
      tinyPdf('A fixture sentence.')
    )
    await writePaperIndex(userData, [
      {
        id: 'aaaaaaaaaaaaaaaa',
        title: 'A Small Fixture Paper',
        authors: ['Ada Lovelace'],
        year: 1998,
        status: 'ready',
        projectIds: [],
        addedAt: 1
      }
    ])
    return {}
  })
  try {
    await openManuscript(page, '引用')
    // The caret goes four characters in: after 「第一段，」.
    await caretIn(page, '.we-prose p', 4)

    await citeRow(page)
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await page.locator('.reference-row').first().click({ timeout: 8000 })
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
      timeout: 5000
    })

    await ready(page)
    const file = await savedDocument(
      app,
      '引用',
      (parsed) => parsed.doc.content.some((node) =>
        (node.content ?? []).some((child) => child.type === 'citation')
      )
    )
    const body = file.doc.content.find((node) => node.type === 'paragraph')
    const shape = body.content.map((child) => (child.type === 'text' ? child.text : `[${child.type}]`))
    // The caret sat after "第一段，" — four characters in.
    assert.equal(shape[0], '第一段，', `引用标没有落在光标处：${JSON.stringify(shape)}`)
    assert.equal(shape[1], '[citation]')
    assert.match(shape[2], /^这里有一个光标/, '光标后的文字应原样留在引用标后面')
  } catch (error) {
    console.log(await app.screenshot('fix-citation-fail'))
    throw error
  }
})

// ---------------------------------------------------------------------------
// 4. 全部接受 and one ⌘Z
// ---------------------------------------------------------------------------

const REWRITE = '本文提出了一种新的方法用于目标检测，实验在三个数据集上进行，结果优于现有方法。'
const REWRITTEN = '本文提出了一种改进的方法用于目标检测，实验在四个数据集上完成，结果优于现有方法。'

test('全部接受与逐条接受结果相同，一次撤销回到整条建议', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-rewrite', async ({ root, fake }) => {
    await writeManuscript(root, '改写', docOf(TITLE, heading('研究内容'), para(REWRITE), para('第二段。')))
    fake.plan({ text: REWRITTEN, chunks: 4 })
    fake.default({ text: '这一段可以更具体。', chunks: 3 })
    return {}
  })
  try {
    await openManuscript(page, '改写')

    // Select the paragraph, as the reader does. A triple click is that gesture and
    // the whole block is its unit: a drag at the paragraph's mid height stops at
    // the line it starts on, so at this measure a two-line paragraph would be
    // half selected — and the rewrite would then replace half of it correctly.
    const paragraph = page.locator('.we-prose p').first()
    await paragraph.click({ clickCount: 3, timeout: 5000 })
    await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
    // The selection the rewrite is asked for is the whole paragraph: what the
    // last assertions compare against depends on it.
    assert.equal(
      (await page.evaluate(() => window.getSelection()?.toString() ?? '')).replace(/\s+/g, ''),
      (await paragraph.innerText()).replace(/\s+/g, ''),
      '选中的不是整段，改写只会换掉选中的部分'
    )
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await page.locator('.rewrite-preset', { hasText: '润色' }).click()

    await page.locator('.chip-anchor', { hasText: '处建议' }).waitFor({ timeout: 20000 })
    const chip = await page.locator('.chip-anchor', { hasText: '处建议' }).first().innerText()
    const marks = await page.evaluate(() => ({
      insert: document.querySelectorAll('.we-prose .suggestion-insert').length,
      delete: document.querySelectorAll('.we-prose .suggestion-delete').length,
      badge: document.querySelector('.we-bar-button[aria-label="审阅"] .we-bar-badge')?.textContent?.replace(/\s+/g, '')
    }))
    // One number on screen: the chip and the 审阅 badge count the same marks.
    const claimed = Number(/(\d+)\s*处建议/.exec(chip)?.[1] ?? NaN)
    assert.ok(Number.isFinite(claimed), `chip 没有数：${chip}`)
    assert.equal(claimed, marks.insert, `chip 说 ${claimed} 处，纸上画了 ${marks.insert} 处`)
    assert.ok(marks.insert >= 1 && marks.delete >= 1, `建议没有画在纸上：${JSON.stringify(marks)}`)
    // 审阅徽标 and chip both read `pendingSuggestionCount()`, and the chip is
    // written right after `land()` returns: equal numbers mean the handle's
    // count was already the document's count at that moment.
    assert.equal(marks.badge, String(claimed), `审阅徽标说 ${marks.badge} 处，chip 说 ${claimed} 处`)

    // 全部接受.
    const review = page.locator('.we-bar-button[aria-label="审阅"]')
    if (await review.isVisible()) await review.click({ timeout: 5000 })
    else {
      await page.locator('.we-bar-more button').click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
      await page.locator('.we-menu-more .we-menu-item', { hasText: '审阅' }).click({ timeout: 5000 })
    }
    await page.waitForSelector('.we-menu-review:not([hidden])', { timeout: 5000 })
    await page.locator('.we-menu-review .we-review-head .we-review-action.is-accept').click()
    // 全部接受 is one transaction and the save it schedules; both are in flight
    // until the page is quiet, so that is what the marks are read after.
    await settle(page)

    assert.equal(
      await page.locator('.we-prose .suggestion-insert, .we-prose .suggestion-delete').count(),
      0,
      '全部接受后纸上还留着建议'
    )
    // The same number, from the same method, after the last decision.
    assert.equal(
      await page.locator('.we-bar-button[aria-label="审阅"] .we-bar-badge').innerText(),
      '',
      '决定完最后一条后审阅徽标还在报数'
    )
    const accepted = await page.locator('.we-prose p').first().innerText()
    assert.equal(accepted.replace(/\s+/g, ''), REWRITTEN, `全部接受的文字不对：${accepted}`)

    await ready(page)
    const file = await savedDocument(
      app,
      '改写',
      (parsed) => !JSON.stringify(parsed.doc).includes('suggestion')
    )
    assert.equal(file.doc.content[2].content[0].text, REWRITTEN, '保存的文字与界面一致')

    // One ⌘Z takes the whole decision back, and the proposal is still there.
    await page.locator('.we-prose p').first().click()
    await page.keyboard.press('Meta+z')
    // The undo is a transaction of its own, and the save it schedules is in
    // flight: settle waits for the document and the header alike.
    await settle(page)
    const back = await page.evaluate(() => ({
      insert: document.querySelectorAll('.we-prose .suggestion-insert').length,
      delete: document.querySelectorAll('.we-prose .suggestion-delete').length
    }))
    assert.equal(back.insert, marks.insert, `一次撤销没有回到整条建议：${JSON.stringify(back)}`)
    assert.equal(back.delete, marks.delete, `一次撤销没有回到整条建议：${JSON.stringify(back)}`)
  } catch (error) {
    console.log(await app.screenshot('fix-rewrite-fail'))
    throw error
  }
})

// ---------------------------------------------------------------------------
// 4b. A heading the author numbered by hand
// ---------------------------------------------------------------------------

test('标题里手写的「第一章」不会被再编一次号', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-numbering', async ({ root }) => {
    await writeManuscript(root, '编号', docOf(TITLE, heading('研究内容'), para('正文。')))
    return {}
  })
  try {
    await openManuscript(page, '编号')
    // The document numbers this heading: "1　研究内容" on the page.
    await page.waitForSelector('.we-prose h2[data-number]', { timeout: 5000 })

    await caretIn(page, '.we-prose h2', 0)
    await page.keyboard.type('第一章 ')
    // Un-numbering the heading is an appended transaction of the same keystroke.
    await settle(page)

    assert.equal(await page.locator('.we-prose h2').first().innerText(), '第一章 研究内容')
    assert.equal(
      await page.locator('.we-prose h2[data-number]').count(),
      0,
      '手写编号的标题还带着自动编号'
    )

    await ready(page)
    const file = await savedDocument(app, '编号', (parsed) => parsed.doc.content[1].attrs.numbered === false)
    assert.equal(file.doc.content[1].attrs.numbered, false, '保存的 numbered 不是 false')
    assert.equal(file.doc.content[1].content[0].text, '第一章 研究内容')
  } catch (error) {
    console.log(await app.screenshot('fix-numbering-fail'))
    throw error
  }
})

// ---------------------------------------------------------------------------
// 5. The paper at 900 with the right column open
// ---------------------------------------------------------------------------

test('900 宽右栏开着时，纸面保住最小宽度、不被裁', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'fix-narrow-page', async ({ root, fake }) => {
    await writeManuscript(root, '窄页', docOf(TITLE, heading('研究内容'), para('正文一段，用来撑开纸面。')))
    fake.default({ text: '收到。', chunks: 2 })
    return {}
  })
  try {
    await openManuscript(page, '窄页')
    // The right column is the conversation beside the manuscript.
    const convo = page.locator('.file-act', { hasText: '对话' })
    if (await convo.isVisible().catch(() => false)) await convo.click({ timeout: 5000 })
    await page.waitForSelector('.margin', { timeout: 5000 })

    await app.app.evaluate(({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(size.width, size.height)
    }, { width: 900, height: 700 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    // The columns re-clamp over a transition; settle waits for the boxes to stop
    // moving, so the widths below are the ones the reader ends up with.
    await settle(page)

    const widths = await page.evaluate(() => {
      // How much of a column the window actually shows: the rail folds by
      // sliding out of the row, so its own box can still be 220px wide while
      // it is off screen — a width read straight off that box is not what the
      // reader sees. Every column is measured the same way, against the window.
      const visible = (selector) => {
        const node = document.querySelector(selector)
        if (!node) return -1
        const rect = node.getBoundingClientRect()
        const shown = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0))
        return Math.round(shown)
      }
      const scroller = document.querySelector('.we-scroll')
      return {
        window: window.innerWidth,
        rail: visible('.rail'),
        page: visible('.page'),
        margin: visible('.margin'),
        paper: visible('.we-page'),
        scroll: scroller ? { width: scroller.clientWidth, content: scroller.scrollWidth } : null,
        shell: visible('.shell')
      }
    })
    assert.equal(widths.window, 900)
    // The rail is the first thing the page gives up (U23): 900px cannot hold
    // 220 + 200 + 2×82 + 400, so a manuscript here shows no rail at all, and
    // the room it leaves is what keeps the paper at its floor.
    assert.equal(widths.rail, 0, `900 宽文稿页左栏还看得见 ${widths.rail}px`)
    // The page's own floor is 400px (`MIN_SHEET_PX`); the column beside it keeps
    // the sheet plus the room the pane keeps on each side (`PAGE_RESERVE`).
    assert.ok(widths.page >= 450, `中栏只剩 ${widths.page}px，纸面放不下`)
    assert.ok(widths.paper >= 396, `纸面只有 ${widths.paper}px`)
    assert.ok(
      widths.scroll && widths.scroll.content <= widths.scroll.width + 1,
      `纸面被裁：${JSON.stringify(widths.scroll)}`
    )
    assert.ok(widths.rail + widths.page + widths.margin <= widths.window + 1, `三栏溢出窗口：${JSON.stringify(widths)}`)
  } catch (error) {
    console.log(await app.screenshot('fix-narrow-page-fail'))
    throw error
  }
})
