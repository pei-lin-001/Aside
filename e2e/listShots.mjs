/**
 * Screenshots of the list rows and the two list heads, before/after a change.
 *
 * Not a pass/fail scenario: it opens each list, hovers one row and one menu
 * row, and captures the surface at rest and hovered in both themes. The images
 * are read by a person; what they exist to show is the hover fill's shape
 * against the card it sits in, and whether a row's status and its actions ever
 * occupy the same place.
 *
 *   ASIDE_E2E_OUT=out-e2e-ui ASIDE_SHOTS_DIR=/tmp/aside-e2e/shots/lists \
 *     node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON e2e/listShots.mjs
 *
 * Names: `<page>-<state>-<before|after>-<theme>.png`. The pass says which one it
 * is through ASIDE_SHOT_PASS, because the same script has to produce both halves
 * of a pair from the same seed; a `before` shot is only honest from the code
 * that was there before.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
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
} from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { frames, launchApp, settled } from './harness.mjs'

const OUT = process.env.ASIDE_SHOTS_DIR ?? '/tmp/aside-e2e/shots/lists'
const PASS = process.env.ASIDE_SHOT_PASS ?? 'after'
const SHOTS = '/tmp/aside-e2e/shots'

/**
 * A paper title long enough to be cut in the middle of the pane: the row has to
 * ellipsise instead of pushing its right-hand data off the sheet.
 */
const LONG_TITLE =
  'Advancing Image Super-resolution Techniques in Remote Sensing: A Comprehensive Survey of Learning-based Methods and Open Problems'

/** What MinerU writes for a real author row: every name carries its affiliation. */
const AUTHORS =
  'Yunliang Qi<sup>a,1</sup>, Meng Lou<sup>b,1</sup>, Yimin Liu<sup>a,∗</sup>, Lu Li<sup>a,∗</sup>, Zhen Yang<sup>a</sup>'

const PAPER_BASE = {
  title: '',
  authors: [],
  year: null,
  status: 'ready',
  projectIds: [],
  addedAt: 1000
}

async function boot(theme) {
  const app = await launchApp({
    label: `list-shots-${theme}`,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme }
      await writeSettings(userData, settings)

      const project = await makeFolder(folder, 'hs')
      // A second project with a folder of its own: two projects over one root
      // would list every manuscript twice, and the row's own folder is the
      // handle the shots use.
      const other = await makeFolder(folder, 'noble')
      // Both are written once: a second `writeProject` replaces the list.
      await writeProject(userData, [
        projectRow({ id: 'p1', name: 'HSISR', root: project }),
        projectRow({ id: 'p2', name: 'NOBLE', root: other })
      ])

      // Three manuscripts: the long title that must be cut, a plain one, and one
      // with no title at all.
      await writeManuscript(project, 'survey', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            {
              type: 'title',
              content: [
                {
                  type: 'text',
                  text: '面向遥感图像超分辨率重建的轻量化网络设计与实验验证研究——一个足够长的标题'
                }
              ]
            },
            { type: 'paragraph', content: [{ type: 'text', text: '正文。'.repeat(40) }] }
          ]
        }
      })
      await writeManuscript(project, 'plain', manuscript('未命名文稿', '正文'))
      await writeManuscript(project, 'short', manuscript('方法对比', '很短。'))

      // Conversations: enough rows for the rail, one of them recent.
      await writeSession(userData, makeSession({ id: 'conv-a', title: '柔焦与超分', projectId: 'p1' }))
      await writeSession(userData, makeSession({ id: 'conv-b', title: '带位移的 QR 迭代' }))
      await writeSession(userData, makeSession({ id: 'conv-c', title: '谱半径与迭代矩阵' }))

      // Notes: the notebook's list, one with a long title to be cut.
      const now = Date.now()
      await mkdir(join(userData, 'notes'), { recursive: true })
      for (const [index, note] of [
        { id: 'n1', title: '线性代数', text: '# 矩阵\n\n迹是特征值之和。' },
        {
          id: 'n2',
          title: '一个写得很长的标题，长到把一行撑满也不剩下多少空白用来放下时间',
          text: '正文第一行\n正文第二行'
        },
        { id: 'n3', title: '', text: '没有标题的一条。' }
      ].entries()) {
        await writeFile(
          join(userData, 'notes', `${note.id}.json`),
          JSON.stringify(
            {
              ...note,
              sessionId: 'conv-a',
              createdAt: now - index * 60_000,
              updatedAt: now - index * 60_000
            },
            null,
            2
          )
        )
      }

      // The library: a long title with marked-up authors and one untranslated
      // unit (the row's 1 段未译), a Chinese paper, and one still parsing.
      const pdf = tinyPdf('A fixture sentence.')
      const papers = [
        {
          ...PAPER_BASE,
          id: 'aaaaaaaaaaaaaaaa',
          title: LONG_TITLE,
          authors: [AUTHORS],
          year: 2024,
          failedUnits: 1,
          projectIds: ['p1'],
          addedAt: 5000
        },
        {
          ...PAPER_BASE,
          id: 'bbbbbbbbbbbbbbbb',
          title: '增量排版的代价模型',
          authors: ['张三<sup>1</sup>, 李 明<sup>2</sup>'],
          year: 2021,
          projectIds: ['p2'],
          addedAt: 4000
        },
        {
          ...PAPER_BASE,
          id: 'cccccccccccccccc',
          title: 'On the Conditioning of Eigenvalue Problems',
          authors: ['James Wilkinson<sup>a</sup>'],
          year: 1965,
          addedAt: 3000
        },
        {
          ...PAPER_BASE,
          id: 'dddddddddddddddd',
          title: '',
          fileName: '开题报告.pdf',
          status: 'parsing',
          progress: { stage: 'parse', done: 2, total: 7 },
          addedAt: 2000
        }
      ]
      for (const paper of papers) await writePaper(userData, paper, pdf)
      await writePaperIndex(userData, papers)
      return {}
    }
  })
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
  await frames(page, 3)
  return app
}

async function shot(app, page, name) {
  await mkdir(OUT, { recursive: true })
  await frames(page, 3)
  const path = join(OUT, `${name}-${PASS}-${app.__theme}.png`)
  await page.screenshot({ path, animations: 'allow' })
  console.log(path)
}

/** Away from every row, so a hover fill cannot linger into the next frame. */
async function rest(page) {
  await page.mouse.move(4, 700)
  await frames(page, 3)
}

/** The box and radius of a row and of the card it sits in: the fill has to be concentric. */
async function geometry(page, rowSelector, cardSelector) {
  return page.evaluate(
    ([rowSel, cardSel]) => {
      const read = (selector) => {
        const el = document.querySelector(selector)
        if (!el) return null
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return {
          top: Math.round(box.top * 10) / 10,
          bottom: Math.round(box.bottom * 10) / 10,
          left: Math.round(box.left * 10) / 10,
          right: Math.round(box.right * 10) / 10,
          radius: style.borderTopLeftRadius,
          background: style.backgroundColor,
          opacity: style.opacity
        }
      }
      return { row: read(rowSel), card: read(cardSel) }
    },
    [rowSelector, cardSelector]
  )
}

for (const theme of ['light', 'dark']) {
  const app = await boot(theme)
  app.__theme = theme
  const { page } = app
  try {
    // --- 论文库 -----------------------------------------------------------
    await page.locator('.rail-entry[aria-label="论文库"]').click({ timeout: 10000 })
    await page.waitForSelector('.library-row', { timeout: 10000 })
    await rest(page)
    await shot(app, page, 'library-rest')
    // The row with debt: its status and its actions share the right end.
    await page.locator('.library-row[data-paper-id="aaaaaaaaaaaaaaaa"] .library-main').hover()
    await frames(page, 3)
    await shot(app, page, 'library-hover')
    console.log(
      'library row/card ' +
        JSON.stringify(await geometry(page, '.library-row', '.library-sheet'))
    )
    await rest(page)

    // The 所属项目 menu, whose rows are buttons that fill on hover. The row is
    // hovered first, as a reader does: its actions are only pressable while the
    // row is looked at, so a click without the hover is a blind click.
    await page.locator('.library-row[data-paper-id="bbbbbbbbbbbbbbbb"]').hover()
    await page
      .locator('.library-row[data-paper-id="bbbbbbbbbbbbbbbb"] .library-act[aria-label="所属项目"]')
      .click({ timeout: 5000 })
    await page.waitForSelector('.library-menu', { timeout: 5000 })
    await page.locator('.library-menu-row').first().hover()
    await frames(page, 3)
    await shot(app, page, 'library-menu-hover')
    console.log(
      'library menu row/card ' +
        JSON.stringify(await geometry(page, '.library-menu-row', '.library-menu'))
    )
    await page.keyboard.press('Escape')
    await rest(page)

    // --- 文稿 -------------------------------------------------------------
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await rest(page)
    await shot(app, page, 'manuscripts-rest')
    await page
      .locator('.manuscript-row[data-manuscript-folder="survey"] .library-main')
      .hover()
    await frames(page, 3)
    await shot(app, page, 'manuscripts-hover')
    console.log(
      'manuscript row/card ' +
        JSON.stringify(await geometry(page, '.manuscript-row', '.library-sheet'))
    )
    // The two head buttons, side by side at rest and with the quiet one hovered.
    await rest(page)
    await shot(app, page, 'manuscripts-head')
    console.log(
      'head ' +
        JSON.stringify(
          await page.evaluate(() => {
            const box = (sel) => {
              const el = document.querySelector(sel)
              if (!el) return null
              const r = el.getBoundingClientRect()
              const s = getComputedStyle(el)
              return {
                x: Math.round(r.x * 10) / 10,
                right: Math.round(r.right * 10) / 10,
                top: Math.round(r.top * 10) / 10,
                bottom: Math.round(r.bottom * 10) / 10,
                h: Math.round(r.height * 10) / 10,
                pad: s.padding,
                radius: s.borderTopLeftRadius,
                gap: s.columnGap
              }
            }
            // The ink's own left edge: the first letter of a label inside a button.
            const ink = (sel) => {
              const el = document.querySelector(sel)
              if (!el) return null
              const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
              let node = walker.nextNode()
              while (node && !node.textContent.trim()) node = walker.nextNode()
              if (!node) return null
              const range = document.createRange()
              range.selectNodeContents(node)
              const r = range.getBoundingClientRect()
              return { x: Math.round(r.x * 10) / 10, top: Math.round(r.top * 10) / 10 }
            }
            return {
              title: box('.library-title'),
              titleInk: ink('.library-title'),
              count: box('.library-count'),
              newBtn: box('.library-import'),
              newInk: ink('.library-import'),
              importBtn: box('.manuscript-import-button'),
              importInk: ink('.manuscript-import-button'),
              filterOn: box('.library-filter button.is-on'),
              filterOnInk: ink('.library-filter button.is-on'),
              filterOffInk: ink('.library-filter button:nth-child(2)'),
              rowText: box('.manuscript-row .library-paper-title')
            }
          })
        )
    )
    await page.locator('.manuscript-import-button').hover()
    await frames(page, 3)
    await shot(app, page, 'manuscripts-head-hover')
    await rest(page)

    // The manuscript's own head: 历史 and 导出, and the export menu's rows.
    await page
      .locator('.manuscript-row[data-manuscript-folder="survey"] .library-main')
      .click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 20000 })
    await rest(page)
    await shot(app, page, 'manuscript-head')
    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.locator('.manuscript-export-menu .library-menu-row').first().hover()
    await frames(page, 3)
    await shot(app, page, 'export-menu-hover')
    await page.keyboard.press('Escape')
    await rest(page)

    // 历史: the version panel, whose rows fill on hover too.
    await page.locator('.manuscript-history').click({ timeout: 5000 })
    await page.waitForSelector('.history-panel', { timeout: 5000 })
    const hasRow = await page.evaluate(() =>
      Boolean(document.querySelector('.history-panel .history-row'))
    )
    if (hasRow) {
      await page.locator('.history-row').first().hover()
      await frames(page, 3)
      await shot(app, page, 'history-hover')
    }
    await page.keyboard.press('Escape')
    await rest(page)
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })

    // --- 笔记 -------------------------------------------------------------
    // The rail has no 笔记 entry; the launcher above the composer is its door.
    await page.locator('.note-launch').click({ timeout: 10000 })
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.waitForSelector('.note-row', { timeout: 5000 })
    await rest(page)
    await shot(app, page, 'notes-rest')
    await page.locator('.note-row').first().hover()
    await frames(page, 3)
    await shot(app, page, 'notes-hover')
    console.log(
      'note row/card ' + JSON.stringify(await geometry(page, '.note-row', '.note-panel'))
    )
    await rest(page)
    await page.keyboard.press('Escape')
    await frames(page, 3)

    // --- 侧栏: 对话 / 项目 ------------------------------------------------
    await rest(page)
    await shot(app, page, 'rail-rest')
    await page.locator('.rail-item[data-session-id="conv-a"]').hover()
    await frames(page, 3)
    await shot(app, page, 'rail-hover')
    await page.locator('.rail-project-row').first().hover()
    await frames(page, 3)
    await shot(app, page, 'rail-project-hover')
    await rest(page)

    // --- 引用文献: the picker's rows, and its search field ------------------
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page
      .locator('.manuscript-row[data-manuscript-folder="survey"] .library-main')
      .click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 20000 })
    // The paragraph is enough to put the caret in the page; the toolbar's 插入
    // menu keeps 引用文献 as a row whatever the block under the caret.
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    const insertButton = '.we-bar-button[aria-label="插入"]'
    const onRow = await page.evaluate(
      (selector) => Boolean(document.querySelector(selector)?.offsetParent),
      insertButton
    )
    if (onRow) {
      await page.locator(insertButton).click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
      await page.locator('[data-insert="cite"]').click({ timeout: 5000 })
    } else {
      await page.locator('.we-bar-more button').click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
      await page.locator('.we-menu-more .we-menu-item', { hasText: '引用文献' }).click({ timeout: 5000 })
    }
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await rest(page)
    await shot(app, page, 'reference-picker-rest')
    await page.locator('.reference-sheet .reference-row').first().hover()
    await frames(page, 3)
    await shot(app, page, 'reference-picker-hover')
    console.log(
      'reference row/card ' +
        JSON.stringify(await geometry(page, '.reference-row', '.reference-sheet'))
    )
    await page.keyboard.press('Escape')
    await rest(page)

    // --- 选择器: the preset menu in the composer ---------------------------
    // Back to the list, then to a conversation: the composer lives in the
    // middle column only when a conversation is what is open. The rail row
    // itself is the door (`.rail-open` is the button inside it).
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page
      .locator('.rail-item[data-session-id="conv-b"] .rail-open')
      .click({ timeout: 10000 })
    await page.waitForSelector('.composer textarea.composer-input', { timeout: 20000 })
    // The column fades in when the list becomes a conversation; a press aimed
    // at a control still moving lands somewhere else.
    await settled(page, 5000)
    await frames(page, 4)
    const selectButton = page.locator('.composer .select-button').first()
    if (await selectButton.count()) {
      await selectButton.click({ timeout: 10000 })
      await page.waitForSelector('.select-pop', { timeout: 5000 })
      await page.locator('.select-option').nth(1).hover()
      await frames(page, 3)
      await shot(app, page, 'select-menu-hover')
      console.log(
        'select row/card ' +
          JSON.stringify(await geometry(page, '.select-option', '.select-pop'))
      )
      await page.keyboard.press('Escape')
    } else {
      // Not a silent skip: a reader looking for the shot has to be told it is
      // not there, and why.
      console.log(
        'select-menu-hover: 没有截到 —— 这一页的主栏里没有输入框（列表视图没有 composer），' +
          'Select 的选中行由 `--accent-wash` 实色填在 4px 内距的菜单里，不进对比图'
      )
    }
  } catch (error) {
    await mkdir(SHOTS, { recursive: true })
    await page
      .screenshot({ path: join(SHOTS, `list-shots-${theme}-${PASS}-fail.png`), animations: 'allow' })
      .catch(() => undefined)
    console.log(app.consoleLines.join('\n'))
    throw error
  } finally {
    await app.close()
  }
}
