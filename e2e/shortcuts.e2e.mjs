import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  makeSession,
  projectRow,
  settingsFor,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { gone, launchApp } from './harness.mjs'

/**
 * The keyboard layer, end to end: every item is pressed through the native menu
 * (the real accelerator owner) and through a key where the harness can send
 * one, against seeded data whose rail has loose rows, three project groups and
 * folded groups.
 */

const SHOTS = '/tmp/aside-e2e/shots/keys'
const COMPOSER = '.composer-page textarea.composer-input'

const node = (id, role, content, at) => ({ id, role, content, createdAt: at })

function conversation(id, title, updatedAt, messages, projectId) {
  const nodes = {}
  const nodeIds = []
  messages.forEach((text, index) => {
    const nid = `${id}-n${index + 1}`
    const role = index % 2 === 0 ? 'user' : 'assistant'
    nodes[nid] = node(nid, role, text, updatedAt + index)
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

const PROJECTS = [
  { id: 'p1', name: '论文一' },
  { id: 'p2', name: '论文二' },
  { id: 'p3', name: '论文三' }
]

/** A long conversation with the same word exactly twice, far apart. */
function finder(updatedAt) {
  const messages = []
  for (let index = 0; index < 40; index += 1) {
    const marked = index === 1 || index === 37
    messages.push(
      marked
        ? `第 ${index + 1} 段：needleword 只在这里出现一次，前后都是普通句子。`
        : `第 ${index + 1} 段：这是一段很长的正文，用来把对话撑到需要滚动，里面没有任何要找的词。`
    )
  }
  return conversation('FIND', '长对话查找', updatedAt, messages, 'p3')
}

async function seed({ userData, folder, fake }, activeSessionId, theme) {
  await writeSettings(userData, {
    ...settingsFor({ baseURL: fake.baseURL }),
    preferences: { theme },
    activeSessionId
  })
  // `writeProject` writes one row; the rail has three groups here.
  await writeFile(
    join(userData, 'projects.json'),
    JSON.stringify(PROJECTS.map((project) => projectRow({ ...project, root: folder })), null, 2)
  )
  const now = Date.now()
  const minute = 60_000
  const rows = [
    conversation('L1', 'needleword 在左栏', now - minute, ['问题一', '回答一'], undefined),
    conversation('L2', '散的第二场', now - 2 * minute, ['问题二', '回答二'], undefined),
    conversation('L3', '散的第三场', now - 3 * minute, ['问题三', '回答三'], undefined),
    conversation('A1', '甲项目第一场', now - 4 * minute, ['甲一问题', '甲一回答'], 'p1'),
    conversation('A2', '甲项目第二场', now - 5 * minute, ['甲二问题', '甲二回答'], 'p1'),
    conversation('B1', '乙项目第一场', now - 6 * minute, ['乙一问题', '乙一回答'], 'p2'),
    finder(now - 7 * minute)
  ]
  for (const session of rows) await writeSession(userData, session)
}

async function boot(t, { active = 'L1', theme = 'light', label = 'keys' } = {}) {
  const app = await launchApp({ label, seed: (input) => seed(input, active, theme) })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  // All seven seeded rows are drawn, and the rail's passive effect has published
  // their order before a key press reads it.
  await page.waitForFunction(() => document.querySelectorAll('.rail-item').length === 7, undefined, {
    timeout: 20000
  })
  await page.waitForTimeout(100)
  return { app, page }
}

/** Press a native menu item by its label, the way the reader's accelerator lands. */
async function clickMenu(app, label) {
  const found = await app.app.evaluate(({ Menu }, wanted) => {
    const walk = (items) => {
      for (const item of items) {
        if (item.label === wanted) {
          item.click()
          return true
        }
        if (item.submenu && walk(item.submenu.items)) return true
      }
      return false
    }
    return walk(Menu.getApplicationMenu().items)
  }, label)
  assert.equal(found, true, `菜单里没有「${label}」`)
}

const activeId = (page) =>
  page.locator('.rail-item.is-active').first().getAttribute('data-session-id')

async function waitActive(page, id, timeout = 10000) {
  await page.waitForFunction(
    (wanted) => document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id') === wanted,
    id,
    { timeout }
  )
}

const railCount = (page) => page.locator('.rail-item').count()

test('⌘N：菜单新建一场松散的对话并聚焦输入框；空对话里再按只聚焦', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t)
  const before = await railCount(page)
  await clickMenu(app, '新对话')
  await page.waitForFunction(
    (count) => document.querySelectorAll('.rail-item').length === count + 1,
    before,
    { timeout: 10000 }
  )
  const created = await activeId(page)
  assert.ok(created && !['L1', 'L2', 'L3', 'A1', 'A2', 'B1', 'FIND'].includes(created))
  assert.equal(
    await page.locator(`.rail-item[data-session-id="${created}"]`).locator('.rail-item-nested').count(),
    0,
    '新对话落在散的列表里，和左栏 + 一样'
  )
  await page.waitForFunction(
    () => document.querySelector('.composer-page textarea.composer-input') === document.activeElement,
    undefined,
    { timeout: 10000 }
  )

  // Already empty: the same press must not make a second empty conversation.
  await page.keyboard.press('Meta+n')
  await page.waitForTimeout(400)
  assert.equal(await railCount(page), before + 1)
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'composer-input')
})

test('⌥⌘↓/↑ 走可见顺序，折叠的项目组被跳过，两端不绕回', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t)
  await waitActive(page, 'L1')

  await page.keyboard.press('Meta+Alt+ArrowDown')
  await waitActive(page, 'L2')
  // A key and a menu press of the same command within the pairing window are
  // one press by design; a reader reaching for the menu takes longer than this.
  await page.waitForTimeout(300)
  await clickMenu(app, '下一个对话')
  await waitActive(page, 'L3')

  // Fold 甲项目 (p1): its two rows leave the visible order.
  const row = page.locator('.rail-project-row', { hasText: '论文一' })
  await row.locator('.rail-chevron-end').click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('.rail-project-row .rail-chevron-end[aria-expanded="false"]')
        ?.closest('.rail-project-row')
        ?.textContent?.includes('论文一'),
    undefined,
    { timeout: 5000 }
  )
  // The rail publishes the new visible order in its passive effect.
  await page.waitForTimeout(300)

  // Up runs back through the loose list, then into the projects that are still
  // open (p1's two rows stay out of the order).
  await page.keyboard.press('Meta+Alt+ArrowUp')
  await waitActive(page, 'L2')
  await page.keyboard.press('Meta+Alt+ArrowUp')
  await waitActive(page, 'L1')
  await page.keyboard.press('Meta+Alt+ArrowUp')
  await waitActive(page, 'FIND')
  await page.keyboard.press('Meta+Alt+ArrowUp')
  await waitActive(page, 'B1')

  // The first visible row is the top: one more press has nowhere to go.
  await page.keyboard.press('Meta+Alt+ArrowUp')
  await page.waitForTimeout(400)
  assert.equal(await activeId(page), 'B1')
})

test('⌘W 依次关分支、关文件，窗口留着', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { active: 'A1' })
  await waitActive(page, 'A1')

  // The floating find bar is the first thing ⌘W takes.
  await page.keyboard.press('Meta+f')
  await page.waitForSelector('.find-bar', { timeout: 5000 })
  await page.keyboard.press('Meta+w')
  await gone(page, '.find-bar', 5000)

  await page.locator('.msg-reply .fork-glyph').last().click()
  await page.waitForSelector('.margin .composer-margin textarea.composer-input', { timeout: 10000 })

  await page.keyboard.press('Meta+w')
  await gone(page, '.margin', 6000)

  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head', { timeout: 10000 })

  await page.keyboard.press('Meta+w')
  await gone(page, '.file-head', 6000)
  await page.waitForSelector('.composer-page', { timeout: 10000 })
  assert.equal(page.isClosed(), false, '窗口没有关')
  const windows = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  assert.equal(windows, 1)
})

test('⌘F 在长对话里查找：计数不含自己的输入，⌘G 前进并滚动，Esc 清除', { timeout: 60_000 }, async (t) => {
  mkdirSync(SHOTS, { recursive: true })
  const { app, page } = await boot(t, { active: 'FIND' })
  await waitActive(page, 'FIND')

  await page.keyboard.press('Meta+f')
  await page.waitForSelector('.find-bar', { timeout: 5000 })
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '查找',
    undefined,
    { timeout: 5000 }
  )

  await page.keyboard.type('needleword')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '1/2',
    undefined,
    { timeout: 10000 }
  )
  await page.screenshot({ path: join(SHOTS, 'find-light.png') })

  // The same word is in a rail title; only the message bodies are searchable.
  assert.ok(
    (await page.locator('.rail-title', { hasText: 'needleword' }).count()) >= 1,
    '左栏里有同名词'
  )
  const highlights = await page.evaluate(() => ({
    all: CSS.highlights.get('find')?.size ?? 0,
    current: CSS.highlights.get('find-current')?.size ?? 0
  }))
  assert.deepEqual(highlights, { all: 2, current: 1 }, '两处命中，当前一处')

  const before = await page.evaluate(
    () => document.querySelector('.pane-scroll.page-scroll')?.scrollTop ?? 0
  )
  await page.keyboard.press('Meta+g')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '2/2',
    undefined,
    { timeout: 10000 }
  )
  await page.waitForFunction(
    (top) => (document.querySelector('.pane-scroll.page-scroll')?.scrollTop ?? 0) > top + 10,
    before,
    { timeout: 10000 }
  )

  await page.keyboard.press('Escape')
  await gone(page, '.find-bar', 5000)
  assert.equal(
    await page.evaluate(() => CSS.highlights.get('find') ?? null),
    null,
    'Esc 把全部高亮也清掉'
  )

  // The menu's 查找… takes the same road. A fresh search, not the old one: the
  // count starts at the first match again.
  await clickMenu(app, '查找…')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '1/2',
    undefined,
    { timeout: 10000 }
  )
  assert.equal(await page.locator('.find-bar input').inputValue(), 'needleword')

  // A conversation switch closes the bar and takes its highlights with it.
  await page.keyboard.press('Meta+Alt+ArrowUp')
  await gone(page, '.find-bar', 5000)
  await page.waitForFunction(() => CSS.highlights.get('find') === undefined, undefined, {
    timeout: 5000
  })
})

test('查找输入框是普通搜索框；IME 组合只在提交时搜一次', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, { active: 'FIND' })
  await page.keyboard.press('Meta+f')
  await page.waitForSelector('.find-bar', { timeout: 5000 })
  const input = page.locator('.find-bar input')
  assert.equal(await input.getAttribute('type'), 'search', '不是密码框，输入法不会被安全输入关掉')

  const cdp = await page.context().newCDPSession(page).catch(() => null)
  if (cdp) {
    await cdp.send('Input.imeSetComposition', {
      text: 'needle',
      selectionStart: 6,
      selectionEnd: 6
    })
    // Composing text is not the query yet: there is no count to show for it.
    await page.waitForTimeout(250)
    const during = await page.locator('.find-count').innerText().catch(() => null)
    assert.ok(during === null || during === '0', `组合中不搜索（计数为 ${during}）`)
    await cdp.send('Input.insertText', { text: 'needleword' })
  } else {
    await page.keyboard.insertText('needleword')
  }
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '1/2',
    undefined,
    { timeout: 10000 }
  )
  assert.equal(await input.inputValue(), 'needleword')
})

test('⌘L 聚焦所在栏的输入框：中栏，或最后用的右栏', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, { active: 'A1' })
  await page.locator('.page-title').click()
  await page.keyboard.press('Meta+l')
  await page.waitForFunction(
    () => document.activeElement?.closest('.composer-page') !== null,
    undefined,
    { timeout: 5000 }
  )

  await page.locator('.msg-reply .fork-glyph').last().click()
  await page.waitForSelector('.margin .composer-margin textarea.composer-input', { timeout: 10000 })
  await page.locator('.margin .composer-margin textarea.composer-input').click()
  await page.locator('.margin .crumbs').click()
  await page.keyboard.press('Meta+l')
  await page.waitForFunction(
    () => document.activeElement?.closest('.composer-margin') !== null,
    undefined,
    { timeout: 5000 }
  )

  await page.locator('.page-title').click()
  await page.keyboard.press('Meta+l')
  await page.waitForFunction(
    () => document.activeElement?.closest('.composer-page') !== null,
    undefined,
    { timeout: 5000 }
  )
})

test('模态开着时，导航与新建都不动', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { active: 'A1' })
  const before = await railCount(page)
  // Deleting a conversation no longer asks; removing a project still does, and
  // that confirm is what this scenario keeps the page under.
  const project = page.locator('.rail-project-row').first()
  await project.hover()
  await project.locator('.rail-more').click()
  await page.waitForSelector('.rail-menu', { timeout: 5000 })
  await page.getByRole('menuitem', { name: '移除项目' }).click()
  await page.waitForSelector('.scrim-confirm', { timeout: 5000 })

  await page.keyboard.press('Meta+Alt+ArrowDown')
  await page.waitForTimeout(400)
  assert.equal(await activeId(page), 'A1')
  await page.keyboard.press('Meta+n')
  await page.waitForTimeout(400)
  assert.equal(await railCount(page), before)
  await page.keyboard.press('Escape')
  await gone(page, '.scrim-confirm', 5000)

  await clickMenu(app, '设置…')
  await page.waitForSelector('.sheet[role="dialog"]', { timeout: 10000 })
  await page.keyboard.press('Meta+Alt+ArrowDown')
  await page.waitForTimeout(400)
  assert.equal(await activeId(page), 'A1')
  await page.keyboard.press('Escape')
  await gone(page, '.sheet[role="dialog"]', 5000)
})

test('⌘F 在打开的文字文件里查找', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, { active: 'A1' })
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head', { timeout: 10000 })
  await page.keyboard.press('Meta+f')
  await page.waitForSelector('.find-bar', { timeout: 5000 })
  await page.keyboard.type('线性代数')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '1/1',
    undefined,
    { timeout: 10000 }
  )
  await page.keyboard.press('Escape')
  await gone(page, '.find-bar', 5000)
})

test('流式回答：查找随新文字重跑，不打断当前命中', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { active: 'FIND' })
  await page.keyboard.press('Meta+f')
  await page.waitForSelector('.find-bar', { timeout: 5000 })
  await page.keyboard.type('streammark')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '0',
    undefined,
    { timeout: 5000 }
  )

  // The answer keeps arriving after the search was made; the observer walks
  // the roots again and the new word joins the count.
  app.fake.plan({ text: '一段回答，里面出现 streammark 这个词。', chunks: 10, delay: 150 })
  await page.locator(COMPOSER).click()
  await page.locator(COMPOSER).fill('写一段')
  await page.locator(COMPOSER).press('Enter')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '1/1',
    undefined,
    { timeout: 15000 }
  )
  await page.waitForFunction(
    () => (CSS.highlights.get('find')?.size ?? 0) === 1,
    undefined,
    { timeout: 5000 }
  )
})

test('深色下的查找条截图', { timeout: 60_000 }, async (t) => {
  mkdirSync(SHOTS, { recursive: true })
  const { page } = await boot(t, { active: 'FIND', theme: 'dark', label: 'keys-dark' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, {
    timeout: 5000
  })
  await waitActive(page, 'FIND')
  await page.keyboard.press('Meta+f')
  await page.waitForSelector('.find-bar', { timeout: 5000 })
  await page.keyboard.type('needleword')
  await page.waitForFunction(
    () => document.querySelector('.find-count')?.textContent === '1/2',
    undefined,
    { timeout: 10000 }
  )
  await page.screenshot({ path: join(SHOTS, 'find-dark.png') })
})
