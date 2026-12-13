import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings,
  writePdf
} from './fixtures.mjs'
import { copyWith, launchApp, waitForIdle } from './harness.mjs'

/**
 * The reading region: finding inside the open document, a PDF's text layer and
 * quote, the head's 目录, and the reading column's width.
 *
 * Every claim is measured from the real window: counts from the find bar,
 * selection text from the DOM, page numbers from the head, and widths from
 * getBoundingClientRect. The screenshots the FIX brief asks for are written to
 * /tmp/aside-e2e/shots/fix-read.
 */

const SHOTS = '/tmp/aside-e2e/shots/fix-read'
const COMPOSER = '.composer-page textarea.composer-input'

const node = (id, role, content, createdAt) => ({ id, role, content, createdAt })

const HEADINGS = ['1 引言', '2 方法', '3 实验', '4 结论']
const LONG = Array.from(
  { length: 36 },
  (_, index) =>
    `第 ${index + 1} 段：这是一段用来把文档撑到需要滚动、并检验查找与目录定位的正文。` +
    (index === 22
      ? ' 这一段里有 needleword 这个词，后面还会再出现一次。'
      : index === 23
        ? ' 下一段也有 needleword，用来量普通命中与当前命中。'
        : '')
).flatMap((line) => [line, ''])

const NOTES = [
  '# 长上下文检索的评测方法论',
  '',
  'Zhang Wei, 李雷, 韩梅梅',
  '',
  '## 1 引言',
  '',
  '这一段是引言，用来把第一个标题放在文档开头。',
  '',
  '## 2 方法',
  '',
  '这一段是方法，短到不足以单独滚一屏。',
  '',
  '## 3 实验',
  '',
  ...LONG,
  '## 4 结论',
  '',
  '最后一段是结论。'
].join('\n')

const PAPER_PAGES = [
  'First page. The introduction begins here.',
  'Second page. The needleword appears on this page for the quota.',
  'Third page. References start here.'
]
const OUTLINE = [
  { title: 'Introduction', page: 1 },
  { title: 'Method and Recall', page: 2 },
  { title: 'References', page: 3 }
]

/** 30 pages, with the word twice: page 1 and page 28. */
const LONG_PDF_PAGES = Array.from({ length: 30 }, (_, index) => {
  const page = index + 1
  if (page === 1) return 'Page 1. The needleword appears on the first page.'
  if (page === 28) return 'Page 28. The needleword appears again near the end.'
  return `Page ${page}. No keyword on this page.`
})

/** Send from the margin's composer: with a file open, the conversation is there. */
async function send(page, text) {
  const area = page.locator('textarea.composer-input').last()
  await area.waitFor({ timeout: 8000 })
  await area.fill(text)
  await area.press('Enter')
  await page.waitForTimeout(350)
  await waitForIdle(page)
  await page.waitForTimeout(500)
}

const CONVERSATION = makeSession({
  id: 'proj-1',
  title: '读论文',
  projectId: 'p1',
  nodes: {
    u1: node('u1', 'user', '右栏也写一个 needleword，不该被文件查找数到。', 1),
    a1: node('a1', 'assistant', '这是右栏的回答。', 2)
  },
  nodeIds: ['u1', 'a1']
})

async function seed({ userData, fake }) {
  const folder = await makeProjectFolder('read-fix')
  await writeFile(join(folder, 'notes.md'), NOTES)
  await writePdf(folder, 'paper.pdf', '', { pages: PAPER_PAGES, outline: OUTLINE })
  await writePdf(folder, 'long.pdf', '', { pages: LONG_PDF_PAGES })
  await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
  await writeProject(userData, projectRow({ id: 'p1', name: '开题报告', root: folder }))
  await writeSession(userData, CONVERSATION)
  return { folder }
}

async function boot(t, label = 'read-fix') {
  const app = await launchApp({ label, seed })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  page.setDefaultTimeout(12000)
  await page.locator('[data-session-id="proj-1"] .rail-open').click()
  await page.waitForTimeout(600)
  return { app, page }
}

async function openFile(page, name) {
  if (!(await page.locator('[data-browser-anchor="p1"]').count())) {
    await page.locator('.rail-unfold').click()
    await page.waitForTimeout(400)
  }
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: name }).first().click()
  await page.waitForSelector(`.file-head .file-name:text-is("${name}")`, { timeout: 8000 })
  await page.waitForTimeout(500)
}

/** Wait until a page's canvas has some ink in the line where its sentence sits. */
const waitForInk = (page, pageNumber) =>
  page.waitForFunction(
    (number) => {
      const canvas = document.querySelector(`.pdf-page[data-page="${number}"] canvas`)
      if (!(canvas instanceof HTMLCanvasElement) || canvas.width < 2) return false
      const context = canvas.getContext('2d')
      if (!context) return false
      const from = Math.floor(canvas.height * 0.06)
      const height = Math.max(2, Math.floor(canvas.height * 0.16))
      const data = context.getImageData(0, from, canvas.width, height).data
      for (let index = 0; index < data.length; index += 4) if (data[index] < 120) return true
      return false
    },
    pageNumber,
    { timeout: 10000 }
  )

async function shot(page, name) {
  await mkdir(SHOTS, { recursive: true })
  const path = join(SHOTS, `${name}.png`)
  await page.screenshot({ path })
  console.log('SHOT', path)
}

/** A press on the middle column's close control, with whatever floats over it. */
const closeButtonHit = (page) =>
  page.evaluate(() => {
    const close = document.querySelector('.file-head .close')
    if (!close) return null
    const box = close.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return Boolean(hit?.closest('.close'))
  })

test('查找只数中栏：文件里的命中不含右栏，命中着色，查找条不盖页头按钮', async (t) => {
  const { page } = await boot(t, 'read-find')
  try {
    await openFile(page, 'notes.md')
    await page.keyboard.press('Meta+f')
    await page.waitForSelector('.find-bar', { timeout: 5000 })
    await page.locator('.find-bar input').fill('needleword')
    await page.waitForFunction(
      () => document.querySelector('.find-count')?.textContent === '1/2',
      undefined,
      { timeout: 10000 }
    )
    // The conversation in the right column has the same word; a find scoped to
    // the middle document must not see it, or the count would be 1/3.
    assert.ok(
      (await page.locator('.margin .msg', { hasText: 'needleword' }).count()) >= 1,
      '右栏有同名词的种子对话'
    )
    const highlights = await page.evaluate(() => ({
      all: CSS.highlights.get('find')?.size ?? 0,
      current: CSS.highlights.get('find-current')?.size ?? 0
    }))
    assert.deepEqual(highlights, { all: 2, current: 1 })

    // The word is deep in the document: the first hit scrolls to it.
    await page.waitForFunction(
      () => (document.querySelector('.file-scroll')?.scrollTop ?? 0) > 100,
      undefined,
      { timeout: 5000 }
    )
    await page.keyboard.press('Meta+g')
    await page.waitForFunction(
      () => document.querySelector('.find-count')?.textContent === '2/2',
      undefined,
      { timeout: 5000 }
    )

    // The bar is below the head band, and the file's close control is still the
    // thing under the pointer.
    const placed = await page.evaluate(() => {
      const bar = document.querySelector('.find-bar')?.getBoundingClientRect()
      const head = document.querySelector('.file-head')?.getBoundingClientRect()
      return bar && head ? { barTop: bar.top, headBottom: head.bottom } : null
    })
    assert.ok(placed && placed.barTop >= placed.headBottom - 1, '查找条在页头之下')
    assert.equal(await closeButtonHit(page), true, '关闭按钮仍可点')

    await shot(page, 'find-light')

    // The same find in the dark theme, so the two highlight colours are seen on
    // both papers.
    await page.keyboard.press('Meta+,')
    await page.waitForSelector('.sheet-nav', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '阅读' }).click()
    await page.waitForTimeout(300)
    await page.locator('.set-row', { hasText: '外观' }).locator('button', { hasText: '深色' }).click()
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
    await shot(page, 'find-dark')

    // With no file open the middle column is the conversation. The same
    // sentence is also drawn in the right column's branch panel; a find scoped
    // to the middle must count it once, not twice.
    await page.locator('.file-head .close').click()
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 5000 })
    await page.locator('.find-bar input').fill('不该被')
    await page.waitForFunction(
      () => document.querySelector('.find-count')?.textContent === '1/1',
      undefined,
      { timeout: 10000 }
    )
    assert.ok(
      (await page.locator('.margin .msg', { hasText: '不该被' }).count()) >= 1,
      '右栏重复了这句话'
    )
  } catch (error) {
    await shot(page, 'find-fail')
    throw error
  }
})

test('PDF 的文字层可选、可引用，引文能跳回那一页', async (t) => {
  const { app, page } = await boot(t, 'read-pdf')
  try {
    app.fake.default({ text: '这一页讲的是召回率的定义。', chunks: 2, delay: 0 })
    await openFile(page, 'paper.pdf')
    await page.waitForSelector('.pdf-text-layer span', { timeout: 15000 })
    await page.waitForTimeout(900)

    const geometry = await page.evaluate(() => {
      const layer = document.querySelector('.pdf-page[data-page="1"] .pdf-text-layer')
      const canvas = document.querySelector('.pdf-page[data-page="1"] canvas')
      if (!layer || !canvas) return null
      const a = layer.getBoundingClientRect()
      const b = canvas.getBoundingClientRect()
      return {
        dx: Math.abs(a.left - b.left),
        dy: Math.abs(a.top - b.top),
        dw: Math.abs(a.width - b.width),
        dh: Math.abs(a.height - b.height),
        span: getComputedStyle(layer.querySelector('span')).color
      }
    })
    assert.ok(geometry, '第一页有文字层和画布')
    for (const value of [geometry.dx, geometry.dy, geometry.dw, geometry.dh])
      assert.ok(value < 1.5, `文字层与画布重合（${value}）`)
    assert.match(geometry.span, /rgba?\(0, 0, 0, 0\)/)

    // The page counter reaches page 2, where the sentence to quote lives.
    await page.locator('.file-pages-now').click()
    await page.locator('.file-page-input').fill('2')
    await page.locator('.file-page-input').press('Enter')
    await page.waitForSelector('.pdf-page[data-page="2"] .pdf-text-layer span', { timeout: 8000 })
    // The text layer can mount before the canvas has drawn; select the visible
    // sentence only after the paper has ink, the way a reader would.
    await waitForInk(page, 2)

    const span = page.locator('.pdf-page[data-page="2"] .pdf-text-layer span', {
      hasText: 'needleword'
    })
    const box = await span.first().boundingBox()
    assert.ok(box, '第二页有目标句子的 span')
    await page.mouse.move(box.x + 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 })
    await page.waitForTimeout(150)
    await page.mouse.up()
    await page.waitForSelector('.fork-pick', { timeout: 5000 })
    await page.waitForTimeout(250)
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    assert.match(selected, /needleword/)
    const copied = await copyWith(app, page, () => page.keyboard.press('Meta+c'))
    assert.match(copied, /needleword/, `⌘C 复制到的是选区文字：${JSON.stringify(copied)}`)
    await shot(page, 'pdf-selection')

    await page.locator('.fork-pick').click()
    await page.waitForTimeout(400)
    const tray = await page.locator('.quote-tray').innerText()
    assert.match(tray, /paper\.pdf/)
    assert.match(tray, /第 2 页/)
    // 行按托盘的宽度截短（InlineText），悬停的 title 才是完整原文。
    const full = await page
      .locator('.quote-tray .quote-chip .quote-summary')
      .first()
      .getAttribute('title')
    assert.ok(full?.includes(selected.trim()), `托盘条目的完整原文与选中一致：${JSON.stringify(full)}`)
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '', '引用后选区收起')

    // Send the quote into the main conversation, then use the quote card in the
    // message to come back: the document is at page 3 before the jump.
    await send(page, '这句怎么理解？')
    const target = page.locator('.pdf-page[data-page="2"] .pdf-text-layer span', {
      hasText: 'needleword'
    })
    await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
    await page.waitForTimeout(800)
    const before = await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')?.getBoundingClientRect()
      const span = [...document.querySelectorAll('.pdf-page[data-page="2"] .pdf-text-layer span')]
        .find((node) => node.textContent?.includes('needleword'))
        ?.getBoundingClientRect()
      return {
        scrollerTop: scroller?.top ?? 0,
        scrollTop: document.querySelector('.file-scroll')?.scrollTop ?? 0,
        spanTop: span?.top ?? 0
      }
    })
    assert.ok(before.spanTop < before.scrollerTop, '看第 3 页时第 2 页的句子在上方')
    const quoteJump = page.locator('.msg-quote .quote-jump').first()
    await quoteJump.waitFor({ timeout: 8000 })
    await quoteJump.click()
    await page.waitForFunction(
      ({ top }) => {
        const scroller = document.querySelector('.file-scroll')?.getBoundingClientRect()
        const span = [...document.querySelectorAll('.pdf-page[data-page="2"] .pdf-text-layer span')]
          .find((node) => node.textContent?.includes('needleword'))
          ?.getBoundingClientRect()
        return Boolean(scroller && span && span.top >= scroller.top && span.top <= scroller.bottom)
      },
      { top: before.scrollerTop },
      { timeout: 8000 }
    )
    assert.ok(
      (await page.evaluate(() => document.querySelector('.file-scroll')?.scrollTop ?? 0)) <
        before.scrollTop - 100,
      '引文把阅读位置带回第 2 页'
    )
    await shot(page, 'pdf-quote-jump')

    // Find on the PDF counts its text layer, not the conversation beside it.
    await page.keyboard.press('Meta+f')
    await page.waitForSelector('.find-bar', { timeout: 5000 })
    await page.locator('.find-bar input').fill('needleword')
    await page.waitForFunction(
      () => document.querySelector('.find-count')?.textContent === '1/1',
      undefined,
      { timeout: 10000 }
    )
    const highlight = await page.evaluate(() => CSS.highlights.get('find')?.size ?? 0)
    assert.equal(highlight, 1, 'PDF 文字层被查找命中')
    await shot(page, 'find-pdf')
  } catch (error) {
    await shot(page, 'pdf-fail')
    throw error
  }
})

test('PDF 查找覆盖全文：索引里的第 28 页照样能跳到并高亮', async (t) => {
  const { page } = await boot(t, 'read-pdf-index')
  try {
    await openFile(page, 'long.pdf')
    await page.waitForSelector('.pdf-text-layer span', { timeout: 15000 })
    await page.keyboard.press('Meta+f')
    await page.locator('.find-bar input').fill('needleword')
    // The whole-document index is built in idle time; until it is done the
    // count carries the ellipsis. Wait for the settled count.
    await page.waitForFunction(
      () => document.querySelector('.find-count')?.textContent?.trim() === '1/2',
      undefined,
      { timeout: 20000 }
    )
    assert.equal(
      await page.evaluate(() => CSS.highlights.get('find')?.size ?? 0),
      1,
      '第一页的命中已经挂上'
    )

    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.file-pages-now')?.textContent?.trim() === '28 / 30',
      undefined,
      { timeout: 10000 }
    )
    await page.waitForFunction(
      () => {
        const current = CSS.highlights.get('find-current')
        return (current?.size ?? 0) === 1
      },
      undefined,
      { timeout: 10000 }
    )
    const visible = await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')
      const span = [...document.querySelectorAll('.pdf-page[data-page="28"] .pdf-text-layer span')]
        .find((node) => node.textContent?.toLowerCase().includes('needleword'))
      if (!scroller || !span) return null
      const box = span.getBoundingClientRect()
      const view = scroller.getBoundingClientRect()
      return {
        inView: box.top >= view.top && box.bottom <= view.bottom,
        highlight: CSS.highlights.get('find-current')?.size ?? 0,
        all: CSS.highlights.get('find')?.size ?? 0
      }
    })
    assert.ok(visible, '第 28 页有命中的 span')
    assert.equal(visible.inView, true, '第 28 页的命中在视野内')
    assert.equal(visible.highlight, 1, '当前命中只有一条高亮')
    // The page 1 layer is outside the overscan now; its hit is counted but has
    // no Range on screen. The page 28 hit is the one that must be painted.
    assert.ok(visible.all >= 1, '当前页的命中挂上')
    await shot(page, 'pdf-find-all')
  } catch (error) {
    await shot(page, 'pdf-find-all-fail')
    throw error
  }
})

test('目录：markdown 的 h1–h3、PDF 的 outline，跳转与当前节', async (t) => {
  const { page } = await boot(t, 'read-toc')
  try {
    await openFile(page, 'notes.md')
    const progress = page.locator('.file-progress')
    await progress.waitFor({ timeout: 5000 })
    assert.equal((await progress.innerText()).trim(), '0%', '长文开头是 0%')

    await page.locator('.file-toc-anchor button', { hasText: '目录' }).click()
    await page.waitForSelector('.file-toc-row', { timeout: 5000 })
    await page.waitForTimeout(350)
    assert.equal(await page.locator('.file-toc-row').count(), HEADINGS.length + 1)
    await shot(page, 'toc-md')

    // The outline is below the head's buttons, and the close control is hittable
    // while it is open.
    const belowHead = await page.evaluate(() => {
      const panel = document.querySelector('.file-toc')?.getBoundingClientRect()
      const head = document.querySelector('.file-head')?.getBoundingClientRect()
      return panel && head ? panel.top >= head.bottom - 1 : null
    })
    assert.equal(belowHead, true)
    assert.equal(await closeButtonHit(page), true)

    await page.locator('.file-toc-row', { hasText: '3 实验' }).click()
    await page.waitForFunction(
      () => (document.querySelector('.file-scroll')?.scrollTop ?? 0) > 100,
      undefined,
      { timeout: 5000 }
    )
    await page.locator('.file-toc-anchor button', { hasText: '目录' }).click()
    await page.waitForSelector('.file-toc-row', { timeout: 5000 })
    const active = await page.evaluate(() =>
      [...document.querySelectorAll('.file-toc-row')].findIndex((row) => row.dataset.active === 'true')
    )
    assert.ok(active >= 3, `当前节高亮在 ${active}`)
    await page.keyboard.press('Escape')

    // A PDF's table of contents comes from its outline, not its rendered text.
    await openFile(page, 'paper.pdf')
    await page.waitForSelector('.pdf-text-layer span', { timeout: 15000 })
    await page.waitForSelector('.file-toc-anchor button', { timeout: 8000 })
    await page.locator('.file-toc-anchor button', { hasText: '目录' }).click()
    await page.waitForSelector('.file-toc-row', { timeout: 5000 })
    await page.waitForTimeout(350)
    const rows = await page.locator('.file-toc-row').allInnerTexts()
    assert.deepEqual(rows, OUTLINE.map((item) => item.title))
    await shot(page, 'toc-pdf')

    await page.locator('.file-toc-row', { hasText: 'References' }).click()
    await page.waitForFunction(
      () => document.querySelector('.file-pages-now')?.textContent?.trim() === '3 / 3',
      undefined,
      { timeout: 8000 }
    )
    await page.locator('.file-toc-anchor button', { hasText: '目录' }).click()
    await page.waitForSelector('.file-toc-row', { timeout: 5000 })
    const pdfActive = await page.evaluate(() =>
      [...document.querySelectorAll('.file-toc-row')].findIndex((row) => row.dataset.active === 'true')
    )
    assert.equal(pdfActive, 2, 'PDF 的当前节是 References')

    // The reading progress belongs to text pages; a PDF reports its page instead.
    assert.equal(await page.locator('.file-progress').count(), 0)
    await page.keyboard.press('Escape')

    // A text file scrolled to its end reads 100%.
    await openFile(page, 'notes.md')
    await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
    await page.waitForFunction(
      () => document.querySelector('.file-progress')?.textContent?.trim() === '100%',
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    await shot(page, 'toc-fail')
    throw error
  }
})

test('栏宽四档：放得下时逐档等于设定值，放不下时取容器宽', async (t) => {
  const { page } = await boot(t, 'read-width')
  try {
    await page.setViewportSize({ width: 1800, height: 900 })
    await page.waitForTimeout(500)
    await openFile(page, 'notes.md')
    const WIDTHS = [
      ['窄 620', 620],
      ['标准 700', 700],
      ['宽 780', 780],
      ['更宽 860', 860]
    ]
    const setWidth = async (label) => {
      await page.keyboard.press('Meta+,')
      await page.waitForSelector('.sheet-nav', { timeout: 5000 })
      await page.locator('.sheet-nav-item', { hasText: '阅读' }).click()
      await page.waitForTimeout(300)
      await page.locator('.set-row', { hasText: '栏宽' }).locator('.select-button').click()
      await page.waitForTimeout(200)
      await page.locator('.select-option', { hasText: label }).first().click()
      await page.waitForTimeout(350)
    }
    const closeSettings = async () => {
      await page.keyboard.press('Escape')
      await page.waitForTimeout(350)
    }
    const measure = (selector) =>
      page.evaluate(
        (query) =>
          Math.round(document.querySelector(query)?.getBoundingClientRect().width ?? 0),
        selector
      )

    const widths = {}
    for (const [label, value] of WIDTHS) {
      await setWidth(label)
      const width = await measure('.file-sheet p')
      widths[value] = width
      assert.equal(width, value, `${label} 的正文宽度`)
      await closeSettings()
    }
    assert.equal(new Set(Object.values(widths)).size, 4, '四档互不相同')
    await shot(page, 'widths')

    // The setting is also the reading column of a conversation; the thread is
    // the same page shape, so it must follow the same four steps.
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(400)
    const fileNarrow = await page.evaluate(() => {
      const sheet = document.querySelector('.file-sheet')
      const text = sheet?.querySelector('p')
      if (!sheet || !text) return null
      const style = getComputedStyle(sheet)
      const inner =
        sheet.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return {
        text: Math.round(text.getBoundingClientRect().width),
        inner: Math.round(inner)
      }
    })
    assert.ok(fileNarrow, '窄窗里还有文件')
    assert.equal(
      fileNarrow.text,
      Math.min(860, fileNarrow.inner),
      '放不下 860 时正文取容器宽'
    )
    assert.ok(fileNarrow.text < 860, '窄窗里确实没有 860 可用')

    await page.setViewportSize({ width: 1800, height: 900 })
    await page.waitForTimeout(400)
    await page.locator('.file-head .close').click()
    await page.waitForSelector('.file-head', { state: 'detached', timeout: 5000 })
    await page.waitForTimeout(300)
    const threadWidths = {}
    for (const [label, value] of WIDTHS) {
      await setWidth(label)
      const width = await measure('.thread-page')
      threadWidths[value] = width
      assert.equal(width, value, `${label} 的对话页宽度`)
      await closeSettings()
    }
    assert.equal(new Set(Object.values(threadWidths)).size, 4, '对话页四档互不相同')

    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(400)
    const threadNarrow = await page.evaluate(() => {
      const thread = document.querySelector('.thread-page')
      const parent = thread?.parentElement
      if (!thread || !parent) return null
      const style = getComputedStyle(parent)
      const inner =
        parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return {
        text: Math.round(thread.getBoundingClientRect().width),
        inner: Math.round(inner)
      }
    })
    assert.ok(threadNarrow, '窄窗里还有对话页')
    assert.equal(
      threadNarrow.text,
      Math.min(860, threadNarrow.inner),
      '放不下 860 时对话取容器宽'
    )
    assert.ok(threadNarrow.text < 860, '窄窗里确实没有 860 可用')
  } catch (error) {
    await shot(page, 'widths-fail')
    throw error
  }
})

test('中文 PDF：跨多个文字项的选择仍是一句完整引文', async (t) => {
  let zh = null
  const app = await launchApp({
    label: 'read-zh',
    seed: async (input) => {
      const seeded = await seed(input)
      try {
        const textPath = join(input.root, 'zh.txt')
        await writeFile(textPath, '中文测试：这是一段用于验证选择的中文文字。\n第二行继续写一些内容。\n')
        zh = execFileSync('cupsfilter', ['-m', 'application/pdf', textPath], {
          stdio: ['ignore', 'pipe', 'ignore']
        })
        await writeFile(join(seeded.folder, 'zh.pdf'), zh)
      } catch {
        zh = null
      }
      return seeded
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    if (!zh) {
      t.skip('这台机器没有 cupsfilter，无法生成中文 PDF')
      return
    }
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    page.setDefaultTimeout(12000)
    await page.locator('[data-session-id="proj-1"] .rail-open').click()
    await page.waitForTimeout(500)
    await openFile(page, 'zh.pdf')
    await page.waitForSelector('.pdf-text-layer span', { timeout: 15000 })
    await page.waitForTimeout(900)
    const spans = page.locator('.pdf-text-layer span')
    assert.ok((await spans.count()) > 3, '中文被拆成多个文字项')
    const boxes = await spans.evaluateAll((nodes) =>
      nodes
        .map((node) => ({
          text: node.textContent ?? '',
          box: node.getBoundingClientRect().toJSON()
        }))
        .filter((row) => /[\u4e00-\u9fff]/.test(row.text))
    )
    const first = boxes[0]?.box
    const last = boxes.at(-1)?.box
    assert.ok(first && last, '有中文 span')
    await page.mouse.move(first.left + 1, first.top + first.height / 2)
    await page.mouse.down()
    await page.mouse.move(last.right - 1, last.top + last.height / 2, { steps: 18 })
    await page.waitForTimeout(150)
    await page.mouse.up()
    await page.waitForSelector('.fork-pick', { timeout: 5000 })
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    assert.match(selected, /测试/)
    assert.match(selected, /选择/)
    // 文字层和引文都是统一汉字，不是 PDF 字体里的康熙部首码位。
    assert.match(selected, /中文测试：这是一段用/)
    assert.doesNotMatch(selected, /[\u2E80-\u2EFF\u2F00-\u2FDF]/)
    await page.locator('.fork-pick').click()
    await page.waitForTimeout(400)
    const tray = await page.locator('.quote-tray').innerText()
    assert.match(tray, /测试/)
    // 行只显示到托盘宽度；完整引文在悬停的 title 上。
    const full = await page
      .locator('.quote-tray .quote-chip .quote-summary')
      .first()
      .getAttribute('title')
    assert.match(full ?? '', /测试/)
    assert.match(full ?? '', /选择/)
    assert.doesNotMatch(full ?? '', /[\u2E80-\u2EFF\u2F00-\u2FDF]/, '引文里没有康熙部首')
    await shot(page, 'zh-selection')
  } catch (error) {
    await shot(page, 'zh-fail')
    throw error
  }
})
