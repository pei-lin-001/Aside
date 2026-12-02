/**
 * Screenshots for the writing surfaces: the manuscript list, the manuscript
 * view in both themes, the export menu and the reference picker.
 *
 * Not a pass/fail scenario: it drives each surface and captures it settled, in
 * the light theme and in the dark one, then leaves the images for a person to
 * read.
 *
 *   ASIDE_E2E_OUT=out-e2e-shell node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     e2e/writingShots.mjs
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
import { frames, launchApp } from './harness.mjs'

const SHOTS = '/tmp/aside-e2e/shots'

/**
 * One toolbar action by name, whether the button is on the row or folded into
 * 更多 — at a narrow window the last group moves into the menu, and a shot that
 * clicks a hidden button hangs until its timeout instead of failing honestly.
 */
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
const KEEP = join(SHOTS, 'writing')

const PROPOSAL = {
  schemaVersion: 1,
  doc: {
    type: 'doc',
    attrs: { lang: 'zh', headingNumbering: true },
    content: [
      { type: 'title', content: [{ type: 'text', text: '面向长文档的增量排版方法研究' }] },
      { type: 'toc' },
      {
        type: 'heading',
        attrs: { level: 1, id: 'h0', numbered: false },
        content: [{ type: 'text', text: '摘要' }]
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '本文研究面向长文档的增量排版方法，把一次改动的重新排版开销限制在它影响的范围内。' }]
      },
      { type: 'heading', attrs: { level: 1, id: 'h1' }, content: [{ type: 'text', text: '研究背景与意义' }] },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '长文档的排版长期依赖人工逐段调整，费时且容易前后不一致。增量排版把一次改动限制在它影响到的范围内，使重新排版的开销与改动的规模相关，而不是与文档长度相关。'
          }
        ]
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: '本文先给出增量排版的代价模型，再在真实学位论文上测量这一模型，最后讨论它与批处理排版的分工。'
          }
        ]
      },
      { type: 'heading', attrs: { level: 2, id: 'h2' }, content: [{ type: 'text', text: '国内外研究现状' }] },
      {
        type: 'bullet_list',
        content: [
          { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: '批处理排版：每次重新生成整份文档。' }] }] },
          { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: '增量排版：只重排受影响的块。' }] }] }
        ]
      }
    ]
  }
}

async function boot(label, theme) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, '开题报告', PROPOSAL)
      await writeManuscript(project, '方法对比', manuscript('相关工作与本文方法的对比', '正文'))
      await writeManuscript(project, '未命名文稿 3', manuscript('', '正文'))
      await writePaper(
        userData,
        { id: 'aaaaaaaaaaaaaaaa', title: 'A Small Fixture Paper', authors: ['Ada Lovelace', 'Alan Turing'], year: 1998 },
        tinyPdf('A fixture sentence.')
      )
      await writePaper(
        userData,
        { id: 'bbbbbbbbbbbbbbbb', title: '增量排版的代价模型', authors: ['张三'], year: 2021 },
        tinyPdf('Another fixture sentence.')
      )
      await writePaperIndex(userData, [
        { id: 'aaaaaaaaaaaaaaaa', title: 'A Small Fixture Paper', authors: ['Ada Lovelace', 'Alan Turing'], year: 1998, status: 'ready', projectIds: [], addedAt: 2 },
        { id: 'bbbbbbbbbbbbbbbb', title: '增量排版的代价模型', authors: ['张三'], year: 2021, status: 'ready', projectIds: [], addedAt: 1 }
      ])
    }
  })
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForTimeout(500)
  return app
}

async function shot(app, name) {
  await mkdir(KEEP, { recursive: true })
  await frames(app.page, 3)
  const path = join(KEEP, `${name}.png`)
  await app.page.screenshot({ path })
  console.log(path)
  return path
}

async function run(theme) {
  const app = await boot(`writing-shots-${theme}`, theme)
  const { page } = app
  try {
    const entry = page.locator('.rail-entry[aria-label="文稿"]')

    // The list.
    await entry.click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page.waitForTimeout(400)
    await shot(app, `manuscripts-${theme}`)

    // A brand-new manuscript: the empty title line with its 标题 placeholder.
    await page.locator('.library-import').click({ timeout: 10000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.waitForTimeout(500)
    await shot(app, `manuscript-new-${theme}`)
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    // The new one is first in the list now; the proposal is still there.
    await page.waitForTimeout(300)
    await shot(app, `manuscripts-after-new-${theme}`)

    // One manuscript open.
    await page
      .locator('.manuscript-row[data-manuscript-folder="开题报告"] .library-main')
      .click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 20000 })
    await page.waitForTimeout(600)
    await shot(app, `manuscript-${theme}`)

    // The export menu, over that view.
    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page.waitForTimeout(400)
    await shot(app, `export-menu-${theme}`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)

    // The style menu, on the abstract heading: 编号 shown ticked off.
    await page.locator('.we-prose h2').first().click({ timeout: 5000 })
    await page.locator('.we-bar-style-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu:not(.we-menu-more):not([hidden])', { timeout: 5000 })
    await page.waitForTimeout(300)
    await shot(app, `style-menu-${theme}`)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)

    // The reference picker.
    await barAction(page, '引用文献')
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await page.waitForTimeout(500)
    await shot(app, `reference-picker-${theme}`)
  } finally {
    await app.close()
  }
}

await run('light')
await run('dark')
