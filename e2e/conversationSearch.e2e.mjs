import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp, switchTo } from './harness.mjs'

/**
 * ⌘K, end to end: the overlay the menu and the key share, the rows it ranks,
 * the message it lands on, and the geometry it inherits from ⌘P. Seeded with
 * sixteen conversations so the recent list is a real cut, not the whole rail.
 */

const PROJECT_ID = 'p1'
const PROJECT_NAME = '论文'
const OVERLAY = '.quick[aria-label="搜索对话"]'
const ROWS = `${OVERLAY} .quick-row`
const SHOTS = '/tmp/aside-e2e/shots/search'
const MAX_ROWS_FOR_TEST = 50

const node = (id, role, content, at) => ({ id, role, content, createdAt: at })

/** One conversation whose messages are stored the way the app stores them. */
function conversation(id, title, updatedAt, messages = [], projectId) {
  const nodes = {}
  const nodeIds = []
  messages.forEach((text, index) => {
    const nid = `${id}-n${index + 1}`
    nodes[nid] = node(nid, index % 2 === 0 ? 'user' : 'assistant', text, updatedAt + index)
    nodeIds.push(nid)
  })
  return makeSession({
    id,
    title,
    updatedAt,
    createdAt: updatedAt,
    ...(projectId ? { projectId } : {}),
    nodes,
    nodeIds
  })
}

/** Newest first: s1 is the conversation the app opens at boot. */
function planted(now) {
  const minute = 60_000
  const rows = [
    conversation('s1', 'MinerU 队列重试', now - minute, ['解析失败了，先看日志。', '日志里只有一行错误。'], PROJECT_ID),
    conversation('s2', '写作提纲', now - 2 * minute, [
      '先写方法，再写结果。',
      '队列重试三次之后放弃，mineru 的解析结果为空。'
    ]),
    conversation('s3', 'Vector search tuning', now - 3 * minute, ['The retry queue is the bottleneck.']),
    conversation('s4', '第三场讨论', now - 4 * minute, ['矩阵分解与最小二乘。']),
    conversation('s5', 'Paper notes: attention', now - 5 * minute, ['Scaled dot product attention.']),
    conversation('s6', '课程作业', now - 6 * minute, ['明天交第三章。']),
    conversation('s7', '第七场讨论', now - 7 * minute, ['特征值决定定性。']),
    conversation('s8', 'Reading group', now - 8 * minute, ['Who presents next week?']),
    conversation('s9', '第九场讨论', now - 9 * minute, ['图里的两条曲线交叉了。']),
    conversation('s10', 'MinerU 解析', now - 10 * minute, ['PDF 转成 markdown。']),
    conversation('s11', '论文结构', now - 11 * minute, ['引言、方法、结果。']),
    conversation('s12', 'Twelfth thread', now - 12 * minute, ['The appendix has the proof.']),
    conversation('s13', '第十三场讨论', now - 13 * minute, ['这条应该落选最近列表。']),
    conversation('s14', '第十四场讨论', now - 14 * minute, ['同上。']),
    conversation('s15', 'Fifteenth thread', now - 15 * minute, ['Older still.']),
    conversation('s16', '第十六场讨论', now - 16 * minute, ['最早的一场。'])
  ]
  return rows
}

async function seed({ userData, folder, fake }, theme = 'light') {
  await writeSettings(userData, {
    ...settingsFor({ baseURL: fake.baseURL }),
    preferences: { theme },
    activeSessionId: 's1'
  })
  await writeProject(userData, projectRow({ id: PROJECT_ID, name: PROJECT_NAME, root: folder }))
  for (const session of planted(Date.now())) await writeSession(userData, session)
}

async function boot(t, { theme = 'light', label = 'search' } = {}) {
  const app = await launchApp({ label, seed: (input) => seed(input, theme) })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** Panels enter with a pop; a rect measured mid-animation is not the final one. */
async function still(page, selector) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel)
      if (!el) return false
      return el.getAnimations({ subtree: true }).every((item) => item.playState !== 'running')
    },
    selector,
    { timeout: 5000 }
  )
}

/** The ids the overlay lists, in order. */
const rowIds = (page) =>
  page.$$eval(ROWS, (rows) => rows.map((row) => row.getAttribute('data-session-id')))

async function openSearch(page) {
  await page.keyboard.press('Meta+k')
  await page.waitForSelector(OVERLAY, { timeout: 5000 })
}

async function typeQuery(page, text) {
  const input = page.locator(`${OVERLAY} input`)
  await input.click()
  await input.fill('')
  await page.keyboard.type(text)
}

test('⌘K 打开：空查询列最近 12 场，⌘K 再按或 Esc 关闭', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await openSearch(page)
  await page.waitForSelector(`${ROWS}[data-session-id="s1"]`, { timeout: 5000 })
  const ids = await rowIds(page)
  assert.deepEqual(ids, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 's12'])

  await page.keyboard.press('Meta+k')
  await page.waitForSelector(OVERLAY, { state: 'detached', timeout: 5000 })

  await openSearch(page)
  await page.waitForSelector(OVERLAY, { timeout: 5000 })
  await page.keyboard.press('Escape')
  await page.waitForSelector(OVERLAY, { state: 'detached', timeout: 5000 })
})

test('标题查询与正文查询：行内容、摘要与命中标记', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t)
  mkdirSync(SHOTS, { recursive: true })
  await openSearch(page)
  await page.waitForSelector(`${ROWS}[data-session-id="s1"]`, { timeout: 5000 })
  await page.screenshot({ path: join(SHOTS, 'empty-light.png') })

  // Title only: one row, no snippet, the project name and a date beside it.
  await typeQuery(page, '提纲')
  await page.waitForFunction(
    (selector) => {
      const rows = document.querySelectorAll(selector)
      return rows.length === 1 && rows[0].getAttribute('data-session-id') === 's2'
    },
    ROWS,
    { timeout: 5000 }
  )
  const titleRow = page.locator(`${ROWS}[data-session-id="s2"]`)
  assert.equal(await titleRow.locator('.quick-name').innerText(), '写作提纲')
  assert.equal(await titleRow.locator('.search-snippet').count(), 0)
  // s2 is loose; switching to s1's project in another scenario covers the name.

  // Content only: the same conversation, now with one line and the hit marked.
  await typeQuery(page, '重试三次')
  await page.waitForSelector(`${ROWS}[data-session-id="s2"] .search-snippet`, { timeout: 5000 })
  const rows = await rowIds(page)
  assert.deepEqual(rows, ['s2'])
  const snippet = page.locator(`${ROWS}[data-session-id="s2"] .search-snippet`)
  assert.equal(await snippet.locator('.search-hit').innerText(), '重试三次')
  const shown = await snippet.innerText()
  assert.match(shown, /mineru 的解析结果为空/, '摘要带着命中前后的文字')
  await page.screenshot({ path: join(SHOTS, 'results-light.png') })

  // An English content query ranks the English conversation.
  await typeQuery(page, 'bottleneck')
  await page.waitForSelector(`${ROWS}[data-session-id="s3"] .search-snippet`, { timeout: 5000 })
  assert.deepEqual(await rowIds(page), ['s3'])
  await app.screenshot('search-content-en')
})

test('正文命中按 Enter：打开对话、滚到那条消息并标出', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await openSearch(page)
  await typeQuery(page, '重试三次')
  // The recent list already holds s2; the snippet is what proves the filtered
  // answer has landed, so Enter acts on the row the test measured.
  await page.waitForSelector(`${ROWS}[data-session-id="s2"] .search-snippet`, { timeout: 5000 })
  assert.deepEqual(await rowIds(page), ['s2'])
  await page.keyboard.press('Enter')

  await page.waitForSelector(OVERLAY, { state: 'detached', timeout: 5000 })
  await page.waitForFunction(
    () => document.querySelector('.page-title')?.textContent?.includes('写作提纲'),
    undefined,
    { timeout: 10000 }
  )
  await page.waitForSelector('.msg.is-jump', { timeout: 5000 })
  const landed = page.locator('.msg.is-jump')
  assert.match(await landed.innerText(), /队列重试三次/)
  const inside = await page.evaluate(() => {
    const msg = document.querySelector('.msg.is-jump')
    const scroller = document.querySelector('.pane-scroll.page-scroll')
    if (!msg || !scroller) return false
    const a = msg.getBoundingClientRect()
    const b = scroller.getBoundingClientRect()
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1
  })
  assert.equal(inside, true, '命中的消息落在可见范围里')
})

test('点击一行和 Enter 一样：打开那场对话并关掉浮层', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await openSearch(page)
  await typeQuery(page, '提纲')
  const row = page.locator(`${ROWS}[data-session-id="s2"]`)
  await row.waitFor({ timeout: 5000 })
  await row.click()

  await page.waitForSelector(OVERLAY, { state: 'detached', timeout: 5000 })
  await page.waitForFunction(
    () => document.querySelector('.page-title')?.textContent?.includes('写作提纲'),
    undefined,
    { timeout: 10000 }
  )
  const active = await page.locator('.rail-item.is-active').getAttribute('data-session-id')
  assert.equal(active, 's2')
})

test('没有命中：行区域显示「无结果」', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  mkdirSync(SHOTS, { recursive: true })
  await openSearch(page)
  await typeQuery(page, 'zzz这个词不存在')
  await page.waitForSelector(`${OVERLAY} .quick-empty`, { timeout: 5000 })
  assert.equal(await page.locator(`${OVERLAY} .quick-empty`).innerText(), '无结果')
  assert.equal(await page.locator(ROWS).count(), 0)
  await page.screenshot({ path: join(SHOTS, 'none-light.png') })
})

test('行高：拉丁与中文标题的一行行等高，摘要行固定两行', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await openSearch(page)
  await page.waitForSelector(`${ROWS}[data-session-id="s1"]`, { timeout: 5000 })
  await still(page, OVERLAY)

  // Twelve mixed titles, five of them Latin: every row is one line box and the
  // title sits at the same offset, whatever font the fallback picked.
  const rows = await page.$$eval(ROWS, (list) =>
    list.map((row) => {
      const line = row.querySelector('.search-line')
      const name = row.querySelector('.quick-name')
      const box = row.getBoundingClientRect()
      const title = name.getBoundingClientRect()
      return {
        title: name.textContent,
        height: box.height,
        lineTop: line.getBoundingClientRect().top - box.top,
        titleTop: title.top - box.top,
        titleHeight: title.height
      }
    })
  )
  const spread = (values) => Math.max(...values) - Math.min(...values)
  assert.ok(rows.some((row) => /[A-Za-z]/.test(row.title)), '有拉丁标题')
  assert.ok(rows.some((row) => /[\u4e00-\u9fff]/.test(row.title)), '有中文标题')
  assert.ok(
    spread(rows.map((row) => row.height)) <= 0.5,
    `一行行等高：${rows.map((row) => row.height.toFixed(2)).join(', ')}`
  )
  assert.ok(
    spread(rows.map((row) => row.titleTop)) <= 0.5,
    `标题在同一基线上：${rows.map((row) => row.titleTop.toFixed(2)).join(', ')}`
  )
  assert.ok(spread(rows.map((row) => row.titleHeight)) <= 0.5, '标题行盒一致')

  // A query that answers in content: several two-line rows, all the same box.
  // Every English title also holds an 'e', so the term has to be one the titles
  // do not: 'the' occurs in two bodies and in no title.
  await typeQuery(page, 'the')
  await page.waitForSelector(`${ROWS} .search-snippet`, { timeout: 5000 })
  await page.waitForFunction(
    (selector) => document.querySelectorAll(`${selector} .search-snippet`).length >= 2,
    ROWS,
    { timeout: 5000 }
  )
  await still(page, OVERLAY)
  const snippets = await page.$$eval(`${ROWS}.search-row`, (list) =>
    list.map((row) => row.getBoundingClientRect().height)
  )
  assert.ok(snippets.length >= 2)
  assert.ok(
    spread(snippets) <= 0.5,
    `摘要行等高：${snippets.map((value) => value.toFixed(2)).join(', ')}`
  )
  assert.ok(snippets[0] > rows[0].height, '摘要行比一行行高')
})

test('几何：与 ⌘P 同一尺寸、同一行高，每行中心命中自己', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  // ⌘P only exists inside a project: s1 is seeded into one, and open at boot.
  await switchTo(page, 's1')
  await page.keyboard.press('Meta+p')
  const finder = '.quick[aria-label="搜索文件"]'
  await page.waitForSelector(finder, { timeout: 5000 })
  // An empty ⌘P lists files already read in this project, and a fresh profile
  // has none; a query reaches the index instead.
  await page.locator(`${finder} input`).click()
  await page.keyboard.type('notes')
  await page.waitForSelector(`${finder} .quick-row`, { timeout: 10000 })
  await still(page, finder)
  const finderBox = await page.locator(finder).boundingBox()
  const finderRow = await page.locator(`${finder} .quick-row`).first().boundingBox()

  await page.keyboard.press('Escape')
  await page.waitForSelector(finder, { state: 'detached', timeout: 5000 })

  await openSearch(page)
  await page.waitForSelector(`${ROWS}[data-session-id="s1"]`, { timeout: 5000 })
  await still(page, OVERLAY)
  // The panel's height follows its rows, so the comparison is with the same
  // content: one title hit, one line, exactly like the one file ⌘P found.
  await typeQuery(page, '提纲')
  await page.waitForFunction(
    (selector) => document.querySelectorAll(selector).length === 1,
    ROWS,
    { timeout: 5000 }
  )
  await still(page, OVERLAY)
  const searchBox = await page.locator(OVERLAY).boundingBox()
  const searchRow = await page.locator(ROWS).first().boundingBox()
  const near = (a, b) => Math.abs(a - b) <= 1
  assert.ok(near(finderBox.width, searchBox.width), `宽 ${finderBox.width} vs ${searchBox.width}`)
  assert.ok(near(finderBox.height, searchBox.height), `高 ${finderBox.height} vs ${searchBox.height}`)
  assert.ok(near(finderBox.x, searchBox.x), `左沿 ${finderBox.x} vs ${searchBox.x}`)
  assert.ok(near(finderBox.y, searchBox.y), `顶边 ${finderBox.y} vs ${searchBox.y}`)
  assert.ok(near(finderRow.height, searchRow.height), `行高 ${finderRow.height} vs ${searchRow.height}`)

  // Content rows grow one line; every row's centre still belongs to that row.
  await typeQuery(page, '队列')
  await page.waitForSelector(`${ROWS} .search-snippet`, { timeout: 5000 })
  const misses = await page.evaluate((selector) => {
    const out = []
    for (const row of document.querySelectorAll(selector)) {
      const box = row.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      if (!hit || hit.closest('.quick-row') !== row)
        out.push({
          id: row.getAttribute('data-session-id'),
          at: hit ? `${hit.tagName}.${hit.className}` : 'none'
        })
    }
    return out
  }, ROWS)
  assert.deepEqual(misses, [])
})

test('文件开着时 ⌘K 照样打开', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await switchTo(page, 's1')
  // The middle column shows a project file instead of the conversation.
  await page.locator(`[data-browser-anchor="${PROJECT_ID}"]`).click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head', { timeout: 5000 })
  await openSearch(page)
  await page.waitForSelector(`${ROWS}[data-session-id="s2"]`, { timeout: 5000 })
  assert.match(await page.locator(OVERLAY).getAttribute('aria-label'), /搜索对话/)
})

test('深色下的三张截图', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, { theme: 'dark', label: 'search-dark' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, {
    timeout: 5000
  })
  mkdirSync(SHOTS, { recursive: true })

  await openSearch(page)
  await page.waitForSelector(`${ROWS}[data-session-id="s1"]`, { timeout: 5000 })
  await page.screenshot({ path: join(SHOTS, 'empty-dark.png') })

  await typeQuery(page, '重试三次')
  await page.waitForSelector(`${ROWS}[data-session-id="s2"] .search-snippet`, { timeout: 5000 })
  await page.screenshot({ path: join(SHOTS, 'results-dark.png') })

  await typeQuery(page, 'zzz这个词不存在')
  await page.waitForSelector(`${OVERLAY} .quick-empty`, { timeout: 5000 })
  await page.screenshot({ path: join(SHOTS, 'none-dark.png') })
})

test('300 场对话：预热后搜索 100 ms 内答复', { timeout: 90_000 }, async (t) => {
  const app = await launchApp({
    label: 'search-large',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const now = Date.now()
      for (let index = 0; index < 300; index += 1) {
        const id = `bulk-${String(index).padStart(3, '0')}`
        await writeSession(
          userData,
          conversation(
            id,
            index % 2 ? `预算讨论 ${index}` : `Budget thread ${index}`,
            now - index * 60_000,
            [`第 ${index} 场的正文，提到预算与队列。`, 'The budget queue runs once a minute.']
          )
        )
      }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 30000 })

  // The backend under the overlay, measured where it runs: the first query
  // reads 300 files, the next one answers from the mtime cache.
  const timings = await page.evaluate(async () => {
    const time = async (query) => {
      const started = performance.now()
      const rows = await window.api.searchSessions(query)
      return { ms: performance.now() - started, rows: rows.length }
    }
    const cold = await time('没有命中的词')
    const warm = await time('预算')
    return { cold, warm }
  })
  console.log('search timings', timings)
  assert.ok(timings.cold.rows === 0)
  assert.equal(timings.warm.rows, MAX_ROWS_FOR_TEST, '一半的对话命中，最多 50 行')
  assert.ok(timings.warm.ms < 100, `预热后 ${timings.warm.ms.toFixed(1)} ms`)

  // And through the overlay: a body-only term comes back as content rows with
  // snippets, still one row per conversation and still capped.
  await openSearch(page)
  await typeQuery(page, '队列')
  await page.waitForSelector(`${ROWS} .search-snippet`, { timeout: 5000 })
  const rows = await page.locator(ROWS).count()
  assert.equal(rows, MAX_ROWS_FOR_TEST)
})
