import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

/**
 * 打磨批次 edit：文稿起名与行内改名、适宽下限与左栏自动收起/还原、手写编号、
 * 表格加号命中、题注编号、旧文稿补 id、手写参考文献、公式报错、页头全名、选区。
 *
 * Each case is judged by what the reader can observe: the document read back
 * through the editor handle, the file the main process wrote, the element under
 * a point (elementFromPoint), and geometry. Screenshots are only for the eye.
 */

const SHOTS = '/tmp/aside-e2e/shots/fix-edit'

const text = (value) => ({ type: 'text', text: value })
const para = (value) => ({ type: 'paragraph', content: [text(value)] })
const heading = (level, value, attrs = {}) => ({
  type: 'heading',
  attrs: { level, ...attrs },
  content: [text(value)]
})
const table = (id, caption, rows = [['甲', '乙'], ['1', '2']]) => ({
  type: 'table_block',
  attrs: { id },
  content: [
    { type: 'table_caption', content: caption ? [text(caption)] : [] },
    {
      type: 'table',
      content: rows.map((cells) => ({
        type: 'table_row',
        content: cells.map((value) => ({
          type: 'table_cell',
          content: [{ type: 'paragraph', content: value ? [text(value)] : [] }]
        }))
      }))
    }
  ]
})

const SETTINGS = (fake, theme = 'light') => {
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.preferences = { theme }
  return settings
}

async function boot(t, label, { seed, theme = 'light' }) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, SETTINGS(fake, theme))
      await writeSession(userData, makeSession({ id: 'c1', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'ms')
      await writeProject(userData, projectRow({ id: 'p1', name: '开题', root: project }))
      return { project, ...(seed ? await seed({ project }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page, project: app.seed.project }
}

async function shot(page, name) {
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function openRow(page, folder) {
  await goto(page, 'manuscripts')
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  const index = await page.evaluate(
    (name) =>
      [...document.querySelectorAll('.manuscript-row')].findIndex(
        (row) => row.dataset.manuscriptFolder === name
      ),
    folder
  )
  assert.ok(index >= 0, `列表里没有「${folder}」`)
  await page.locator('.manuscript-row').nth(index).locator('.library-main').click()
  await page.waitForSelector('.we-page', { timeout: 15000 })
  await settle(page)
}

const rowTitles = (page) => page.locator('.manuscript-row .library-paper-title').allInnerTexts()

async function openRowMenu(page, title) {
  const row = page.locator('.manuscript-row', { hasText: title }).first()
  await row.hover()
  await settle(page, 150)
  await row.locator('.library-act[aria-label="更多"]').click()
  await page.waitForSelector('.manuscript-menu', { timeout: 5000 })
}

test('文稿起名：新建后光标在标题行，占位是「文稿标题」，改名两边同步', { timeout: 90_000 }, async (t) => {
  const { app, page, project } = await boot(t, 'polish-naming', {
    seed: async ({ project }) => {
      await writeManuscript(project, '旧名字', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [{ type: 'title', content: [text('旧名字')] }, para('已有的一句话。')]
        }
      })
      return { project }
    }
  })
  try {
    await goto(page, 'manuscripts')
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page.locator('.library-import').click()
    await page.waitForSelector('.we-page', { timeout: 15000 })
    await settle(page)

    // The placeholder is a label, not content: it disappears with the first key.
    const placeholder = await page.evaluate(() => {
      const title = document.querySelector('.we-prose > .manuscript-title')
      return title ? getComputedStyle(title, '::before').content : null
    })
    assert.match(String(placeholder), /文稿标题/, `占位不是「文稿标题」：${placeholder}`)

    // No click: the new page is already focused. The first keys are the test —
    // they must land on the title line, not in an empty paragraph below it.
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('we-prose')), true)
    await page.keyboard.type('基于深度学习的影像分割')
    await page.keyboard.press('Enter')
    await page.keyboard.type('选题依据：分割是定量分析的前提。')
    await settle(page, 300)
    const doc = await page.evaluate(() => window.__asideWritingEditor.getManuscript().doc.toJSON())
    assert.equal(doc.content[0].type, 'title')
    assert.equal(doc.content[0].content.map((node) => node.text).join(''), '基于深度学习的影像分割')

    // The list reads the same title node.
    await page.locator('.manuscript-back').click()
    await settle(page, 400)
    assert.ok((await rowTitles(page)).includes('基于深度学习的影像分割'), '列表没有跟上标题')

    // 重命名: in place, Enter commits, Escape cancels.
    await openRowMenu(page, '基于深度学习的影像分割')
    await page.locator('.manuscript-menu .library-menu-row', { hasText: '重命名' }).click()
    const input = page.locator('.library-rename-input')
    await input.waitFor({ state: 'visible', timeout: 5000 })
    assert.equal(await input.inputValue(), '基于深度学习的影像分割')
    await page.keyboard.press('Escape')
    assert.equal(await input.count(), 0, 'Escape 没有取消改名')
    assert.ok((await rowTitles(page)).includes('基于深度学习的影像分割'), 'Escape 改动了名字')

    await openRowMenu(page, '基于深度学习的影像分割')
    await page.locator('.manuscript-menu .library-menu-row', { hasText: '重命名' }).click()
    await page.locator('.library-rename-input').waitFor({ state: 'visible', timeout: 5000 })
    await page.keyboard.press('Meta+a')
    await page.keyboard.type('改名后的开题报告')
    await page.keyboard.press('Enter')
    await waitUntil(
      async () => (await rowTitles(page)).includes('改名后的开题报告'),
      { timeoutMs: 5000, what: '列表出现新名字' }
    )
    // A blank name is refused: the field stays, nothing is written.
    await openRowMenu(page, '改名后的开题报告')
    await page.locator('.manuscript-menu .library-menu-row', { hasText: '重命名' }).click()
    await page.locator('.library-rename-input').waitFor({ state: 'visible', timeout: 5000 })
    await page.keyboard.press('Meta+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await settle(page, 300)
    assert.equal(await page.locator('.library-rename-input').count(), 1, '空名被接受了')
    await page.keyboard.press('Escape')

    // Opening it shows the page's own title line with the same words.
    await openRow(page, '未命名文稿')
    assert.equal(await page.locator('.we-prose .manuscript-title').innerText(), '改名后的开题报告')
    assert.equal(await page.locator('.manuscript-head-title').getAttribute('title'), '改名后的开题报告')
    await shot(page, 'light-rename')
    void project
  } finally {
    await app.close()
  }
})

function numberedDoc() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [text('开题报告：医学影像分割')] },
        heading(1, '第八章 研究现状', { numbered: false, id: 'h8' }),
        para('医学影像分割是临床定量分析的前提。'),
        table('t1', '表 1 研究进度安排'),
        para('表格后的第一段。')
      ]
    }
  }
}

test('手写章号推进编号、表格加号不出界、题注不重复、公式报错、页头全名', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-numbering', {
    seed: ({ project }) => writeManuscript(project, '开题报告', numberedDoc())
  })
  try {
    await openRow(page, '开题报告')

    // --- ED-3: 第八章 下的自动 ## 是 8.1
    await page.locator('.we-prose p').last().click()
    await page.keyboard.press('Meta+ArrowDown')
    await page.keyboard.press('Enter')
    await page.keyboard.type('## 研究方案')
    await settle(page, 300)
    const number = await page.evaluate(() => {
      const found = [...document.querySelectorAll('.we-prose h2, .we-prose h3, .we-prose h4')].find(
        (element) => element.textContent.includes('研究方案')
      )
      return found?.getAttribute('data-number') ?? null
    })
    assert.equal(number, '8.1', `第八章 下的节编号是 ${number}`)

    // --- ED-5: the caption says 表 1 once
    const captionText = await page.evaluate(
      () => document.querySelector('.we-prose [data-table-block] figcaption')?.textContent ?? ''
    )
    assert.equal((captionText.match(/表\s*1/g) ?? []).length, 1, `题注重复：${captionText}`)

    // --- ED-4: the plus is inside the table's bottom edge; the paragraph below is clickable
    const geometry = await page.evaluate(() => {
      const table = document.querySelector('.we-prose [data-table-block] table')
      const paragraph = document.querySelector('.we-prose [data-table-block]').nextElementSibling
      if (!table || !paragraph) return null
      const tableBox = table.getBoundingClientRect()
      const paragraphBox = paragraph.getBoundingClientRect()
      return {
        table: { left: tableBox.left, right: tableBox.right, top: tableBox.top, bottom: tableBox.bottom },
        point: { x: paragraphBox.left + paragraphBox.width / 2, y: paragraphBox.top + paragraphBox.height / 2 }
      }
    })
    assert.ok(geometry, '找不到表格后的段落')
    // Move to the table's bottom edge so the plus is present, then read its box.
    await page.mouse.move(
      geometry.table.left + (geometry.table.right - geometry.table.left) / 2,
      geometry.table.bottom - 3
    )
    await settle(page, 250)
    const plus = await page.evaluate(() => {
      const button = document.querySelector('.we-table-add[aria-label="在末尾加一行"]')
      const table = document.querySelector('.we-prose [data-table-block] table')
      if (!button || !table) return null
      const box = button.getBoundingClientRect()
      return { top: box.top, bottom: box.bottom, tableBottom: table.getBoundingClientRect().bottom }
    })
    assert.ok(plus, '表格底边的加号没有出现')
    assert.ok(
      plus.bottom <= plus.tableBottom + 0.5,
      `加号越过了表格下沿：${plus.bottom} > ${plus.tableBottom}`
    )
    const under = await page.evaluate(
      ({ x, y }) => {
        const element = document.elementFromPoint(x, y)
        return { tableAdd: Boolean(element?.closest?.('.we-table-add')), tag: element?.tagName ?? '' }
      },
      geometry.point
    )
    assert.equal(under.tableAdd, false, '表格下第一段的落点是加号')
    await page.mouse.click(geometry.point.x, geometry.point.y)
    await page.keyboard.press('End')
    await page.keyboard.type('（点进来了）')
    await settle(page, 300)
    const after = await page.evaluate(() => {
      const paragraph = document.querySelector('.we-prose [data-table-block]').nextElementSibling
      return paragraph?.textContent ?? ''
    })
    assert.match(after, /点进来了/, '表格下的段落没有收到输入')

    // --- ED-5: a new table's empty caption is a placeholder, not 表 N
    await page.locator('.we-bar-button[aria-label="插入"]').click()
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator('[data-insert="table"]').click()
    await page.waitForSelector('.we-table-picker-cell', { timeout: 5000 })
    await page.locator('.we-table-picker-cell[data-row="2"][data-col="2"]').click()
    await settle(page, 400)
    const emptyCaption = await page.evaluate(() => {
      const figure = [...document.querySelectorAll('.we-prose [data-table-block]')].at(-1)
      return figure?.querySelector('figcaption')?.textContent ?? ''
    })
    assert.equal(emptyCaption, '表题', `空题注显示了编号：${emptyCaption}`)

    // --- ED-8: a bad formula says what is wrong, without KaTeX's prefix
    await page.locator('.we-bar-button[aria-label="插入"]').click()
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator('[data-insert="formula"]').click()
    await page.waitForSelector('.we-math', { timeout: 15000 })
    await page.locator('.we-math-latex').fill('\\frac{1}{')
    await settle(page, 500)
    const error = await page.evaluate(() => {
      const line = document.querySelector('.we-math-error')
      return line && !line.hidden ? line.textContent ?? '' : ''
    })
    assert.ok(error.length > 0, '公式出错时没有任何说明')
    assert.ok(!error.includes('KaTeX parse error'), `报错还带着 KaTeX 前缀：${error}`)
    const errorBox = await page.evaluate(() => {
      const line = document.querySelector('.we-math-error')
      const style = getComputedStyle(line)
      return {
        height: line.getBoundingClientRect().height,
        lineHeight: Number.parseFloat(style.lineHeight),
        clamp: style.webkitLineClamp,
        title: line.getAttribute('title')
      }
    })
    assert.equal(errorBox.clamp, '2', '错误说明不是最多两行')
    assert.ok(errorBox.height > errorBox.lineHeight + 1, `错误说明仍被压成一行：${errorBox.height}`)
    assert.ok(
      errorBox.height <= errorBox.lineHeight * 2 + 1,
      `错误说明超过两行：${errorBox.height}`
    )
    assert.equal(errorBox.title, error, 'title 里不是完整的错误说明')
    await shot(page, 'light-formula-error')
    await page.keyboard.press('Escape')

    // --- ED-9: the head keeps the full name as its title
    const title = await page.locator('.manuscript-head-title').getAttribute('title')
    assert.equal(title, '开题报告：医学影像分割')
    await shot(page, 'light-editor')
  } finally {
    await app.close()
  }
})

const headBoxes = (page) =>
  page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    }
    return {
      unfold: box('.rail-unfold'),
      back: box('.manuscript-back'),
      title: box('.manuscript-head-title'),
      toolbar: box('[data-landmark="toolbar"]'),
      first: box('[data-landmark="toolbar"] .we-bar-group button')
    }
  })

function overlaps(a, b) {
  return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
}

function checkFoldedHead(label, boxes) {
  assert.ok(boxes.unfold && boxes.back && boxes.title && boxes.toolbar && boxes.first, `${label}：缺少页头或工具条的框`)
  const middle = (box) => (box.top + box.bottom) / 2
  assert.ok(boxes.unfold.right <= boxes.back.left + 0.5, `${label}：展开按钮不在返回箭头左边`)
  assert.ok(
    Math.abs(middle(boxes.unfold) - middle(boxes.back)) <= 1,
    `${label}：展开按钮和返回箭头不在同一基线`
  )
  assert.equal(overlaps(boxes.unfold, boxes.title), false, `${label}：展开按钮压着标题`)
  assert.equal(overlaps(boxes.unfold, boxes.first), false, `${label}：展开按钮压着工具条`)
  assert.ok(
    boxes.unfold.bottom <= boxes.toolbar.top + 0.5,
    `${label}：展开按钮落到了工具条那一行`
  )
}

test('窄窗：适宽不低于 75%，左栏自动收起、变宽后自动回来', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'polish-narrow', {
    seed: ({ project }) =>
      writeManuscript(project, '窄窗', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [{ type: 'title', content: [text('窄窗里的开题报告')] }, para('医学影像分割是临床定量分析的前提。')]
        }
      })
  })
  const resize = (width, height) =>
    app.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size.width, size.height), { width, height })
  try {
    await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
    await openRow(page, '窄窗')
    const railEntry = page.locator('.rail-entry[aria-label="文稿"]')
    assert.equal(await railEntry.isVisible(), true, '宽窗时左栏不在')

    await resize(1024, 700)
    await waitUntil(
      async () => (await page.evaluate(() => window.innerWidth)) === 1024,
      { timeoutMs: 5000, what: '窗口变成 1024' }
    )
    // The fold is a state after a resize, not a number read in the same frame:
    // wait for the rail to be gone, then read the geometry at rest.
    await waitUntil(
      async () => await page.evaluate(() => document.querySelector('.shell')?.classList.contains('rail-folded')),
      { timeoutMs: 8000, what: '左栏自动收起' }
    )
    // The class starts the slide; the reader sees the result when the rail has
    // actually left. Wait for the paint, or the screenshot proves the opposite.
    await waitUntil(
      async () =>
        await page.evaluate(() => {
          const rail = document.querySelector('.rail')
          if (!rail) return true
          return getComputedStyle(rail).opacity === '0' && rail.getBoundingClientRect().right <= 0.5
        }),
      { timeoutMs: 5000, what: '左栏收起动画结束' }
    )
    const narrow = await waitUntil(
      async () => {
        const state = await page.evaluate(() => {
          const zoomText = document.querySelector('.file-zoom-value')?.textContent ?? ''
          const zoom = Number.parseFloat(zoomText)
          const scroll = document.querySelector('.we-scroll')
          return { zoom, overflow: scroll ? scroll.scrollWidth - scroll.clientWidth : 0 }
        })
        return state.zoom > 0 ? state : null
      },
      { timeoutMs: 8000, what: '页头有了缩放值' }
    )
    assert.ok(narrow.zoom >= 74.5, `适宽降到了 ${narrow.zoom}%`)
    assert.ok(narrow.overflow > 0, '75% 还放不下时纸面没有横向滚动')
    await shot(page, 'light-narrow')
    checkFoldedHead('1024', await headBoxes(page))

    await resize(1440, 900)
    await waitUntil(
      async () => await railEntry.isVisible(),
      { timeoutMs: 8000, what: '左栏自动回来' }
    )
    // The paper is re-fitted a frame after the rail finishes giving its width
    // back; wait for the number rather than read it at the same instant.
    const zoomBack = await waitUntil(
      async () => {
        const value = Number.parseFloat(
          (await page.locator('.file-zoom-value').innerText()).replace('%', '')
        )
        return value > 75 ? value : null
      },
      { timeoutMs: 5000, what: '回到适宽' }
    )
    assert.ok(zoomBack > 75, `窗口变宽后没有回到适宽：${zoomBack}%`)
    await shot(page, 'light-wide-again')

    // Fold the rail by hand at 1440 and measure the same button: same band as
    // the back arrow, left of it, clear of the title and the toolbar row.
    await page.locator('.rail-fold').click({ timeout: 5000 })
    await page.locator('.rail-unfold').waitFor({ state: 'visible', timeout: 5000 })
    await settle(page, 300)
    checkFoldedHead('1440', await headBoxes(page))
  } finally {
    await app.close()
  }
})

function contrast(a, b) {
  const luminance = (hex) => {
    const parts = hex.replace('#', '').match(/../g).map((pair) => parseInt(pair, 16) / 255)
    const linear = parts.map((value) =>
      value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
    )
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }
  const one = luminance(a)
  const two = luminance(b)
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)
}

for (const theme of ['light', 'dark']) {
  test(`${theme}：编辑器选区的底色与纸面看得见（≥1.5:1）`, { timeout: 60_000 }, async (t) => {
    const { app, page } = await boot(t, `polish-selection-${theme}`, {
      theme,
      seed: ({ project }) =>
        writeManuscript(project, '选区', {
          schemaVersion: 1,
          doc: {
            type: 'doc',
            attrs: { lang: 'zh', headingNumbering: true },
            content: [
              { type: 'title', content: [text('选区对照')] },
              para('医学影像分割是临床定量分析的前提，这一段用来量选区的颜色。')
            ]
          }
        })
    })
    try {
      await openRow(page, '选区')
      await page.locator('.we-prose p').first().click({ clickCount: 3 })
      await settle(page, 200)
      const colors = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement)
        return {
          token: root.getPropertyValue('--writing-selection').trim(),
          // The page's own token: `backgroundColor` on `.we-page` is the
          // transparent black of the `background` shorthand in some Chromium
          // builds, which is a colour but not the paper the reader sees.
          paper: root.getPropertyValue('--paper-raise').trim(),
          painted: getComputedStyle(document.querySelector('.we-page')).backgroundColor
        }
      })
      const ratio = contrast(colors.token, colors.paper.replace('#', ''))
      console.log('SELECTION', theme, colors.token, colors.paper, colors.painted, ratio.toFixed(2))
      assert.ok(ratio >= 1.5, `${theme} 选区与纸面只有 ${ratio.toFixed(2)}:1`)
      await shot(page, `${theme}-selection`)
    } finally {
      await app.close()
    }
  })
}

test('引用面板空库：新建条目 → 保存后进 references、插入引文、文末文献表出现', { timeout: 90_000 }, async (t) => {
  const { app, page, project } = await boot(t, 'polish-reference', {
    seed: ({ project }) =>
      writeManuscript(project, '参考文献', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [{ type: 'title', content: [text('参考文献')] }, para('医学影像分割是临床定量分析的前提。')]
        }
      })
  })
  try {
    await openRow(page, '参考文献')
    await page.locator('.we-prose p').last().click()
    await page.keyboard.press('Meta+ArrowDown')
    await page.locator('.we-bar-button[aria-label="插入"]').click()
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator('[data-insert="cite"]').click()
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await page.getByRole('button', { name: '新建条目' }).click()
    try {
      await page.waitForSelector('.reference-edit', { timeout: 8000 })
      await settle(page, 300)
    } catch (error) {
      console.log('REFERENCE-DEBUG', await page.evaluate(() => document.body.innerText.slice(-400)))
      console.log('REFERENCE-DIALOGS', await page.evaluate(() => document.querySelectorAll('[role="dialog"]').length))
      await shot(page, 'fail-reference')
      throw error
    }
    // A press focuses, the next frame owns the field: a person's first key
    // comes later than the click's own render, so the test waits one beat too.
    await page.locator('#reference-title').click()
    await settle(page, 200)
    await page.locator('#reference-title').fill('医学影像分割综述')
    await page.locator('#reference-authors').fill('张三')
    await settle(page, 200)
    await page.locator('.reference-edit [aria-label="年"]').fill('2023')
    await page.getByRole('button', { name: '完成' }).click()
    await settle(page, 600)

    const citation = await page.evaluate(() => {
      let found = null
      window.__asideWritingEditor.getManuscript().doc.descendants((node) => {
        if (node.type.name === 'citation') found = node.attrs.ids
      })
      return found
    })
    assert.ok(citation?.length === 1, `文档里没有插入引文：${JSON.stringify(citation)}`)
    await page.waitForFunction(
      () => document.querySelectorAll('.we-bib-item').length === 1,
      undefined,
      { timeout: 5000 }
    )
    assert.match(
      await page.locator('.we-bib-item').innerText(),
      /医学影像分割综述/,
      '文末文献表没有刷新'
    )
    const saved = JSON.parse(
      await page.evaluate(
        (path) => window.api.e2e.readFile(path),
        join(project, '文稿', '参考文献', 'references.json')
      )
    )
    assert.equal(saved.length, 1)
    assert.equal(saved[0].title, '医学影像分割综述')

    // With one entry now stored, a second 新建条目 still opens an empty form:
    // the sheet stays mounted and must not carry the last draft over.
    await page.locator('.we-prose p').last().click()
    await page.keyboard.press('Meta+ArrowDown')
    await page.locator('.we-bar-button[aria-label="插入"]').click()
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator('[data-insert="cite"]').click()
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await page.getByRole('button', { name: '新建条目' }).click()
    await page.waitForSelector('.reference-edit', { timeout: 8000 })
    await settle(page, 200)
    assert.equal(await page.locator('#reference-title').inputValue(), '', '新条目带着上一份的标题')
    assert.equal(await page.locator('#reference-authors').inputValue(), '', '新条目带着上一份的作者')
    await page.keyboard.press('Escape')
    await settle(page, 300)
    await shot(page, 'light-new-reference')
  } finally {
    await app.close()
  }
})

test('旧文稿缺 id：加载时补上，能编辑也能保存，不再显示内部路径', { timeout: 90_000 }, async (t) => {
  const { app, page, project } = await boot(t, 'polish-ids', {
    seed: ({ project }) =>
      writeManuscript(project, '旧文稿', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'title', content: [text('旧文稿')] },
            heading(1, '选题依据'),
            para('医学影像分割是临床定量分析的前提。'),
            { type: 'math_display', attrs: { latex: 'x^2' } },
            table('t1', '第一张表'),
            table('t1', '重复编号的第二张表')
          ]
        }
      })
  })
  try {
    await openRow(page, '旧文稿')
    assert.equal(await page.locator('.manuscript-problems').count(), 0, '打开时还在报内部路径')
    await page.locator('.we-prose p').last().click()
    await page.keyboard.press('Meta+ArrowDown')
    await page.keyboard.type('补一句。')
    await settle(page, 800)
    const saved = await waitUntil(
      async () => {
        const json = JSON.parse(
          await page.evaluate(
            (path) => window.api.e2e.readFile(path),
            join(project, '文稿', '旧文稿', 'document.json')
          )
        )
        const ids = []
        const walk = (node) => {
          if (!node || typeof node !== 'object') return
          if (['figure', 'table_block', 'math_display', 'heading', 'footnote'].includes(node.type))
            ids.push(node.attrs?.id ?? null)
          for (const child of node.content ?? []) walk(child)
        }
        walk(json.doc)
        return ids.every(Boolean) && new Set(ids).size === ids.length ? ids : null
      },
      { timeoutMs: 8000, what: '保存的文件里每个对象都有唯一 id' }
    )
    assert.ok(saved.length >= 4)
    await shot(page, 'light-repaired-ids')
  } finally {
    await app.close()
  }
})
