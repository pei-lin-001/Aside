import assert from 'node:assert/strict'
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
  writeSettings
} from './fixtures.mjs'
import { frames, launchApp, settled, switchTo } from './harness.mjs'

/**
 * The shell's polish batch, read from the window rather than from a screenshot:
 * the rail's group order, hover against the current conversation, the empty
 * states in ⌘P and 用量, the project browser surviving a closed file, and the
 * project menu's wording.
 */

const SHOTS = '/tmp/aside-e2e/shots/fix-shell'
const ago = (seconds) => Date.now() - seconds * 1000

async function seed({ userData, fake }) {
  const folder = await makeProjectFolder('shell-polish')
  await writeFile(join(folder, 'notes.md'), '# 笔记\n\n第二段：把合同变换与惯性定理从头理一遍。\n')
  await writeSettings(userData, {
    ...settingsFor({ baseURL: fake.baseURL }),
    activeSessionId: 'today',
    preferences: { theme: 'system' }
  })
  await writeProject(userData, projectRow({ id: 'p1', name: '表征学习', root: folder }))
  const rows = [
    ['today', '今天的对话', ago(60)],
    ['yesterday', '昨天的对话', ago(26 * 3600)],
    ['week', '前天的对话', ago(3 * 24 * 3600)],
    ['older', '上个月的对话', ago(30 * 24 * 3600)],
    ['project', '项目里的对话', ago(120), 'p1']
  ]
  for (const [id, title, at, projectId] of rows) {
    await writeSession(
      userData,
      makeSession({ id, title, createdAt: at, updatedAt: at, ...(projectId ? { projectId } : {}) })
    )
  }
  await writeSession(
    userData,
    {
      ...makeSession({ id: 'pinned', title: '置顶的对话', createdAt: ago(5000), updatedAt: ago(5000) }),
      pinnedAt: 1
    }
  )
  return { folder }
}

async function boot(t) {
  const app = await launchApp({ seed, label: 'shell-polish' })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('.rail-item').length >= 6, undefined, {
    timeout: 15000
  })
  await frames(page, 2)
  return { app, page }
}

const railBg = (page) =>
  page.evaluate(() => {
    const active = document.querySelector('.rail-item.is-active')
    const hover = document.querySelector('.rail-item:hover')
    return {
      active: active ? getComputedStyle(active).backgroundColor : null,
      hover: hover ? getComputedStyle(hover).backgroundColor : null
    }
  })

test('左栏：项目在前，散对话按今天/昨天/7 天内/更早分组，置顶单独一组', { timeout: 90_000 }, async (t) => {
  const { page } = await boot(t)
  await switchTo(page, 'today')
  const labels = (await page.locator('.rail-label-text').allInnerTexts()).map((text) => text.trim())
  assert.deepEqual(labels, ['项目', '置顶', '今天', '昨天', '7 天内', '更早'], 'rail groups, top to bottom')
  assert.equal(await page.locator('.rail-entry-count').count(), 0, '文稿 0 不显示计数')
})

test('悬停与选中是两种底色，浅色深色都分得开', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await switchTo(page, 'today')
  await page.locator('.rail-item[data-session-id="yesterday"]').hover()
  await page.waitForTimeout(250)
  const light = await railBg(page)
  assert.ok(light.active && light.hover, 'both states are on screen')
  assert.notEqual(light.hover, light.active, `hover and active differ in light (${light.hover})`)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(500)
  const dark = await railBg(page)
  assert.ok(dark.active && dark.hover, 'both states are on screen in dark')
  assert.notEqual(dark.hover, dark.active, `hover and active differ in dark (${dark.hover})`)
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, 'rail-dark.png') })
})

test('⌘P 没有最近文件时说明状态；项目浏览器在文件关闭后回来', { timeout: 90_000 }, async (t) => {
  const { page } = await boot(t)
  await switchTo(page, 'project')
  await page.locator('.composer-page textarea.composer-input').click()
  await page.keyboard.press('Meta+p')
  await page.waitForSelector('.quick', { timeout: 8000 })
  await page.waitForFunction(
    () => document.querySelector('.doc-empty')?.textContent?.trim() === '无最近文件',
    undefined,
    { timeout: 8000 }
  )
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, 'quick-open-empty.png') })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)

  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 8000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head .file-name', { timeout: 8000 })
  await page.locator('.file-head .close').click()
  await page.waitForSelector('.file-head', { state: 'detached', timeout: 8000 })
  await page.waitForSelector('.browser .doc-row', { timeout: 8000 })
  const rows = await page.locator('.browser .doc-row').count()
  assert.ok(rows >= 1, 'the project browser is back with the folder it was showing')
  await settled(page)
  await page.screenshot({ path: join(SHOTS, 'browser-after-close.png') })
})

test('项目菜单的移除项带省略号并是危险色', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await switchTo(page, 'project')
  const row = page.locator('.rail-project-row').filter({ hasText: '表征学习' })
  await row.hover()
  await row.locator('.rail-more').click()
  await page.waitForSelector('.rail-menu', { timeout: 5000 })
  const item = page.locator('.rail-menu [role="menuitem"]', { hasText: '移除项目' })
  assert.equal((await item.innerText()).trim(), '移除项目…', 'the label says a dialog follows')
  assert.ok((await item.getAttribute('class'))?.includes('is-danger'), 'it is the danger item')
})

test('用量页没有记录时统计与图表都说暂无', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t)
  await page.locator('.rail-foot .ghost').click()
  await page.waitForSelector('.sheet', { timeout: 10000 })
  await page.locator('.sheet-nav-item', { hasText: '用量' }).click()
  await page.waitForTimeout(400)
  const values = await page.locator('.stats .stat dd').allInnerTexts()
  assert.deepEqual(values.map((value) => value.trim()), ['暂无', '暂无', '暂无', '暂无'])
  assert.equal((await page.locator('.sheet-page .chart-empty').innerText()).trim(), '暂无')
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, 'usage-empty.png') })
})
