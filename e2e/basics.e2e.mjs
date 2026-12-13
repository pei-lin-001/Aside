import assert from 'node:assert/strict'
import { mkdir, readFile, realpath, rm, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, launchApp, railRow, switchTo, waitForIdle } from './harness.mjs'

/**
 * The four gaps this change closes, each through the entry a reader uses:
 * a real drop with a real oversized File, a provider that answers 503 then
 * normally, a dialog's Tab cycle, and the Help menu's one item.
 */

const FILES = `/tmp/aside-e2e/basics-fixtures-${process.pid}`

async function boot(t, { label, seed }) {
  const app = await launchApp({
    label,
    seed: async (input) => {
      const settings = settingsFor({ baseURL: input.fake.baseURL })
      settings.activeSessionId = 'c1'
      await writeSettings(input.userData, settings)
      await writeSession(input.userData, makeSession({ id: 'c1', title: '测试对话' }))
      if (seed) await seed(input)
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** A sparse file: the size is real, the disk blocks are not. */
async function sparseFile(path, size) {
  await mkdir(FILES, { recursive: true })
  await writeFile(path, '')
  await truncate(path, size)
}

test('超限附件在读之前被拒，同一批的小文件照常进托盘', { timeout: 60_000 }, async (t) => {
  const big = join(FILES, 'big.pdf')
  const small = join(FILES, 'note.txt')
  await sparseFile(big, 21 * 1024 * 1024)
  await writeFile(small, '一小段附带的笔记\n')
  t.after(() => rm(FILES, { recursive: true, force: true }))

  const { app, page } = await boot(t, { label: 'attach' })
  try {
    // A real <input type=file> hands Playwright's browser-generated Files (with
    // the sparse file's real size) to the same drop handler a pointer uses.
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.id = 'e2e-drop-input'
      input.style.display = 'none'
      document.body.append(input)
    })
    await page.setInputFiles('#e2e-drop-input', [big, small])
    const sizes = await page.evaluate(() =>
      Array.from(document.querySelector('#e2e-drop-input').files).map((file) => ({
        name: file.name,
        size: file.size
      }))
    )
    assert.deepEqual(sizes, [
      { name: 'big.pdf', size: 21 * 1024 * 1024 },
      { name: 'note.txt', size: Buffer.byteLength('一小段附带的笔记\n') }
    ])

    await page.evaluate(() => {
      const input = document.querySelector('#e2e-drop-input')
      const transfer = new DataTransfer()
      for (const file of input.files) transfer.items.add(file)
      const target = document.querySelector('.pane-frame')
      target.dispatchEvent(
        new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true })
      )
      target.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
      )
    })

    // The refusal line appears at once, before any read could finish.
    await page.waitForSelector('.notice-text', { timeout: 5000 })
    const notice = await page.locator('.notice-text').innerText()
    assert.match(notice, /big\.pdf/)
    assert.match(notice, /超过 20 MB/)

    // One chip, the small one; the oversized file never entered the tray.
    await page.waitForFunction(
      () => document.querySelectorAll('.attach-chip').length === 1,
      undefined,
      { timeout: 10000 }
    )
    const tray = await page.locator('.attach-tray').innerText()
    assert.match(tray, /note\.txt/)
    assert.doesNotMatch(tray, /big\.pdf/)
    assert.equal(await page.locator('.attach-chip', { hasText: 'big.pdf' }).count(), 0)
  } catch (error) {
    console.log(await app.screenshot('attach-fail'))
    throw error
  }
})

test('503 自动重试一次后回答正常完成，状态写着重试 1/2', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'retry-503' })
  try {
    await page.evaluate(() => {
      window.__liveLabels = []
      const read = () => {
        // The retry row is written as one plain line (no cross-fade), the other
        // live labels swap through two layers; both are read the same way.
        const live = document.querySelector('.process-live-label')
        const label = live?.querySelector('.swap-text-in')?.textContent ?? live?.textContent
        if (label && window.__liveLabels.at(-1) !== label) window.__liveLabels.push(label)
      }
      new MutationObserver(read).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true
      })
    })
    app.fake.plan(
      { error: { status: 503, body: JSON.stringify({ error: { message: 'overloaded' } }) } },
      { text: '重试之后的回答到了。', chunks: 2 }
    )
    await ask(page, '会失败一次的问题')
    await waitForIdle(page, 25000)

    const answer = await page.locator('.msg-reply .prose').last().innerText()
    assert.match(answer, /重试之后的回答到了/)
    assert.equal(app.fake.turns().length, 2, '第一次 503，第二次成功')
    const labels = await page.evaluate(() => window.__liveLabels)
    // The retry row says why before it says what: the failure's short line, then
    // the attempt. The old bare 「重试 1/2」 is still in it, after the reason.
    assert.ok(
      labels.some((label) => label.includes('重试 1/2')),
      `等待标签出现过：${labels.join(' / ')}`
    )
    assert.ok(
      labels.some((label) => /· 重试 1\/2/.test(label)),
      `重试前面写着原因：${labels.join(' / ')}`
    )
  } catch (error) {
    console.log(await app.screenshot('retry-503-fail'))
    throw error
  }
})

test('重试等待中按停止：不再发第二次请求', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'retry-stop' })
  try {
    app.fake.plan(
      { error: { status: 503, body: JSON.stringify({ error: { message: 'overloaded' } }) } },
      { text: '这个回答不该出现。', chunks: 2 }
    )
    await ask(page, '等到重试就停止')
    await page.waitForSelector('.send-stop', { timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.process-live-label')?.textContent?.includes('重试'),
      undefined,
      { timeout: 5000 }
    )
    await page.locator('.send-stop').click()
    await waitForIdle(page, 10000)
    // Past the 1 s backoff: a second attempt would have arrived by now.
    await page.waitForTimeout(1500)
    assert.equal(app.fake.turns().length, 1, '停止后没有再发请求')
    await page.waitForSelector('.msg-error', { timeout: 5000 })
    const error = await page.locator('.msg-error').innerText()
    assert.match(error, /已停止生成/)
  } catch (error) {
    console.log(await app.screenshot('retry-stop-fail'))
    throw error
  }
})

test('两次重试都失败，错误照常显示一次', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'retry-all' })
  try {
    const down = { error: { status: 503, body: JSON.stringify({ error: { message: 'overloaded' } }) } }
    app.fake.plan(down, down, down)
    await ask(page, '一直失败的问题')
    await waitForIdle(page, 20000)
    assert.equal(app.fake.turns().length, 3, '第一次加两次重试')
    await page.waitForSelector('.msg-error', { timeout: 5000 })
    assert.equal(await page.locator('.msg-error').count(), 1)
    assert.match(await page.locator('.msg-error').innerText(), /暂时不可用/)
  } catch (error) {
    console.log(await app.screenshot('retry-all-fail'))
    throw error
  }
})

test('401 不自动重试，错误照常显示', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'retry-401' })
  try {
    app.fake.plan({
      error: { status: 401, body: JSON.stringify({ error: { message: 'invalid api key' } }) }
    })
    await ask(page, '不该重试的问题')
    await waitForIdle(page, 20000)
    await page.waitForSelector('.msg-error', { timeout: 5000 })
    const error = await page.locator('.msg-error').innerText()
    assert.match(error, /拒绝了 Key/)
    assert.equal(app.fake.turns().length, 1, '401 只请求了一次')
  } catch (error) {
    console.log(await app.screenshot('retry-401-fail'))
    throw error
  }
})

const inside = (page, selector) =>
  page.evaluate((sel) => {
    const panel = document.querySelector(sel)
    return Boolean(panel && panel.contains(document.activeElement))
  }, selector)

test('设置面板连按 Tab 15 次焦点不出去，Esc 回到设置按钮', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, { label: 'focus-settings' })
  try {
    const trigger = page.locator('.rail-foot button')
    await trigger.click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
    for (let press = 1; press <= 15; press += 1) {
      await page.keyboard.press('Tab')
      assert.equal(await inside(page, '.sheet'), true, `第 ${press} 次 Tab 后焦点在设置面板内`)
    }
    // Shift+Tab also wraps inside.
    for (let press = 1; press <= 5; press += 1) {
      await page.keyboard.press('Shift+Tab')
      assert.equal(await inside(page, '.sheet'), true, `第 ${press} 次 Shift+Tab 仍在面板内`)
    }
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim())
    assert.equal(focused, '设置', 'Esc 后焦点回到设置按钮')
  } catch (error) {
    console.log(await app.screenshot('focus-settings-fail'))
    throw error
  }
})

test('确认框连按 Tab 15 次焦点不出去', { timeout: 60_000 }, async (t) => {
  // Deleting a conversation no longer asks (it can be undone); removing a
  // project still does, so that is the confirm this scenario opens.
  const folder = `/tmp/aside-e2e/basics-confirm-${process.pid}`
  await mkdir(folder, { recursive: true })
  t.after(() => rm(folder, { recursive: true, force: true }))
  const { app, page } = await boot(t, {
    label: 'focus-confirm',
    seed: async ({ userData }) => {
      await writeProject(userData, projectRow({ id: 'p1', name: '项目', root: folder }))
      await writeSession(
        userData,
        makeSession({ id: 'c1', title: '项目里的对话', projectId: 'p1' })
      )
    }
  })
  try {
    const project = page.locator('.rail-project-row').first()
    await project.hover()
    await project.locator('.rail-more').click()
    await page.getByRole('menuitem', { name: '移除项目' }).click()
    await page.waitForSelector('.confirm', { timeout: 5000 })
    for (let press = 1; press <= 15; press += 1) {
      await page.keyboard.press('Tab')
      assert.equal(await inside(page, '.confirm'), true, `第 ${press} 次 Tab 后焦点在确认框内`)
    }
    await page.keyboard.press('Escape')
    await page.waitForSelector('.confirm', { state: 'detached', timeout: 5000 })
    // The question is gone and the keyboard is not trapped inside it. Its
    // opener is the project menu's item, which that menu already removed;
    // useDismiss's usual return has nowhere connected to go here.
    assert.equal(await page.evaluate(() => !document.querySelector('.confirm')), true)
  } catch (error) {
    console.log(await app.screenshot('focus-confirm-fail'))
    throw error
  }
})

test('帮助菜单只有打开日志文件夹，走和设置里同一个函数', { timeout: 60_000 }, async (t) => {
  const { app } = await boot(t, { label: 'help-menu' })
  try {
    const menu = await app.app.evaluate(({ Menu }) => {
      const help = Menu.getApplicationMenu().items.find((item) => item.label === '帮助')
      return help
        ? { label: help.label, items: (help.submenu?.items ?? []).map((item) => item.label) }
        : null
    })
    assert.deepEqual(menu, { label: '帮助', items: ['打开日志文件夹'] })
    const clicked = await app.app.evaluate(({ Menu }) => {
      const help = Menu.getApplicationMenu().items.find((item) => item.label === '帮助')
      const item = help?.submenu?.items.find((entry) => entry.label === '打开日志文件夹')
      item?.click()
      return Boolean(item)
    })
    assert.equal(clicked, true)
    // The e2e stand-in writes what Finder would have opened; the folder is
    // userData/logs, the same one the data page names.
    let calls = []
    for (let attempt = 0; attempt < 40 && !calls.length; attempt += 1) {
      const text = await readFile(join(app.userData, 'e2e-calls.log'), 'utf8').catch(() => '')
      calls = text
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
      if (!calls.length) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.equal(calls[0]?.call, 'shell.openPath')
    // macOS resolves /tmp through /private/tmp; compare the folders themselves.
    assert.equal(calls[0]?.path, join(await realpath(app.userData), 'logs'))
  } catch (error) {
    console.log(await app.screenshot('help-menu-fail'))
    throw error
  }
})

test('⌘K 和 ⌘P 的 Tab 也留在自己的面板里', { timeout: 60_000 }, async (t) => {
  const folder = `/tmp/aside-e2e/basics-project-${process.pid}`
  await mkdir(folder, { recursive: true })
  t.after(() => rm(folder, { recursive: true, force: true }))
  const { app, page } = await boot(t, {
    label: 'focus-finders',
    seed: async ({ userData }) => {
      await writeProject(userData, projectRow({ id: 'p1', name: '项目', root: folder }))
      await writeSession(
        userData,
        makeSession({ id: 'c1', title: '项目里的对话', projectId: 'p1' })
      )
    }
  })
  try {
    for (const [key, panel] of [
      ['Meta+k', '.quick[aria-label="搜索对话"]'],
      ['Meta+p', '.quick[aria-label="搜索文件"]']
    ]) {
      await page.keyboard.press(key)
      await page.waitForSelector(panel, { timeout: 5000 })
      for (let press = 1; press <= 15; press += 1) {
        await page.keyboard.press('Tab')
        assert.equal(await inside(page, panel), true, `${key} 第 ${press} 次 Tab 后面板内`)
      }
      await page.keyboard.press('Escape')
      await page.waitForSelector(panel, { state: 'detached', timeout: 5000 })
    }
  } catch (error) {
    console.log(await app.screenshot('focus-finders-fail'))
    throw error
  }
})
