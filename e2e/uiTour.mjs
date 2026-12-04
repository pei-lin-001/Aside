/**
 * The whole app, photographed at two widths in both themes, on the library
 * `e2e/tourFixtures.mjs` writes.
 *
 *   ASIDE_E2E_OUT=out-e2e-tour node e2e/uiTour.mjs
 *
 * Not a pass/fail scenario: it drives each page the way a reader does and saves
 * what is on screen to `/tmp/aside-e2e/shots/tour`, one file per page, state,
 * width and theme. The images are read by a person, not asserted on; the
 * script's own job is to make every state reachable and settled.
 *
 * A second launch per pass writes nothing (`empty: true`) and photographs the
 * two empty states, which cannot be reached from a library that has rows.
 *
 * The window is hidden by the harness and never focused (`setFocusable(false)`),
 * so the deferred name tips that HoverNames shows on focus cannot appear here;
 * a hover shot shows the control's own hover state.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { frames, launchApp, settle, settled, switchTo } from './harness.mjs'
import { seedTour, TOUR } from './tourFixtures.mjs'

const OUT = '/tmp/aside-e2e/shots/tour'
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1600, height: 1000 }
]
const THEMES = ['light', 'dark']

/** `ASIDE_TOUR_ONLY=library,paper` photographs only those groups (iteration). */
const ONLY = (process.env.ASIDE_TOUR_ONLY ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
const wants = (group) => ONLY.length === 0 || ONLY.includes(group)
const MANIFEST = []

/** The pages whose states are wanted, so a run can be limited by page too. */
const GROUP = {
  library: 'library',
  paper: 'paper',
  file: 'file',
  notes: 'notes',
  manuscripts: 'manuscripts',
  manuscript: 'manuscript',
  conversation: 'conversation',
  settings: 'settings',
  empty: 'empty'
}

/** Waits for the editor's save state, without requiring an editor to exist. */
async function saveSettled(page) {
  await page
    .waitForFunction(
      () => {
        const node = document.querySelector('.manuscript-save')
        return !node || !node.classList.contains('is-saving')
      },
      undefined,
      { timeout: 15000 }
    )
    .catch(() => undefined)
}

/**
 * One settled frame: two animation frames, the editor's save state, and two
 * more frames so the last layout lands before the shutter.
 */
async function shot(app, name, { page, width, theme }) {
  const path = join(OUT, name)
  await frames(page, 2)
  await saveSettled(page)
  await frames(page, 2)
  await page.screenshot({ path, animations: 'disabled' })
  MANIFEST.push({ file: name, page, width, theme })
  console.log(path)
  return path
}

/** The window the app is really laid out in, not the one that was asked for. */
async function atSize(page, { width, height }) {
  await page.setViewportSize({ width, height })
  await page.waitForFunction(
    ([w, h]) => window.innerWidth === w && window.innerHeight === h,
    [width, height],
    { timeout: 10000 }
  )
  await frames(page, 3)
  await settle(page)
}

/**
 * The PDF canvases on screen have their pixels.
 *
 * A page's canvas stays transparent until pdf.js has drawn into it, and no
 * settle signal sees that: the render is the library's own promise, and the
 * page's `images` check watches `<img>`, not a canvas. Waiting on the paper's
 * own pixels is what keeps a screenshot of a page from being a screenshot of
 * blank paper with the text arriving a moment later.
 */
async function pagesPainted(page) {
  await page.waitForFunction(
    () => {
      const canvases = [...document.querySelectorAll('.pdf-canvas')]
      return (
        canvases.length > 0 &&
        canvases.every((canvas) => {
          const pixels = canvas.getContext('2d')?.getImageData(0, 0, 1, 1).data
          return Boolean(pixels && pixels[3] > 0)
        })
      )
    },
    undefined,
    { timeout: 20000 }
  )
}

/** The rail's entry, which is a place rather than a toggle for these three. */
async function railEntry(page, label) {
  await page.locator(`.rail-entry[aria-label="${label}"]`).click({ timeout: 10000 })
}

async function openLibrary(page) {
  await railEntry(page, '论文库')
  await page.waitForSelector('.library-sheet', { timeout: 10000 })
  await settle(page)
}

/** The project popover and one file inside it, opened from the rail's folder row. */
async function openProjectFile(page, name) {
  const folder = page.locator('.rail-project-open')
  if ((await folder.count()) === 0) {
    // The current conversation is not this project's; its folder row is not a
    // door until it is.
    await switchTo(page, TOUR.session.project)
  }
  await page.locator('.rail-project-open').first().click({ timeout: 10000 })
  await page.waitForSelector('.browser .doc-row', { timeout: 10000 })
  await settle(page)
  await page.locator('.browser .doc-row', { hasText: name }).first().click({ timeout: 10000 })
  await page.waitForSelector('.file-head', { timeout: 15000 })
  await page.waitForSelector('.file-sheet [data-src]', { timeout: 15000 })
  // The right column widens into its place after the file opens; a drag measured
  // while the sheet is still moving lands where the text no longer is.
  await settle(page)
}

/** A real drag over one paragraph of the file sheet, which asks for the pick chip. */
async function selectParagraph(page) {
  const paragraph = page.locator('.file-sheet p', { hasText: '未知数多于方程' }).first()
  await paragraph.scrollIntoViewIfNeeded()
  await settled(page)
  const box = await paragraph.boundingBox()
  if (!box) return false
  // The first line's glyph row, not the box's middle: at mid-height a two-line
  // paragraph has its inter-line gap, and a press there starts no selection in
  // a window that is never focused.
  const y = box.y + Math.min(10, box.height / 2)
  await page.mouse.move(box.x + 6, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 24, y + 2, { steps: 14 })
  await page.mouse.up()
  let selected = await page.evaluate(() => (window.getSelection()?.toString() ?? '').trim())
  if (!selected) {
    // A drag that selected nothing is a press that did not turn into a
    // selection in this hidden window; a triple press selects the paragraph
    // through the same selection machinery the chip listens to.
    await paragraph.click({ clickCount: 3, timeout: 5000 })
    selected = await page.evaluate(() => (window.getSelection()?.toString() ?? '').trim())
  }
  console.log('  拖选结果:', JSON.stringify({ chars: selected.length, head: selected.slice(0, 24) }))
  try {
    await page.waitForSelector('.quote-pick', { timeout: 5000 })
  } catch {
    console.log('  选中浮层没有出现：拖选没有产出可引用的片段')
    return false
  }
  await settle(page)
  return true
}

/**
 * The insertions the bar keeps in its 插入 menu rather than on the row
 * (`writing/editor/formatBar.ts` → `INSERTS`).
 */
const INSERT_ROWS = new Set([
  '图片',
  '表格',
  '公式',
  '行内公式',
  '脚注',
  '引用文献',
  '交叉引用',
  '目录',
  '分页符'
])

/**
 * One toolbar action by name: on the row, in the 插入 menu, or folded into 更多.
 *
 * The insertions are rows of that menu (`[data-insert="…"]`), so while 插入 is
 * on the row their names are nowhere on it; a bar narrow enough to fold 插入
 * keeps the same rows in 更多.
 */
async function barAction(page, label) {
  const onScreen = (selector) =>
    page.evaluate((sel) => Boolean(document.querySelector(sel)?.offsetParent), selector)
  if (await onScreen(`.we-bar-button[aria-label="${label}"]`)) {
    return page.locator(`.we-bar-button[aria-label="${label}"]`).click({ timeout: 5000 })
  }
  const insert = '.we-bar-button[aria-label="插入"]'
  if (INSERT_ROWS.has(label) && (await onScreen(insert))) {
    await page.locator(insert).click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    // The whole name: 公式 is also inside 行内公式.
    return page
      .locator('.we-menu-insert .we-menu-item')
      .filter({ hasText: new RegExp(`^${label}$`) })
      .click({ timeout: 5000 })
  }
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  return page.locator('.we-menu-more .we-menu-item', { hasText: label }).click({ timeout: 5000 })
}

/** Scrolls the middle column's scroller by a fraction of what is not on screen. */
async function scrollBy(page, selector, fraction) {
  await page.evaluate(
    ([sel, part]) => {
      const node = document.querySelector(sel)
      if (!node) return
      node.scrollTop = Math.max(1, (node.scrollHeight - node.clientHeight) * part)
    },
    [selector, fraction]
  )
  await frames(page, 3)
  await settle(page)
}

// --- the pages ------------------------------------------------------------

async function library(app, cfg) {
  const { page, width, theme } = cfg
  await openLibrary(page)
  await page.waitForSelector('.library-row', { timeout: 10000 })
  await settle(page)
  if (wants(GROUP.library)) {
    await shot(app, `01-library-rest-${width}-${theme}.png`, { page, width, theme })
    await page.locator('.library-row .library-main').nth(1).hover()
    await settle(page)
    await shot(app, `02-library-hover-${width}-${theme}.png`, { page, width, theme })
  }
  if (!wants(GROUP.paper)) return

  // A paper opens its PDF in the same column: the reading page of the library.
  await page.locator(`.library-row[data-paper-id="${TOUR.paperId}"] .library-main`).click()
  await page.waitForSelector('.file-head', { timeout: 15000 })
  await page.waitForSelector('.pdf-canvas', { timeout: 20000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.file-pages-now')), undefined, {
    timeout: 20000
  })
  await pagesPainted(page)
  await settle(page)
  await shot(app, `03-paper-top-${width}-${theme}.png`, { page, width, theme })
  await scrollBy(page, '.file-scroll', 0.5)
  await pagesPainted(page)
  await settle(page)
  await shot(app, `04-paper-middle-${width}-${theme}.png`, { page, width, theme })
  await page.locator('.file-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.file-head'), undefined, {
    timeout: 10000
  })
}

async function filePage(app, cfg) {
  const { page, width, theme } = cfg
  await switchTo(page, TOUR.session.project)
  await openProjectFile(page, TOUR.readingFile)
  await shot(app, `05-file-top-${width}-${theme}.png`, { page, width, theme })
  await scrollBy(page, '.file-scroll', 0.45)
  await shot(app, `06-file-middle-${width}-${theme}.png`, { page, width, theme })
  await scrollBy(page, '.file-scroll', 0.1)
  const picked = await selectParagraph(page)
  await shot(app, `07-file-selection-${width}-${theme}.png`, { page, width, theme })
  // The chip's claim on the passage goes before the next page: Escape clears it.
  await page.keyboard.press('Escape')
  await settle(page)
  if (picked) await page.keyboard.press('Escape')
  await settle(page)
  if (await page.locator('.file-head .close').count())
    await page.locator('.file-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.file-head'), undefined, {
    timeout: 10000
  })
}

async function notes(app, cfg) {
  const { page, width, theme } = cfg
  // The floating button is the notes' only entry (docs/model.md §四).
  await page.locator('.note-launch').click({ timeout: 5000 })
  await page.waitForSelector('.note-panel.is-open', { timeout: 10000 })
  // 全部 is the scope that shows the search field next to the rows.
  await page.locator('.note-scope button', { hasText: '全部' }).click({ timeout: 5000 })
  await page.waitForSelector('.note-search', { timeout: 10000 })
  await page.waitForSelector('.note-row', { timeout: 10000 })
  await settle(page)
  await shot(app, `08-notes-list-${width}-${theme}.png`, { page, width, theme })
  await page.locator('.note-launch').click({ timeout: 5000 })
  await page.waitForFunction(
    () => !document.querySelector('.note-panel.is-open'),
    undefined,
    { timeout: 5000 }
  )
  await settle(page)
}

async function manuscripts(app, cfg) {
  const { page, width, theme } = cfg
  await railEntry(page, '文稿')
  await page.waitForSelector('.manuscript-row', { timeout: 10000 })
  await settle(page)
  if (!wants(GROUP.manuscripts)) return
  await shot(app, `09-manuscripts-rest-${width}-${theme}.png`, { page, width, theme })
  await page.locator('.manuscript-row[data-manuscript-folder="实验记录"]').hover()
  await settle(page)
  await shot(app, `10-manuscripts-hover-${width}-${theme}.png`, { page, width, theme })
}

async function manuscript(app, cfg) {
  const { page, width, theme } = cfg
  if (!(await page.locator('.manuscript-row').count())) await manuscripts(app, cfg)
  await page
    .locator(`.manuscript-row[data-manuscript-folder="${TOUR.manuscript}"] .library-main`)
    .click({ timeout: 10000 })
  await page.waitForSelector('.we-page', { timeout: 20000 })
  await page.waitForSelector('.we-prose h1', { timeout: 20000 })
  await saveSettled(page)
  await settle(page)
  await shot(app, `11-manuscript-top-${width}-${theme}.png`, { page, width, theme })

  // The middle of the document: the toolbar has to be stuck to the top there.
  await scrollBy(page, '.we-scroll', 0.42)
  const bar = await page.evaluate(() => {
    const scroller = document.querySelector('.we-scroll')?.getBoundingClientRect()
    const barNode = document.querySelector('.we-bar')?.getBoundingClientRect()
    return { scrollTop: scroller?.top, barTop: barNode?.top, stick: Boolean(scroller && barNode && Math.abs(scroller.top - barNode.top) < 1) }
  })
  console.log(`  工具栏吸顶: ${bar.stick}（滚动区 ${bar.scrollTop}，工具栏 ${bar.barTop}）`)
  await settle(page)
  await shot(app, `12-manuscript-middle-${width}-${theme}.png`, { page, width, theme })

  // The style menu, on a heading near the middle of the page.
  await page.locator('.we-prose h2').nth(2).click({ timeout: 5000 })
  await settle(page)
  await page.locator('.we-bar-style-button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-style:not([hidden])', { timeout: 5000 })
  await settle(page)
  await shot(app, `13-manuscript-style-menu-${width}-${theme}.png`, { page, width, theme })
  await page.keyboard.press('Escape')
  await settle(page)

  // The export menu, which also carries the pending suggestion's count.
  await page.locator('.manuscript-export').click({ timeout: 5000 })
  await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
  await settle(page)
  await shot(app, `14-manuscript-export-menu-${width}-${theme}.png`, { page, width, theme })
  await page.keyboard.press('Escape')
  await settle(page)

  // The version history, two day groups over three seeded versions.
  await page.locator('.manuscript-history').click({ timeout: 5000 })
  await page.waitForSelector('.history-panel', { timeout: 5000 })
  await page.waitForSelector('.history-row', { timeout: 5000 }).catch(() => undefined)
  await settle(page)
  await shot(app, `15-manuscript-history-${width}-${theme}.png`, { page, width, theme })
  await page.keyboard.press('Escape')
  await settle(page)

  // The reference sheet, over the same page.
  await barAction(page, '引用文献')
  await page.waitForSelector('.reference-sheet', { timeout: 5000 })
  await settle(page)
  await shot(app, `16-manuscript-references-${width}-${theme}.png`, { page, width, theme })
  await page.keyboard.press('Escape')
  await settle(page)

  // One toolbar button under the pointer.
  const button = page.locator('.we-bar-button[aria-label^="加粗"]').first()
  await button.hover({ timeout: 5000 })
  await settle(page)
  await shot(app, `17-manuscript-toolbar-hover-${width}-${theme}.png`, { page, width, theme })
}

async function conversations(app, cfg) {
  const { page, width, theme } = cfg
  // The long answer, scrolled into its middle.
  await switchTo(page, TOUR.session.long)
  // The pointer is still on the rail row the switch clicked; a hover there is
  // the row's delete button, which has nothing to do with the conversation.
  await page.mouse.move(700, 320)
  await page.waitForSelector('.msg-reply', { timeout: 10000 })
  await page.waitForFunction(() => document.querySelectorAll('.msg-reply').length >= 3, undefined, {
    timeout: 10000
  })
  await settle(page)
  await page.evaluate(() => {
    const thread = document.querySelector('.thread')
    const scroller = thread?.closest('.pane-scroll') ?? document.querySelector('.page-scroll')
    const replies = document.querySelectorAll('.msg-reply')
    const last = replies[replies.length - 1]
    if (!scroller || !last) return
    const top = last.getBoundingClientRect().top + scroller.scrollTop - scroller.getBoundingClientRect().top
    // The middle of the answer, not "a screenful down": a reply taller than the
    // viewport would otherwise be clamped to its own end.
    scroller.scrollTop = top + Math.max(0, (last.clientHeight - scroller.clientHeight) / 2)
  })
  await frames(page, 3)
  await settle(page)
  await shot(app, `18-conversation-long-middle-${width}-${theme}.png`, { page, width, theme })

  // The thinking behind that answer: the process fold, then its 思考 block.
  await page.evaluate(() => {
    const thread = document.querySelector('.thread')
    const scroller = thread?.closest('.pane-scroll') ?? document.querySelector('.page-scroll')
    const replies = document.querySelectorAll('.msg-reply')
    const last = replies[replies.length - 1]
    if (!scroller || !last) return
    const top = last.getBoundingClientRect().top + scroller.scrollTop - scroller.getBoundingClientRect().top
    scroller.scrollTop = Math.max(0, top - 24)
  })
  await frames(page, 3)
  const fold = page.locator('.msg-reply').last().locator('.process-toggle')
  if (await fold.count()) {
    await fold.click({ timeout: 5000 })
    await page.waitForSelector('.msg-reply .process-open', { timeout: 5000 })
    const think = page.locator('.msg-reply').last().locator('.think-toggle')
    if (await think.count()) {
      await think.click({ timeout: 5000 })
      await page.waitForSelector('.msg-reply .think-open', { timeout: 5000 })
    }
    await frames(page, 3)
    await settle(page)
  } else {
    console.log('  最后一条回答没有过程折叠')
  }
  // Opening the fold grows the message; put the fold's own top back under the
  // page head so the reasoning is what the frame is about.
  await page.evaluate(() => {
    const thread = document.querySelector('.thread')
    const scroller = thread?.closest('.pane-scroll') ?? document.querySelector('.page-scroll')
    const folds = document.querySelectorAll('.msg-reply .process')
    const last = folds[folds.length - 1]
    if (!scroller || !last) return
    const top = last.getBoundingClientRect().top + scroller.scrollTop - scroller.getBoundingClientRect().top
    scroller.scrollTop = Math.max(0, top - 24)
  })
  await frames(page, 3)
  await settle(page)
  await shot(app, `19-conversation-thinking-${width}-${theme}.png`, { page, width, theme })

  // The two-level branch tree in the right column.
  await switchTo(page, TOUR.session.branch)
  await page.mouse.move(700, 320)
  await settle(page)
  await page.locator('.branch-bar-toggle').click({ timeout: 5000 })
  await page.waitForSelector('.margin .branch-list', { timeout: 5000 })
  await page.waitForFunction(() => document.querySelectorAll('.branch-list .branch-row').length >= 2, undefined, {
    timeout: 5000
  })
  await settle(page)
  await shot(app, `20-conversation-branches-${width}-${theme}.png`, { page, width, theme })
  await page.keyboard.press('Escape')
  await settle(page)
}

async function settings(app, cfg) {
  const { page, width, theme } = cfg
  await page.locator('.rail-settings').click({ timeout: 5000 })
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await page.waitForSelector('.sheet-nav-item', { timeout: 5000 })
  await settle(page)
  const pages = ['模型预设', '供应商', '指令', '阅读', '用量', '数据']
  for (const [index, label] of pages.entries()) {
    await page.locator('.sheet-nav-item', { hasText: label }).click({ timeout: 5000 })
    await settle(page)
    await shot(app, `${String(21 + index).padStart(2, '0')}-settings-${label}-${width}-${theme}.png`, {
      page,
      width,
      theme
    })
  }
  await page.locator('.sheet-head .close').click({ timeout: 5000 })
  await page.waitForFunction(() => !document.querySelector('.sheet'), undefined, { timeout: 5000 })
}

/** The states a library with rows cannot show. */
async function emptyStates(app, cfg) {
  const { page, width, theme } = cfg
  await openLibrary(page)
  await page.waitForSelector('.library-drop', { timeout: 10000 })
  await settle(page)
  await shot(app, `27-library-empty-${width}-${theme}.png`, { page, width, theme })
  await railEntry(page, '文稿')
  await page.waitForSelector('.library-drop', { timeout: 10000 })
  await settle(page)
  await shot(app, `28-manuscripts-empty-${width}-${theme}.png`, { page, width, theme })
}

// --- the runs -------------------------------------------------------------

/**
 * Stores one provider's key through the settings page, which is the app's own
 * path: the composer is then configured the way a working profile's is, and the
 * supplier page shows a saved key when the tour reaches it.
 */
async function storeProviderKey(page) {
  try {
    await page.locator('.rail-settings').click({ timeout: 5000 })
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '供应商' }).click({ timeout: 5000 })
    await settle(page)
    const fold = page.locator('.fold', { has: page.locator('.sum-name', { hasText: 'Anthropic' }) })
    await fold.locator('.fold-head').click({ timeout: 5000 })
    const input = page.locator('input[aria-label="Anthropic 的 API key"]')
    await input.waitFor({ timeout: 5000 })
    await input.fill('sk-ant-api03-tour-fixture-key')
    await fold.locator('.key-row .btn.btn-secondary', { hasText: '保存' }).click({ timeout: 5000 })
    await page.waitForSelector('input[aria-label="Anthropic 的 API key"][placeholder="已保存"]', {
      timeout: 5000
    })
    await page.locator('.sheet-head .close').click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.sheet'), undefined, { timeout: 5000 })
  } catch {
    console.log('  写入 fixture key 失败：对话页的输入框会显示未配置模型')
    if (await page.locator('.sheet').count()) await page.keyboard.press('Escape')
    await settle(page)
  }
}

async function run({ width, height }, theme) {
  const cfg = { width, theme }
  const app = await launchApp({
    label: `tour-${theme}-${width}`,
    seed: (context) => seedTour({ ...context, theme })
  })
  cfg.page = app.page
  const { page } = app
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.waitForSelector('.composer-page', { timeout: 20000 })
    await page.evaluate(() => document.fonts?.ready?.then(() => true)).catch(() => undefined)
    await atSize(page, { width, height })
    await settle(page)
    await storeProviderKey(page)
    await settle(page)

    if (wants(GROUP.library) || wants(GROUP.paper)) await library(app, cfg)
    if (wants(GROUP.file)) await filePage(app, cfg)
    if (wants(GROUP.notes)) await notes(app, cfg)
    if (wants(GROUP.manuscripts)) await manuscripts(app, cfg)
    if (wants(GROUP.manuscript)) await manuscript(app, cfg)
    if (wants(GROUP.conversation)) await conversations(app, cfg)
    if (wants(GROUP.settings)) await settings(app, cfg)
  } finally {
    await app.close()
  }
}

async function runEmpty({ width, height }, theme) {
  const cfg = { width, theme }
  const app = await launchApp({
    label: `tour-empty-${theme}-${width}`,
    seed: (context) => seedTour({ ...context, theme, empty: true })
  })
  cfg.page = app.page
  try {
    await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
    await app.page.waitForSelector('.composer-page', { timeout: 20000 })
    await app.page.evaluate(() => document.fonts?.ready?.then(() => true)).catch(() => undefined)
    await atSize(app.page, { width, height })
    await settle(app.page)
    await emptyStates(app, cfg)
  } finally {
    await app.close()
  }
}

// A full pass writes into the same folder as the other widths and themes,
// which is what makes one folder hold the whole set; only an explicit clean
// removes files a previous fixture version left.
if (process.env.ASIDE_TOUR_CLEAN === '1') await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })

for (const theme of THEMES) {
  for (const size of SIZES) {
    if (process.env.ASIDE_TOUR_SIZE && Number(process.env.ASIDE_TOUR_SIZE) !== size.width) continue
    if (process.env.ASIDE_TOUR_THEME && process.env.ASIDE_TOUR_THEME !== theme) continue
    if (wants(GROUP.empty)) await runEmpty(size, theme)
    await run(size, theme)
  }
}

await writeFile(join(OUT, 'manifest.json'), JSON.stringify(MANIFEST, null, 2))
console.log(`\n${MANIFEST.length} 张 → ${OUT}`)
