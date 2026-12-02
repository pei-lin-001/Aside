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
import { frames, launchApp, settle } from './harness.mjs'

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
/** The `.docx` fixtures, for the list's import and its failure row. */
const SPIKE = join(new URL('..', import.meta.url).pathname, 'experiments', 'docx-spike', 'fixtures')
/**
 * Where the images land. The standing folder by default; a pass names its own
 * (`ASIDE_SHOTS_DIR=/tmp/aside-e2e/shots/ui/before`) so a before/after pair sits
 * side by side instead of overwriting the previous state.
 */
const OUT = process.env.ASIDE_SHOTS_DIR ?? KEEP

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

async function boot(label, theme, { unready = false } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme }
      // A provider that takes a key and has none: the row's 「未填 Key」 state.
      // Nothing is sent to it — the address is only read for the state line.
      settings.providers.push({
        id: 'cloud',
        name: 'DeepSeek',
        kind: 'openai',
        baseURL: 'https://api.deepseek.com'
      })
      if (unready) {
        // A preset that names a provider the file no longer has: the composer's
        // 未配置模型 and its one door.
        settings.presets = [
          {
            id: 'main',
            name: '主思考',
            providerId: 'gone',
            model: 'e2e-model',
            temperature: 0,
            contextLimit: 0,
            thinking: ''
          }
        ]
        settings.mainPresetId = 'main'
        settings.branchPresetId = 'main'
      }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, '开题报告', PROPOSAL)
      await writeManuscript(project, '方法对比', manuscript('相关工作与本文方法的对比', '正文'))
      await writeManuscript(project, '未命名文稿 3', manuscript('', '正文'))
      // No title node at all: the document that still needs 文稿标题 in the style
      // menu, and the state the reader meets it in.
      await writeManuscript(project, '无标题文稿', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '这一段可以升成文稿标题。' }]
            }
          ]
        }
      })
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
  await settle(page)
  return app
}

async function shot(app, name) {
  await mkdir(OUT, { recursive: true })
  await frames(app.page, 3)
  const path = join(OUT, `${name}.png`)
  // `allow` so a loop (the rewrite spinner) is caught mid-turn: `disabled` would
  // jump it to its initial frame and a still ring reads as no work at all.
  await app.page.screenshot({ path, animations: 'allow' })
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
    await settle(page)
    await shot(app, `manuscripts-${theme}`)

    // A brand-new manuscript: the empty title line with its 标题 placeholder.
    await page.locator('.library-import').click({ timeout: 10000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await settle(page)
    await shot(app, `manuscript-new-${theme}`)
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    // The new one is first in the list now; the proposal is still there.
    await settle(page)
    await shot(app, `manuscripts-after-new-${theme}`)

    // One manuscript open.
    await page
      .locator('.manuscript-row[data-manuscript-folder="开题报告"] .library-main')
      .click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 20000 })
    await settle(page)
    await shot(app, `manuscript-${theme}`)

    // The export menu, over that view.
    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await settle(page)
    await shot(app, `export-menu-${theme}`)
    await page.keyboard.press('Escape')
    await settle(page)

    // The style menu, on the abstract heading: 编号 shown ticked off.
    await page.locator('.we-prose h2').first().click({ timeout: 5000 })
    await page.locator('.we-bar-style-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu:not(.we-menu-more):not([hidden])', { timeout: 5000 })
    await settle(page)
    await shot(app, `style-menu-${theme}`)
    await page.keyboard.press('Escape')
    await settle(page)

    // The reference picker.
    await barAction(page, '引用文献')
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await settle(page)
    await shot(app, `reference-picker-${theme}`)
  } finally {
    await app.close()
  }
}

// --- the polish pass ------------------------------------------------------
//
// The surfaces added in the last few days, shot one by one at the three widths
// where their layout changes: the list's import (button, drop, the row being
// read, the row that failed), the manuscript's title / toc / numbering and its
// toolbar and menus, the selection chips and every state 改写 reports, the
// version history and its comparison, and the composer's two narrow/blocked
// states plus the settings page's missing key.

/** One width; the app re-clamps its columns, so the shot waits for the frame. */
async function atWidth(app, width) {
  await app.page.setViewportSize({ width, height: 900 })
  await app.page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 10000 })
  await frames(app.page, 3)
  await settle(app.page)
}

/** A real drag over one paragraph, which is what asks for the selection chips. */
async function selectParagraph(page, index) {
  const paragraph = page.locator('.we-page p').nth(index)
  await paragraph.scrollIntoViewIfNeeded()
  const box = await paragraph.boundingBox()
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.03, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.62, y, { steps: 12 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
  await settle(page)
}

/** A drag carrying a real .docx, so the list lights up as it does for Finder. */
async function dragDraft(page) {
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'e2e-drop-input'
    input.style.position = 'fixed'
    input.style.left = '-9999px'
    document.body.append(input)
  })
  await page.setInputFiles('#e2e-drop-input', join(SPIKE, 'tracked.docx'))
  await page.evaluate(() => {
    const input = document.querySelector('#e2e-drop-input')
    const transfer = new DataTransfer()
    transfer.items.add(input.files[0])
    document
      .querySelector('.library-scroll')
      .dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer })
      )
  })
  await page.waitForSelector('.library-scroll.is-dropping', { timeout: 5000 })
  await settle(page)
}

async function clearDrag(page) {
  await page.evaluate(() => {
    document
      .querySelector('.library-scroll')
      ?.dispatchEvent(new DragEvent('dragleave', { bubbles: true }))
    document.querySelector('#e2e-drop-input')?.remove()
  })
  await settle(page)
}

/**
 * The failed-import row, once it has stopped arriving, without `settle`.
 *
 * `settle` cannot be used here: a failed import keeps its placeholder in the
 * store, and `settle` counts a placeholder as an import still running, so it
 * would wait out its whole timeout on a screen that is doing nothing. What is
 * left to wait for is the row's own entrance — the reason line makes it taller,
 * and the row grows inside a wrapper whose `row-in` animation is the growth.
 * That animation is the condition: no finite animation still running on the
 * wrapper (the spinner inside is infinite, and belongs to a running import
 * that is by definition not this state), then two frames so the last one lands.
 */
async function failedRowSettled(page, selector, timeout = 5000) {
  await page.waitForFunction(
    (sel) =>
      new Promise((resolve) => {
        const at = performance.now()
        const done = () => {
          const node = document.querySelector(sel)
          if (!node) return true
          const wrap = node.parentElement ?? node
          return !wrap.getAnimations({ subtree: true }).some((animation) => {
            const timing = animation.effect?.getComputedTiming()
            return Boolean(timing) && timing.endTime !== Infinity && animation.playState === 'running'
          })
        }
        let frames = 0
        const tick = () => {
          if (done()) frames += 1
          else frames = 0
          if (frames >= 2) return resolve(true)
          if (performance.now() - at > 4600) return resolve(false)
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    selector,
    { timeout, polling: 'raf' }
  )
}

/** A close-up: the element plus a 16px surround, for the detail a spec argues about. */
async function clipShot(app, name, selector) {
  const box = await app.page.locator(selector).first().boundingBox()
  if (!box) return
  const size = await app.page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
  const x = Math.max(0, box.x - 16)
  const y = Math.max(0, box.y - 16)
  await mkdir(OUT, { recursive: true })
  const path = join(OUT, `${name}.png`)
  await app.page
    .screenshot({
      path,
      animations: 'allow',
      clip: {
        x,
        y,
        width: Math.min(size.w - x, box.width + 32),
        height: Math.min(size.h - y, box.height + 32)
      }
    })
    .catch(() => undefined)
  console.log(`${path} (crop)`)
}

/** Immediately, without letting frames pass: some rows exist for a moment. */
async function instantShot(app, name) {
  await mkdir(OUT, { recursive: true })
  const path = join(OUT, `${name}.png`)
  await app.page.screenshot({ path, animations: 'allow' }).catch(() => undefined)
  console.log(`${path} (instant)`)
}

async function polish(theme) {
  const app = await boot(`writing-polish-${theme}`, theme)
  const { page } = app
  try {
    await atWidth(app, 1280)

    // The list: the two ways in, a drop, a draft being read, a broken one.
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await settle(page)
    await shot(app, `ui-list-${theme}`)
    await atWidth(app, 900)
    await shot(app, `ui-list-900-${theme}`)
    await atWidth(app, 1728)
    await shot(app, `ui-list-1728-${theme}`)
    await atWidth(app, 1280)
    await dragDraft(page)
    await shot(app, `ui-list-drop-${theme}`)
    await clearDrag(page)

    await page.evaluate(
      (file) => window.api.e2e.dialog({ paths: [file] }),
      join(SPIKE, 'tracked.docx')
    )
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-importing', { timeout: 5000 })
    await instantShot(app, `ui-importing-${theme}`)
    await page.waitForSelector('.we-prose', { timeout: 60000 })
    await settle(page)
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await settle(page)

    const broken = join(app.folder, 'broken.docx')
    await writeFile(broken, Buffer.from('PK\u0003\u0004not really a zip'))
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), broken)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-importing[data-import-state="failed"]', {
      timeout: 20000
    })
    // The row's second line is the reason, and it arrives with the failure:
    // waiting on it is waiting on the state the picture is about.
    await page.waitForFunction(
      () => (document.querySelector('.manuscript-importing-reason')?.textContent ?? '').trim() !== '',
      undefined,
      { timeout: 5000 }
    )
    await failedRowSettled(page, '.manuscript-importing')
    await shot(app, `ui-import-error-${theme}`)
    await clipShot(app, `ui-import-error-row-${theme}`, '.manuscript-importing')
    await page.locator('.manuscript-importing .library-act').click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.manuscript-importing'), undefined, {
      timeout: 5000
    })

    // One manuscript: title, toc, numbering. Three widths, because the head,
    // the toolbar and the sheet edge all answer to them.
    await page
      .locator('.manuscript-row[data-manuscript-folder="开题报告"] .library-main')
      .click({ timeout: 10000 })
    await page.waitForSelector('.we-page', { timeout: 20000 })
    await settle(page)
    await shot(app, `ui-manuscript-${theme}`)

    await atWidth(app, 900)
    await page.locator('.we-prose h2').nth(1).click({ timeout: 5000 })
    await settle(page)
    await shot(app, `ui-manuscript-900-${theme}`)
    if (
      await page.evaluate(() => !document.querySelector('.we-bar-more')?.hasAttribute('hidden'))
    ) {
      await page.locator('.we-bar-more button').click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
      await settle(page)
      await shot(app, `ui-more-menu-${theme}`)
      await page.keyboard.press('Escape')
      await settle(page)
    }

    await atWidth(app, 1728)
    await shot(app, `ui-manuscript-1728-${theme}`)

    // The style menu, on the unnumbered 摘要 heading, and on the title.
    await atWidth(app, 1280)
    await page.locator('.we-prose h2').first().click({ timeout: 5000 })
    await page.locator('.we-bar-style-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-style:not([hidden])', { timeout: 5000 })
    await settle(page)
    await shot(app, `ui-style-menu-${theme}`)
    await clipShot(app, `ui-style-menu-crop-${theme}`, '.we-menu-style')
    await page.keyboard.press('Escape')
    await settle(page)
    await page.locator('.we-prose h1').first().click({ timeout: 5000 })
    await page.locator('.we-bar-style-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-style:not([hidden])', { timeout: 5000 })
    await settle(page)
    await clipShot(app, `ui-style-menu-title-${theme}`, '.we-menu-style')
    await page.keyboard.press('Escape')
    await settle(page)

    // A document with no title node: 文稿标题 is offered on its first paragraph.
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page
      .locator('.manuscript-row[data-manuscript-folder="无标题文稿"] .library-main')
      .click({ timeout: 10000 })
    await page.waitForSelector('.we-page p', { timeout: 10000 })
    await settle(page)
    await page.locator('.we-page p').first().click({ timeout: 5000 })
    await page.locator('.we-bar-style-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-style:not([hidden])', { timeout: 5000 })
    await settle(page)
    await clipShot(app, `ui-style-menu-notitle-${theme}`, '.we-menu-style')
    await page.keyboard.press('Escape')
    await settle(page)

    // Back to the proposal for the rest.
    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    await page
      .locator('.manuscript-row[data-manuscript-folder="开题报告"] .library-main')
      .click({ timeout: 10000 })
    await page.waitForSelector('.we-page p', { timeout: 15000 })
    await settle(page)

    // The selection chips, the request row over them, at two widths.
    await selectParagraph(page, 2)
    await shot(app, `ui-selection-${theme}`)
    await clipShot(app, `ui-selection-crop-${theme}`, '.pick-acts')
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click({
      timeout: 5000
    })
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await settle(page)
    await shot(app, `ui-rewrite-bar-${theme}`)
    await clipShot(app, `ui-rewrite-bar-crop-${theme}`, '.rewrite-bar')
    await atWidth(app, 900)
    await shot(app, `ui-rewrite-bar-900-${theme}`)
    await atWidth(app, 1280)
    await page.keyboard.press('Escape')
    await settle(page)

    // A rewrite that fails: the reason at the passage, with 重试.
    app.fake.plan({ error: { status: 500, body: '{"error":{"message":"boom"}}' } })
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click({
      timeout: 5000
    })
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await page.locator('.rewrite-preset', { hasText: '精简' }).click({ timeout: 5000 })
    await page.waitForSelector('.rewrite-state.is-failed', { timeout: 15000 })
    await settle(page)
    await shot(app, `ui-rewrite-failed-${theme}`)
    await clipShot(app, `ui-rewrite-failed-crop-${theme}`, '.rewrite-status-row')
    await page.keyboard.press('Escape')
    await settle(page)

    // A rewrite while it runs, then what it landed.
    app.fake.plan({
      text: '本文先给出增量排版的代价模型，再在真实学位论文上测量，最后讨论它与批处理排版的分工。',
      chunks: 40,
      delay: 90
    })
    await selectParagraph(page, 2)
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click({
      timeout: 5000
    })
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await page.locator('.rewrite-preset', { hasText: '润色' }).click({ timeout: 5000 })
    await page.waitForSelector('.rewrite-run', { timeout: 5000 })
    // time-is-the-subject: 取样改写跑到一半的那一帧；页面这时候本来就不静止（请求在飞、
    // 转圈在转），等静止就是等改写结束，拍到的是结果而不是「正在改写」。
    await page.waitForTimeout(400)
    await shot(app, `ui-rewrite-running-${theme}`)
    await page.waitForFunction(() => !document.querySelector('.rewrite-run'), undefined, {
      timeout: 25000
    })
    await settle(page)
    await shot(app, `ui-suggestions-${theme}`)
    await clipShot(app, `ui-suggestions-crop-${theme}`, '.rewrite-state')

    // The export menu, with the count of unaccepted suggestions.
    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await settle(page)
    await shot(app, `ui-export-pending-${theme}`)
    await page.keyboard.press('Escape')
    await settle(page)

    // The history panel and the comparison it opens.
    await page.locator('.manuscript-history').click({ timeout: 5000 })
    await page.waitForSelector('.history-panel', { timeout: 5000 })
    await settle(page)
    await shot(app, `ui-history-${theme}`)
    if ((await page.locator('.history-row').count()) > 0) {
      await page.locator('.history-row').first().click({ timeout: 5000 })
      await page.waitForSelector('.history-compare', { timeout: 10000 })
      await settle(page)
      await shot(app, `ui-history-compare-${theme}`)
      await clipShot(app, `ui-history-compare-bar-${theme}`, '.history-compare-bar')
      await page.locator('.history-back').click({ timeout: 5000 })
      await settle(page)
    }

    // The composer, at the column's own width and narrow enough that the three
    // pickers drop their words. A second launch: this one's middle column is a
    // manuscript, and the rail keeps the list open beside a conversation.
  } finally {
    await app.close()
  }
}

/**
 * The numbers the spec argues with: where each edge really is, at 1280.
 * Printed, not asserted — this is evidence; the assertions come with the fix.
 */
async function measure(theme) {
  const app = await boot(`writing-measure-${theme}`, theme)
  const { page } = app
  try {
    await atWidth(app, 1280)
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 10000 })
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    console.log(
      'LIST',
      JSON.stringify(
        await page.evaluate(() => {
          const one = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return null
            const b = el.getBoundingClientRect()
            return { x: Math.round(b.x), y: Math.round(b.y), right: Math.round(b.right), w: Math.round(b.width), h: Math.round(b.height) }
          }
          return {
            title: one('.library-title'),
            count: one('.library-count'),
            newButton: one('.library-import'),
            importButton: one('.manuscript-import-button'),
            filter: one('.library-filter'),
            sheet: one('.library-sheet'),
            row: one('.manuscript-row')
          }
        }),
        null,
        1
      )
    )
    await page
      .locator('.manuscript-row[data-manuscript-folder="开题报告"] .library-main')
      .click({ timeout: 10000 })
    await page.waitForSelector('.we-page', { timeout: 15000 })
    await settle(page)
    console.log(
      'MANUSCRIPT',
      JSON.stringify(
        await page.evaluate(() => {
          const one = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return null
            const b = el.getBoundingClientRect()
            const cs = getComputedStyle(el)
            return {
              x: Math.round(b.x),
              right: Math.round(b.right),
              y: Math.round(b.y),
              w: Math.round(b.width),
              h: Math.round(b.height),
              radius: cs.borderRadius
            }
          }
          return {
            paper: one('.we-page'),
            prose: one('.we-prose'),
            pageTitle: one('.we-prose h1'),
            toc: one('.we-toc'),
            scroll: one('.we-scroll'),
            sheet: one('.we-sheet'),
            bar: one('.we-bar'),
            barStyle: one('.we-bar-style-button'),
            headRow: one('.manuscript-head-row'),
            headTitle: one('.manuscript-head-title'),
            headExport: one('.manuscript-export'),
            tokens: Object.fromEntries(
              ['--sheet-w', '--sheet-pad', '--page-pad', '--r-xs', '--r-sm', '--r-md', '--r-lg', '--r-xl', '--ctl', '--ctl-sm']
                .map((name) => [
                  name,
                  getComputedStyle(document.documentElement).getPropertyValue(name).trim()
                ])
            ),
            sheetPad: (() => {
              const page = document.querySelector('.we-page')
              return page ? getComputedStyle(page).getPropertyValue('--sheet-pad').trim() : ''
            })(),
            pagePad: (() => {
              const sheet = document.querySelector('.we-sheet')
              return sheet ? getComputedStyle(sheet).paddingLeft : ''
            })()
          }
        }),
        null,
        1
      )
    )

    // The chips and the request row, over the same paragraph.
    await page.locator('.we-prose p').nth(2).scrollIntoViewIfNeeded()
    const box = await page.locator('.we-prose p').nth(2).boundingBox()
    await page.mouse.move(box.x + box.width * 0.03, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 10 })
    await page.mouse.up()
    await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
    console.log(
      'CHIPS',
      JSON.stringify(
        await page.evaluate(() => {
          const one = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return null
            const b = el.getBoundingClientRect()
            const cs = getComputedStyle(el)
            return {
              x: Math.round(b.x),
              y: Math.round(b.y),
              right: Math.round(b.right),
              bottom: Math.round(b.bottom),
              w: Math.round(b.width),
              h: Math.round(b.height),
              radius: cs.borderRadius,
              background: cs.backgroundColor
            }
          }
          const sel = window.getSelection()
          const range = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null
          return {
            selection: range && {
              x: Math.round(range.x),
              y: Math.round(range.y),
              bottom: Math.round(range.bottom),
              right: Math.round(range.right)
            },
            acts: one('.pick-acts'),
            rewrite: one('.pick-acts .quote-pick'),
            ask: one('.pick-acts .fork-pick:not(.quote-pick)')
          }
        }),
        null,
        1
      )
    )
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click({ timeout: 5000 })
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    await settle(page)
    console.log(
      'REWRITE',
      JSON.stringify(
        await page.evaluate(() => {
          const one = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return null
            const b = el.getBoundingClientRect()
            const cs = getComputedStyle(el)
            return {
              x: Math.round(b.x),
              y: Math.round(b.y),
              right: Math.round(b.right),
              bottom: Math.round(b.bottom),
              w: Math.round(b.width),
              h: Math.round(b.height),
              radius: cs.borderRadius,
              shadow: cs.boxShadow,
              background: cs.backgroundColor
            }
          }
          const input = document.querySelector('.rewrite-input')
          const focused = input && getComputedStyle(input)
          return {
            bar: one('.rewrite-bar'),
            input: one('.rewrite-input'),
            inputOutline: focused && {
              width: focused.outlineWidth,
              style: focused.outlineStyle,
              color: focused.outlineColor,
              offset: focused.outlineOffset
            },
            preset: one('.rewrite-preset'),
            paper: one('.we-page')
          }
        }),
        null,
        1
      )
    )
    await page.keyboard.press('Escape')
    await settle(page)

    // The toolbar at a narrow pane: what is on the row, and where.
    await atWidth(app, 900)
    await page.locator('.we-prose h2').nth(1).click({ timeout: 5000 })
    await settle(page)
    console.log(
      'TOOLBAR',
      JSON.stringify(
        await page.evaluate(() => {
          const bar = document.querySelector('.we-bar')
          const children = [...(bar?.children ?? [])].map((el) => {
            const b = el.getBoundingClientRect()
            return {
              tag: el.tagName.toLowerCase(),
              cls: el.className,
              x: Math.round(b.x),
              right: Math.round(b.right),
              w: Math.round(b.width),
              hidden: el.hasAttribute('hidden'),
              display: getComputedStyle(el).display
            }
          })
          const one = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return null
            const b = el.getBoundingClientRect()
            const cs = getComputedStyle(el)
            return {
              x: Math.round(b.x),
              right: Math.round(b.right),
              w: Math.round(b.width),
              overflow: cs.overflow,
              container: cs.containerType
            }
          }
          return {
            window: window.innerWidth,
            page: one('.we'),
            scroll: one('.we-scroll'),
            sheet: one('.we-sheet'),
            paper: one('.we-page'),
            margin: one('.margin'),
            head: one('.manuscript-head-row'),
            title: one('.manuscript-head-title'),
            bar: bar && Math.round(bar.getBoundingClientRect().width),
            children
          }
        }),
        null,
        1
      )
    )
    await atWidth(app, 1280)

    // The history panel and the comparison bar.
    await page.locator('.we-page p').last().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.type('。')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 10000 }
    )
    await page.locator('.manuscript-history').click({ timeout: 5000 })
    await page.waitForSelector('.history-panel', { timeout: 5000 })
    await settle(page)
    console.log(
      'HISTORY',
      JSON.stringify(
        await page.evaluate(() => {
          const one = (selector) => {
            const el = document.querySelector(selector)
            if (!el) return null
            const b = el.getBoundingClientRect()
            const cs = getComputedStyle(el)
            return {
              x: Math.round(b.x),
              y: Math.round(b.y),
              right: Math.round(b.right),
              bottom: Math.round(b.bottom),
              w: Math.round(b.width),
              h: Math.round(b.height),
              radius: cs.borderRadius,
              border: cs.borderTopWidth + ' ' + cs.borderTopColor,
              shadow: cs.boxShadow
            }
          }
          return { button: one('.manuscript-history'), panel: one('.history-panel') }
        }),
        null,
        1
      )
    )
    if ((await page.locator('.history-row').count()) > 0) {
      await page.locator('.history-row').first().click({ timeout: 5000 })
      await page.waitForSelector('.history-compare', { timeout: 10000 })
      await settle(page)
      console.log(
        'COMPARE',
        JSON.stringify(
          await page.evaluate(() => {
            const one = (selector) => {
              const el = document.querySelector(selector)
              if (!el) return null
              const b = el.getBoundingClientRect()
              const cs = getComputedStyle(el)
              return {
                x: Math.round(b.x),
                right: Math.round(b.right),
                y: Math.round(b.y),
                w: Math.round(b.width),
                font: cs.fontFamily.split(',')[0],
                size: cs.fontSize,
                weight: cs.fontWeight,
                text: (el.textContent ?? '').slice(0, 24)
              }
            }
            return {
              bar: one('.history-compare-bar'),
              back: one('.history-back'),
              when: one('.history-compare-when'),
              restore: one('.history-restore'),
              paper: one('.history-compare .we-page'),
              scroll: one('.history-compare .we-scroll'),
              sheet: one('.history-compare .we-sheet'),
              prose: one('.history-prose'),
              firstBlock: one('.history-prose > *'),
              heading: one('.history-prose h2'),
              blocks: [...document.querySelectorAll('.history-prose > *')].map(
                (el) => `${el.tagName}.${el.className}[${(el.textContent ?? '').slice(0, 12)}]`
              ),
              headTitle: one('.manuscript-head-title'),
              headExport: one('.manuscript-export')
            }
          }),
          null,
          1
        )
      )
    }
  } finally {
    await app.close()
  }
}

/** The conversation column's composer and the settings page, on a fresh launch. */
async function composer(theme) {
  const app = await boot(`writing-composer-${theme}`, theme)
  const { page } = app
  try {
    await atWidth(app, 1280)
    await page.waitForSelector('.composer textarea.composer-input', { timeout: 15000 })
    await settle(page)
    await shot(app, `ui-composer-${theme}`)
    await clipShot(app, `ui-composer-picks-${theme}`, '.composer-foot')
    await atWidth(app, 620)
    await shot(app, `ui-composer-narrow-${theme}`)
    await clipShot(app, `ui-composer-narrow-picks-${theme}`, '.composer-foot')
    await atWidth(app, 1280)

    // Settings, on the provider whose key is missing.
    await page.locator('.rail-settings').click({ timeout: 5000 })
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await settle(page)
    await shot(app, `ui-settings-${theme}`)
    await page.locator('.sheet-nav-item', { hasText: '供应商' }).click({ timeout: 5000 })
    await settle(page)
    await shot(app, `ui-settings-key-${theme}`)
    await clipShot(app, `ui-settings-key-crop-${theme}`, '.sheet-section')
  } finally {
    await app.close()
  }
}

/** A preset whose provider is gone: the composer's 未配置模型 and its door. */
async function unready(theme) {
  const app = await boot(`writing-unready-${theme}`, theme, { unready: true })
  const { page } = app
  try {
    await atWidth(app, 1280)
    await page.waitForSelector('.composer textarea.composer-input', { timeout: 15000 })
    await settle(page)
    await shot(app, `ui-composer-unready-${theme}`)
    await clipShot(app, `ui-composer-unready-row-${theme}`, '.composer-foot')
  } finally {
    await app.close()
  }
}

if (process.env.ASIDE_MEASURE) {
  await measure('light')
} else if (process.env.ASIDE_ONLY) {
  // Iterating on one surface: `ASIDE_ONLY=polish` shoots that pass in both
  // themes instead of waiting for the four others.
  const only = { run, polish, composer, unready }[process.env.ASIDE_ONLY]
  if (!only) throw new Error(`ASIDE_ONLY: run | polish | composer | unready`)
  await only('light')
  await only('dark')
} else {
  await run('light')
  await run('dark')
  await polish('light')
  await polish('dark')
  await composer('light')
  await composer('dark')
  await unready('light')
  await unready('dark')
}
