import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writePdf,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, frames, launchApp, switchTo, waitForIdle } from './harness.mjs'

/**
 * The layout rules a reader can measure, at two window sizes: one band across
 * the three columns, a title that scrolls away with its page, a pen that never
 * covers a line, two composers that share a bottom edge, the empty page's
 * composer, and the rail giving way when a branch would squeeze the page.
 */

const WIDE = [1440, 900]
const NARROW = [1024, 720]
const TITLE = 'Sparse Attention 与长上下文推理：从 FlashAttention 到 Ring Attention 的一条路线'

/** Ten rounds, so the thread is several screens long at 720. */
function longNodes() {
  const nodes = {}
  for (let round = 0; round < 10; round += 1) {
    const u = `u${round}`
    const a = `a${round}`
    nodes[u] = {
      id: u,
      role: 'user',
      content: `第 ${round + 1} 个问题：为什么注意力要除以 √d_k？先给我一个直观的解释。`,
      createdAt: round * 2 + 1
    }
    nodes[a] = {
      id: a,
      role: 'assistant',
      content: [
        '因为点积的方差随维度线性增长，不缩放时 softmax 会饱和。',
        '',
        '$$ \\operatorname{softmax}\\left(\\frac{QK^{\\mathsf T}}{\\sqrt{d_k}}\\right)V $$',
        '',
        '| 写法 | 公式 | 场景 |',
        '| --- | --- | --- |',
        '| 标准缩放 | $q k^{\\mathsf T} / \\sqrt{d_k}$ | Transformer |',
        '| 不缩放 | $q k^{\\mathsf T}$ | 小检索头 |',
        '',
        '一段足够长的说明，让这一轮在窗口里占满几行，滚动时能看清列的实际宽度。'
      ].join('\n'),
      createdAt: round * 2 + 2
    }
  }
  return nodes
}

async function seedProfile({ userData, fake, folder }) {
  await writeSettings(userData, {
    ...settingsFor({ baseURL: fake.baseURL }),
    activeSessionId: 'conv-long',
    preferences: { theme: 'system' }
  })
  const project = await makeProjectFolder('uia-project')
  await writePdf(project, 'paper.pdf', 'Sparse attention, a fixture paper.')
  await writeFile(join(userData, 'projects.json'), JSON.stringify([projectRow({ id: 'p1', name: '表征学习', root: project })], null, 2))
  await writeSession(userData, makeSession({ id: 'conv-long', title: TITLE, nodes: longNodes() }))
  await writeSession(userData, makeSession({ id: 'conv-p1a', title: '线性代数里的二次型', projectId: 'p1' }))
  await writeSession(userData, makeSession({ id: 'conv-empty', title: '' }))
  return { folder }
}

async function boot(t, { label = 'uia' } = {}) {
  const app = await launchApp({ label, seed: seedProfile })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-head', { timeout: 20000 })
  await frames(page, 3)
  return { app, page }
}

/** Set the window's content size; every measurement below is of this window. */
async function resize(app, [width, height]) {
  await app.app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setContentSize(size[0], size[1])
    },
    [width, height]
  )
  await frames(app.page, 4)
}

const box = (page, selector) =>
  page.$eval(selector, (node) => {
    const r = node.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }
  })

const centre = (r) => (r.top + r.bottom) / 2

/** Every element of `selector`, as boxes. */
const boxes = (page, selector) =>
  page.$$eval(selector, (nodes) =>
    nodes.map((node) => {
      const r = node.getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    })
  )

const box_at = box

const overlaps = (a, b) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

/** One band: the rail's tools, the centre label and the margin's breadcrumb. */
async function bandCentres(page, centreLabel) {
  const band = centre(await box(page, '.rail-head'))
  const rail = centre(await box(page, '.rail-acts'))
  const middle = centre(await box(page, `.page-head ${centreLabel}`))
  // No margin, no crumb: the band is still measured.
  const crumbs = (await page.locator('.margin-head .crumbs').count())
    ? centre(await box(page, '.margin-head .crumbs'))
    : null
  return { band, rail, middle, crumbs }
}

async function openBranch(page) {
  const paragraph = page.locator('.msg-reply .prose p').last()
  await paragraph.scrollIntoViewIfNeeded()
  const b = await paragraph.boundingBox()
  const y = b.y + b.height / 2
  await page.mouse.move(b.x + 3, y)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  await page.locator('.fork-pick').click()
  await page.waitForSelector('.margin .composer-margin', { timeout: 8000 })
  await frames(page, 4)
}

test('band: nothing shows between it and the title, and one centre line', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-band' })
  await resize(app, WIDE)

  // At the top the compact title is quiet; the page's own title is in the flow.
  await page.$eval('.pane-scroll', (node) => {
    node.scrollTop = 0
  })
  await frames(page, 3)
  assert.equal(await page.locator('.page-head[data-stuck="true"]').count(), 0, '顶部不应有 sticky 标题')
  const titleBefore = await box(page, '.page-title')
  const band = await box(page, '.page-head')
  assert.ok(titleBefore.top >= band.bottom, `标题在滚动区里，应在 band 之下：${titleBefore.top} < ${band.bottom}`)

  // Scrolled, the compact title takes over.
  await page.$eval('.pane-scroll', (node) => {
    node.scrollTop = node.scrollHeight / 2
  })
  await page.waitForFunction(
    () => document.querySelector('.page-head')?.dataset.stuck === 'true',
    undefined,
    { timeout: 5000 }
  )
  await page.waitForFunction(
    () => Number(getComputedStyle(document.querySelector('.page-band-title')).opacity) > 0.9,
    undefined,
    { timeout: 5000 }
  )

  // No message pixel between the band's lower edge and the fade's end: a point
  // on the band's centre line is the header, never prose.
  const centres = await bandCentres(page, '.page-band-title')
  const point = await page.evaluate(({ y }) => {
    const head = document.querySelector('.page-head').getBoundingClientRect()
    const node = document.elementFromPoint(head.left + head.width / 2, y)
    return { inHeader: Boolean(node?.closest('.page-head')), tag: node?.tagName ?? null }
  }, { y: centres.band })
  assert.equal(point.inHeader, true, `band 中心应是头部，实际命中 ${point.tag}`)
  assert.ok(Math.abs(centres.rail - centres.band) <= 1, `左栏工具与 band 中心：${centres.rail} vs ${centres.band}`)
  assert.ok(Math.abs(centres.middle - centres.band) <= 1, `中栏标题与 band 中心：${centres.middle} vs ${centres.band}`)

  // With a branch open, the margin's breadcrumb sits on the same line.
  await openBranch(page)
  const withBranch = await bandCentres(page, '.page-band-title')
  for (const [name, value] of Object.entries(withBranch)) {
    if (name === 'band' || value === null) continue
    assert.ok(Math.abs(value - withBranch.band) <= 1, `分支打开时 ${name} 与 band 差 ${value - withBranch.band}px`)
  }
})

test('band: a file header sits on the same line', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-file' })
  await resize(app, WIDE)
  await switchTo(page, 'conv-p1a')
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head .file-name', { timeout: 8000 })
  await frames(page, 4)

  const band = centre(await box(page, '.rail-head'))
  const rail = centre(await box(page, '.rail-acts'))
  const name = centre(await box(page, '.file-head .file-name'))
  assert.ok(Math.abs(rail - band) <= 1, `左栏工具与 band：${rail} vs ${band}`)
  assert.ok(Math.abs(name - band) <= 1, `文件名与 band：${name} vs ${band}`)

  // The file's band keeps its controls in the row, not stacked below it.
  const head = await box(page, '.file-head')
  assert.ok(head.height <= 52, `文件头部应是一个 band 高：${head.height}`)
})

test('notes: the pen sits in the lane, never over text or a sheet', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-notes' })
  for (const size of [WIDE, NARROW]) {
    await resize(app, size)
    const pen = await box(page, '.note-launch')
    for (const prose of await boxes(page, '.msg-reply .prose')) {
      assert.equal(overlaps(pen, prose), false, `${size[0]}px：笔记遮住了正文 ${JSON.stringify(prose)}`)
    }
    const composer = await box(page, '.composer-page .composer-box')
    assert.equal(overlaps(pen, composer), false, `${size[0]}px：笔记压在输入框上`)
    // Its centre rides the composer's centre line.
    assert.ok(
      Math.abs(centre(pen) - centre(composer)) <= 1,
      `${size[0]}px：笔的中心 ${centre(pen)} 与输入框中心 ${centre(composer)} 不齐`
    )
    assert.ok(pen.left >= composer.right, `${size[0]}px：笔应在输入框右侧，实际 ${pen.left} < ${composer.right}`)

    await openBranch(page)
    const branchPen = await box(page, '.note-launch')
    const branchComposer = await box(page, '.composer-page .composer-box')
    assert.equal(overlaps(branchPen, branchComposer), false, `${size[0]}px 分支打开：笔记压在输入框上`)
    for (const prose of await boxes(page, '.msg-reply .prose')) {
      assert.equal(overlaps(branchPen, prose), false, `${size[0]}px 分支打开：笔记遮住了正文`)
    }
    await page.locator('.margin [aria-label="关闭分支面板"]').click()
    await page.waitForSelector('.margin .composer-margin', { state: 'detached', timeout: 8000 }).catch(() => undefined)
    await frames(page, 4)
  }

  // A file's sheet keeps clear too.
  await resize(app, WIDE)
  await switchTo(page, 'conv-p1a')
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-sheet', { timeout: 8000 })
  await frames(page, 4)
  const pen = await box(page, '.note-launch')
  for (const sheet of await boxes(page, '.file-sheet')) {
    assert.equal(overlaps(pen, sheet), false, '文件打开时笔记压到了纸面')
  }
})

test('composers: one bottom edge and one send baseline', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-composer' })
  await resize(app, WIDE)
  await openBranch(page)

  const main = await box(page, '.composer-page .composer-box')
  const margin = await box(page, '.composer-margin .composer-box')
  assert.ok(Math.abs(main.bottom - margin.bottom) <= 1, `两个输入框底边差 ${main.bottom - margin.bottom}px`)
  assert.ok(Math.abs(main.height - margin.height) <= 1, `两个输入框高度差 ${main.height - margin.height}px`)

  const mainSend = await box(page, '.composer-page .send')
  const marginSend = await box(page, '.composer-margin .send')
  assert.ok(Math.abs(mainSend.bottom - marginSend.bottom) <= 1, `两个发送钮底边差 ${mainSend.bottom - marginSend.bottom}px`)
  assert.ok(Math.abs(mainSend.width - marginSend.width) <= 1, '两个发送钮宽度不同')

  // The stats line answers in both panes: same slot under each box.
  const mainStats = await box(page, '.composer-page .stats-line')
  const marginStats = await box(page, '.composer-margin .stats-line')
  assert.ok(Math.abs(mainStats.top - marginStats.top) <= 1, '统计行不在同一个槽位')
})

test('empty: the composer starts mid-column and returns to the foot', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-empty' })
  await resize(app, NARROW)
  await switchTo(page, 'conv-empty')
  await frames(page, 4)

  const pageHeight = await page.$eval('.page', (node) => node.getBoundingClientRect().height)
  const start = await box(page, '.composer-page')
  const share = start.top / pageHeight
  assert.ok(share >= 0.3 && share <= 0.5, `空对话输入框顶部在 ${(share * 100).toFixed(1)}%`)
  assert.equal(await page.locator('.pane-frame.is-empty').count(), 1, '空对话不应渲染线程')

  app.fake.default({ text: '好，我们从方差讲起。', chunks: 2, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  // The way back down is a transition; wait for it to finish rather than for a
  // number of frames.
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.composer-page')).transform === 'none',
    undefined,
    { timeout: 5000 }
  )
  const end = await box(page, '.composer-page')
  const height = await page.$eval('.page', (node) => node.getBoundingClientRect().height)
  assert.ok(end.bottom >= height - 1, `发送后输入框应回到窗口底部：${end.bottom} vs ${height}`)
  assert.equal(await page.locator('.pane-frame.is-empty').count(), 0, '发送后线程应出现')
})

test('narrow: a branch folds the rail, and only the rail', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-rail' })
  await resize(app, NARROW)
  assert.equal(await page.locator('.shell.rail-folded').count(), 0, '一开始左栏是展开的')

  await openBranch(page)
  assert.equal(await page.locator('.shell.rail-folded').count(), 1, '1024px 开分支应自动收起左栏')

  await page.locator('.margin [aria-label="关闭分支面板"]').click()
  await page.waitForSelector('.margin .composer-margin', { state: 'detached', timeout: 8000 }).catch(() => undefined)
  await frames(page, 6)
  assert.equal(await page.locator('.shell.rail-folded').count(), 0, '关掉分支后左栏应回来')

  // The reader's own fold is never undone.
  await page.locator('.rail-fold').click()
  await frames(page, 6)
  assert.equal(await page.locator('.shell.rail-folded').count(), 1, '读者手动收起左栏')
  await openBranch(page)
  await page.locator('.margin [aria-label="关闭分支面板"]').click()
  await page.waitForSelector('.margin .composer-margin', { state: 'detached', timeout: 8000 }).catch(() => undefined)
  await frames(page, 6)
  assert.equal(await page.locator('.shell.rail-folded').count(), 1, '读者收起的左栏不应被自动展开')
})

/**
 * The window's own chrome is not in the page, so no screenshot of the page
 * shows it and no layout rule here measured against it: the unfold button sat
 * under the zoom button for weeks. The traffic lights are read from the live
 * window; the row is three 14px buttons 6px apart. And every control the page
 * shows must be the thing a click at its centre lands on — anything stacked
 * over another control fails here, whatever the state.
 */
const LIGHTS_ROW = { width: 54, height: 16 }

async function lightsRect(app) {
  const at = await app.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getWindowButtonPosition?.() ?? null
  )
  if (!at || process.platform !== 'darwin') return null
  return { left: at.x, top: at.y, right: at.x + LIGHTS_ROW.width, bottom: at.y + LIGHTS_ROW.height }
}

/** Visible controls: what a reader can press, and where a press there lands. */
const controls = (page) =>
  page.$$eval(
    'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])',
    (nodes) =>
      nodes
        .map((node) => {
          const r = node.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) return null
          if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return null
          for (let el = node; el; el = el.parentElement) {
            const style = getComputedStyle(el)
            if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return null
            if (el === node && style.pointerEvents === 'none') return null
          }
          // Clipped by a scroller (a list scrolled under a band) is not on screen.
          const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1)
          const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1)
          const hit = document.elementFromPoint(x, y)
          const name =
            node.getAttribute('aria-label') ||
            node.textContent?.trim().slice(0, 20) ||
            node.className?.toString().split(' ')[0] ||
            node.tagName
          return {
            name,
            box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
            reachable: !!hit && (node.contains(hit) || hit.contains(node)),
            under: hit && !node.contains(hit) ? hit.className?.toString().split(' ')[0] || hit.tagName : null,
            // A control under a band's fade or a scroller edge is covered by
            // design; only one that is covered by another control is a fault.
            coveredByControl:
              !!hit &&
              !node.contains(hit) &&
              !hit.contains(node) &&
              !!hit.closest('button, a[href], input, select, textarea, [role="button"], [role="tab"]')
          }
        })
        .filter(Boolean)
  )

/**
 * Waits until nothing on the page moves: the rail's fold is a slide, and a
 * measurement taken while it runs sees a layout no reader rests on.
 */
async function settle(page) {
  const shot = () =>
    page.$$eval('.rail, .page, .page-head, button', (nodes) =>
      nodes
        .map((node) => {
          const r = node.getBoundingClientRect()
          return `${r.left.toFixed(1)},${r.top.toFixed(1)},${r.width.toFixed(1)},${getComputedStyle(node).opacity}`
        })
        .join('|')
    )
  // Wall-clock samples: an unshown window's frames are not a clock to trust.
  let last = await shot()
  for (let i = 0; i < 30; i += 1) {
    await page.waitForTimeout(120)
    const now = await shot()
    if (now === last) return
    last = now
  }
  throw new Error('页面 3.6 秒内一直在动')
}

async function assertChromeClear(app, where) {
  const page = app.page
  await settle(page)
  const lights = await lightsRect(app)
  const found = await controls(page)
  assert.ok(found.length > 0, `${where}：一个控件都没量到`)
  if (lights) {
    const under = found.filter((c) => overlaps(c.box, lights))
    assert.deepEqual(
      under.map((c) => c.name),
      [],
      `${where}：红绿灯下面压着控件`
    )
  }
  const stacked = found.filter((c) => c.coveredByControl)
  assert.deepEqual(
    stacked.map((c) => `${c.name} ← ${c.under}`),
    [],
    `${where}：控件被另一个控件盖住`
  )
}

test('chrome: nothing under the traffic lights, no control covers another', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'uia-chrome' })
  // Sessions are switched from the rail, so each one is measured open, then
  // folded, then the rail comes back for the next.
  const fold = async (folded) => {
    const isFolded = (await page.locator('.shell.rail-folded').count()) > 0
    if (isFolded === folded) return
    await page.locator(folded ? '.rail-fold' : '.rail-unfold').first().click()
    await frames(page, 8)
  }
  for (const size of [[900, 600], NARROW, WIDE]) {
    await resize(app, size)
    for (const [id, label] of [['conv-long', '长对话'], ['conv-empty', '空对话']]) {
      await fold(false)
      await switchTo(page, id)
      await assertChromeClear(app, `${size[0]}×${size[1]} ${label} 左栏展开`)
      await fold(true)
      await assertChromeClear(app, `${size[0]}×${size[1]} ${label} 左栏收起`)
    }
  }
  await fold(false)

  // A file in the page: its own band carries the unfold button too.
  await resize(app, NARROW)
  await switchTo(page, 'conv-p1a')
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head .file-name', { timeout: 8000 })
  await assertChromeClear(app, '文件 左栏展开')
  await fold(true)
  await assertChromeClear(app, '文件 左栏收起')
})
