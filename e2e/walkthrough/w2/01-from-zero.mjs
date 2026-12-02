import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  projectRow,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSettings
} from '../../fixtures.mjs'
import { story, shot, seen, consoleTail } from './lib.mjs'

/**
 * Story 1: a graduate student writes a proposal from nothing — create the
 * project, write the structure, cite a library paper and a .bib entry, then
 * export Word and PDF.
 *
 * Every step is a real click or keystroke. Where the editor's Enter turns the
 * next line into a title, the script writes in the reader's workaround (style
 * menu → 正文 / 标题 1) and keeps a screenshot of what the reader saw first.
 */

const BIB = `@article{lovelace1998,
  title = {A BibTeX Paper on Incremental Layout},
  author = {Lovelace, Ada},
  year = {1998},
  journal = {Journal of Fixtures}
}
`

const PAPER = {
  id: 'feedfacecafebeef',
  title: '面向长文档的增量排版方法',
  authors: ['李明', '王芳'],
  year: 2020
}

const body = (text) => text

/** Opens the paragraph-style menu. */
async function openStyle(page) {
  await page.locator('.we-bar-style-button').click()
  await page.waitForSelector('.we-menu:not(.we-menu-more):not(.we-menu-list)', { timeout: 5000 })
}

/** Sets the block at the caret to 0 (正文) / 1 / 2 / 3. */
async function setStyle(page, level) {
  await openStyle(page)
  await page.locator(`.we-menu .we-menu-item[data-level="${level}"]`).click()
  await page.waitForTimeout(120)
}

/**
 * Starts a block after the last top-level paragraph/heading and makes it the
 * requested style, then types. `style` is 0 for 正文.
 */
async function newBlock(page, style, text) {
  const last = page.locator('.we-prose > p, .we-prose > h2, .we-prose > h3').last()
  // Top-left, not the middle: a paragraph can carry a formula or a citation,
  // and clicking that opens its editor instead of placing the caret.
  await last.click({ position: { x: 8, y: 6 } })
  // Doc end, not line end: a wrapped paragraph's End stops at the visual line,
  // and an Enter there keeps the paragraph instead of splitting the block.
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.press('Enter')
  // Always choose the style: Enter at the end of the last block makes a title
  // (see the report), and the menu is how the reader gets back to a paragraph.
  await setStyle(page, style)
  if (text) await page.keyboard.insertText(text)
}

/** A heading block: starts a block, styles it, types. */
async function heading(page, level, text) {
  await newBlock(page, level, text)
  if (level === 1 && text === '摘要') {
    // 摘要 is a section without a number: the checkbox in the same menu.
    await openStyle(page)
    await page.locator('.we-menu [data-numbering-item]').click()
    await page.keyboard.press('Escape')
  }
}

async function waitSaved(page) {
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 10000 }
  )
}

/** The top-level block list, for logging what each step really did. */
async function blocks(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.we-prose > *')].map(
      (el) => `${el.tagName}(${el.textContent?.slice(0, 14)})`
    )
  )
}

async function barAction(page, name) {
  const onRow = await page.evaluate(
    (label) => Boolean(document.querySelector(`.we-bar-button[aria-label="${label}"]`)?.offsetParent),
    name
  )
  if (onRow) return page.locator(`.we-bar-button[aria-label="${name}"]`).click({ timeout: 5000 })
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  return page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
}

await story(
  's1-from-zero',
  {
    seed: async ({ userData, fake, root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const project = join(root, '开题')
      await mkdir(project, { recursive: true })
      await writeFile(join(project, 'refs.bib'), BIB)
      await writePaper(userData, PAPER, tinyPdf('A fixture paper.'))
      await writePaperIndex(userData, [
        {
          id: PAPER.id,
          title: PAPER.title,
          authors: PAPER.authors,
          year: PAPER.year,
          status: 'ready',
          projectIds: [],
          addedAt: 1
        }
      ])
      fake.default({ text: '收到。', chunks: 3 })
      return { project, bib: join(project, 'refs.bib') }
    }
  },
  async (app) => {
    const page = app.page
    const project = app.seed.project

    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await shot(page, '01a-empty-profile')

    // A project named after the folder the reader chooses.
    await page.evaluate((folder) => window.api.e2e.dialog({ paths: [folder] }), project)
    await page.locator('.rail-section-add').click()
    await page.waitForFunction(
      () => [...document.querySelectorAll('.rail-project-name')].some((n) => n.textContent === '开题'),
      undefined,
      { timeout: 10000 }
    )
    await shot(page, '01b-project-added')

    await page.locator('.rail-entry[aria-label="文稿"]').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await shot(page, '01c-empty-list')

    await page.locator('.library-import').click()
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.waitForTimeout(500)
    await shot(page, '01d-new-manuscript')

    // Title.
    await page.locator('.manuscript-title').click()
    await page.keyboard.insertText('面向长文档的增量排版方法研究')

    // 摘要: heading 1, no number.
    await page.locator('.we-prose > p').first().click()
    await page.keyboard.insertText('摘要')
    await setStyle(page, 1)
    await openStyle(page)
    await page.locator('.we-menu [data-numbering-item]').click()
    await page.keyboard.press('Escape')
    await shot(page, '01e-abstract-heading')

    // Body under 摘要. Enter turns the next line into a title: capture that
    // moment, then use 正文 to get a paragraph.
    // The caret is still on the heading after the menu's Escape.
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('（新的一段）')
    console.log('AFTER PLACEHOLDER', JSON.stringify(await blocks(page)))
    await shot(page, '01f-enter-made-title')
    await setStyle(page, 0)
    console.log('AFTER STYLE 0', JSON.stringify(await blocks(page)))
    // Clear the placeholder, not the document: on macOS Shift+Home selects to
    // the document's start, not this line's.
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('Backspace')
    console.log('AFTER BACKSPACE', JSON.stringify(await blocks(page)))
    await page.keyboard.insertText(
      '长文档的排版长期依赖人工逐段调整，费时且容易前后不一致。本文研究一种增量排版方法，使每次输入只影响受影响的段落，并在常见写作负载下保持稳定。'
    )
    await waitSaved(page)

    // Chapter 1 with a subsection.
    await heading(page, 1, '第一章 研究背景与意义')
    await newBlock(
      page,
      0,
      '学术写作的篇幅不断增长，作者在写作过程中频繁修改前文。整篇重排在长文档上代价明显，输入延迟随篇幅线性增长。'
    )
    await heading(page, 2, '1.1 国内外研究现状')
    await newBlock(
      page,
      0,
      '现有工作多把排版视为一次性批处理，对交互式编辑的支持有限。增量方法把排版状态保存在文档结构上，只重算受影响的区间。'
    )

    // Chapter 2 with a formula and a table.
    await heading(page, 1, '第二章 方法')
    await newBlock(page, 0, '设矩阵 A 的迹为特征值之和，记作')
    // The formula goes inline at the caret.
    await barAction(page, '公式')
    await page.waitForSelector('.we-math', { timeout: 5000 })
    await page.locator('.we-math-latex').fill('\\operatorname{tr}(A)=\\sum_{i=1}^{n}\\lambda_i')
    await page.locator('.we-math-done').click()
    await page.waitForTimeout(200)
    console.log('AFTER FORMULA', JSON.stringify(await blocks(page)), await page.evaluate(() => ({ math: document.querySelectorAll('.we-math').length, active: document.activeElement?.className })))
    await page.keyboard.insertText('，它不随基的选择改变。')
    await shot(page, '01g-formula')

    await heading(page, 2, '2.1 实验设置')
    console.log('AFTER 2.1', JSON.stringify(await blocks(page)), await page.evaluate(() => ({ math: document.querySelectorAll('.we-math').length, active: document.activeElement?.className })))
    await newBlock(page, 0, '在三个数据集上比较整篇重排与增量排版的耗时，结果如下：')
    await barAction(page, '表格')
    await page.waitForSelector('.we-prose table', { timeout: 5000 })
    await page.locator('.we-prose table th').first().click()
    await page.keyboard.insertText('方法')
    await page.keyboard.press('Tab')
    await page.keyboard.insertText('平均耗时')
    await page.keyboard.press('Tab')
    await page.keyboard.insertText('峰值内存')
    await page.keyboard.press('Tab')
    await page.keyboard.insertText('整篇重排')
    await page.keyboard.press('Tab')
    await page.keyboard.insertText('820 ms')
    await page.keyboard.press('Tab')
    await page.keyboard.insertText('1.4 GB')
    await shot(page, '01h-table')

    // Chapter 3 with the two citations. Enter in the table caption leaves the
    // table block and starts the paragraph after it.
    await page.locator('.we-prose figcaption[data-table-caption]').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await setStyle(page, 1)
    await page.keyboard.insertText('第三章 相关工作')
    await newBlock(page, 0, '增量排版的思想可以追溯到结构化编辑，相关工作见')
    console.log('BEFORE CITE', JSON.stringify(await blocks(page)), await page.evaluate(() => ({ math: document.querySelectorAll('.we-math').length, active: document.activeElement?.className, more: !document.querySelector('.we-bar-more')?.hidden })))
    await barAction(page, '引用文献')
    await page.waitForSelector('.reference-sheet', { timeout: 8000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-row').length > 0,
      undefined,
      { timeout: 8000 }
    )
    await shot(page, '01i-reference-picker')
    await page.locator('.reference-row').first().click()
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
      timeout: 5000
    })
    await page.keyboard.insertText('，另一条线索见')
    await barAction(page, '引用文献')
    await page.waitForSelector('.reference-sheet', { timeout: 8000 })
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), app.seed.bib)
    await page.locator('.reference-foot button').click()
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-imported .reference-row').length === 1,
      undefined,
      { timeout: 8000 }
    )
    await page.locator('.reference-imported .reference-row').click()
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
      timeout: 5000
    })
    await page.keyboard.insertText('。')
    await waitSaved(page)
    await shot(page, '01j-citations')

    // TOC between the abstract body and chapter 1.
    await page.locator('.we-prose > p').first().click()
    await barAction(page, '目录')
    await page.waitForSelector('.toc-atom', { timeout: 5000 })
    await waitSaved(page)
    console.log('TOC', JSON.stringify(await page.locator('.toc-entry').allInnerTexts()))
    await shot(page, '01k-toc')

    const file = JSON.parse(await readFile(join(project, '文稿', '未命名文稿', 'document.json'), 'utf8'))
    console.log(
      'DOC',
      JSON.stringify(
        file.doc.content.map((node) => ({
          type: node.type,
          level: node.attrs?.level,
          numbered: node.attrs?.numbered,
          text: (node.content ?? [])
            .map((child) => child.text ?? child.type)
            .join('')
            .slice(0, 28)
        }))
      )
    )

    // Export Word and PDF to a folder beside the project.
    const out = join(app.root, 'exports')
    await mkdir(out, { recursive: true })
    for (const [label, name] of [
      ['Word', '开题报告.docx'],
      ['PDF', '开题报告.pdf']
    ]) {
      const target = join(out, name)
      await page.evaluate((filePath) => window.api.e2e.dialog({ filePath }), target)
      await page.locator('.manuscript-export').click()
      await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
      await shot(page, `01l-export-menu-${label}`)
      await page
        .locator('.manuscript-export-menu .library-menu-row', { hasText: label })
        .click({ timeout: 5000 })
      const outcome = await page.waitForFunction(
        () => {
          if (document.querySelector('.notice.is-state')?.textContent?.includes('已导出')) return 'exported'
          const error = document.querySelector('.notice.is-error')
          if (error?.textContent?.trim()) return `error: ${error.textContent}`
          return false
        },
        undefined,
        { timeout: 60000, polling: 100 }
      )
      console.log('EXPORT', label, JSON.stringify(await outcome.jsonValue()))
      await shot(page, `01m-exported-${label}`)
      await page.waitForFunction(() => !document.querySelector('.notice.is-state'), undefined, {
        timeout: 8000
      })
      await page.waitForFunction(
        () => !document.querySelector('.manuscript-export')?.hasAttribute('disabled'),
        undefined,
        { timeout: 5000 }
      )
    }

    console.log('EXPORT DIR', out)
    console.log('SEEN', JSON.stringify(await seen(page)))
    console.log('CONSOLE', consoleTail(app))
  }
)
