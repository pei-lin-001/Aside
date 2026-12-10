import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  makeSession,
  settingsFor,
  tempRoot,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { launchApp, railRow, switchTo } from './harness.mjs'

/**
 * Backup out, backup in.
 *
 * The export is produced by the real button into a file the harness names, the
 * restore runs through the real 导入备份 button in a fresh profile, and the
 * app is started once more on that profile to prove the index found what the
 * restore wrote.
 */

const SHOTS = '/tmp/aside-e2e/shots/backup'

const ATTACHMENT = {
  id: 'a'.repeat(64),
  kind: 'image',
  name: 'gone.png',
  mime: 'image/png',
  size: 10
}

const NODES = {
  u1: {
    id: 'u1',
    role: 'user',
    content: '被导入的问题',
    createdAt: 1,
    attachments: [ATTACHMENT],
    quotes: [
      {
        doc: { kind: 'file', projectId: 'p-lost', path: 'notes.md' },
        locator: { kind: 'text', start: 0, end: 4, lineStart: 2, lineEnd: 2 },
        text: '引用的原文'
      }
    ]
  },
  a1: {
    id: 'a1',
    role: 'assistant',
    content: '被导入的回答',
    model: 'e2e-model',
    createdAt: 2
  }
}

function session(id, title) {
  return makeSession({ id, title, nodes: NODES, nodeIds: ['u1', 'a1'] })
}

async function openSettings(page) {
  await page.locator('.rail-foot .ghost').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
}

async function openData(page) {
  await page.locator('.sheet-nav-item', { hasText: '数据' }).click()
  await page.waitForSelector('.data-path', { timeout: 5000 })
}

async function setTheme(page, label) {
  await page.locator('.sheet-nav-item', { hasText: '阅读' }).click()
  await page.locator('.seg-pick', { hasText: label }).click()
  await page.waitForFunction(
    (wanted) => document.documentElement.dataset.theme === (wanted === '深色' ? 'dark' : 'light'),
    label,
    { timeout: 3000 }
  )
}

async function shot(page, name) {
  await mkdir(SHOTS, { recursive: true })
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function waitForNotice(page, text, timeout = 8000) {
  await page.waitForFunction(
    (wanted) => document.querySelector('.notice')?.textContent?.includes(wanted),
    text,
    { timeout }
  )
}

async function poll(read, done, timeout = 8000) {
  const until = Date.now() + timeout
  let value
  for (;;) {
    value = await read().catch(() => '')
    if (done(value)) return value
    if (Date.now() > until) throw new Error(`等待超时，最后读到：${value}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

test('导出、导入、再导入、重启后打开，附带 Markdown 与日志', { timeout: 180_000 }, async (t) => {
  const root = await tempRoot('backup')
  const backupFile = join(root, 'backup.json')
  const markdownFile = join(root, 'conversation.md')

  // --- export from a profile with conversations, a note and a project -------
  const first = await launchApp({
    label: 'backup-a',
    env: { ASIDE_E2E_SAVE_PATH: backupFile },
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme: 'light' }
      await writeSettings(userData, settings)
      await writeSession(userData, session('conv-a', '对话 A'))
      await writeSession(userData, session('conv-b', '对话 B'))
      await mkdir(join(userData, 'notes'), { recursive: true })
      await writeFile(
        join(userData, 'notes', 'n1.json'),
        JSON.stringify({ id: 'n1', title: '笔记', text: '正文', createdAt: 1, updatedAt: 2 })
      )
      // The folder is deliberately not on this machine.
      await writeProject(userData, {
        id: 'p-lost',
        name: '丢失的项目',
        root: join(root, 'no-such-folder'),
        createdAt: 3
      })
    }
  })
  t.after(() => first.close())
  const dataA = first.userData

  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openSettings(page)
    await openData(page)

    // Light: 设置 → 数据.
    await shot(page, 'data-light')
    await page.getByRole('button', { name: '导出全部' }).click()
    await waitForNotice(page, '已导出 2 场对话')
    const exported = JSON.parse(await readFile(backupFile, 'utf8'))
    assert.equal(exported.app, '旁问')
    assert.equal(exported.version, 1)
    assert.deepEqual(
      exported.sessions.map((item) => item.id).sort(),
      ['conv-a', 'conv-b']
    )
    assert.equal(exported.notes.length, 1)
    assert.equal(exported.projects[0].root, join(root, 'no-such-folder'))
    assert.equal(exported.sessions[0].nodes.u1.attachments[0].id, ATTACHMENT.id)

    // Dark 设置 → 数据, then the row menu in both themes.
    await setTheme(page, '深色')
    await openData(page)
    await shot(page, 'data-dark')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    await railRow(page, 'conv-a').hover()
    await railRow(page, 'conv-a').locator('.rail-more').click()
    await page.waitForSelector('.rail-menu-item', { timeout: 3000 })
    assert.equal(await page.getByRole('menuitem', { name: '导出为 Markdown' }).count(), 1)
    await shot(page, 'menu-dark')
    await page.keyboard.press('Escape')

    await openSettings(page)
    await setTheme(page, '浅色')
    await page.locator('.sheet button[aria-label="关闭"]').click().catch(async () => {
      await page.keyboard.press('Escape')
    })
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    await railRow(page, 'conv-a').hover()
    await railRow(page, 'conv-a').locator('.rail-more').click()
    await page.waitForSelector('.rail-menu-item', { timeout: 3000 })
    await shot(page, 'menu-light')
    await page.keyboard.press('Escape')

    // A renderer error reaches the local log through the e2e hook.
    await page.evaluate(() => window.__asideE2ECrash?.('e2e-renderer-crash'))
    const log = await poll(
      () => readFile(join(dataA, 'logs', 'aside.log'), 'utf8'),
      (text) => text.includes('e2e-renderer-crash')
    )
    assert.match(log, /\[renderer\] Uncaught Error: e2e-renderer-crash/)
    assert.match(log, /^\d{4}-\d\d-\d\dT/m)

    // 打开日志文件夹 records the request instead of opening Finder.
    await page.keyboard.press('Escape')
    await openSettings(page)
    await openData(page)
    await page.getByRole('button', { name: '打开日志文件夹' }).click()
    const calls = await poll(
      () => readFile(join(dataA, 'e2e-calls.log'), 'utf8'),
      (text) => text.includes('shell.openPath')
    )
    assert.match(calls, /"path":"[^"]*\/logs"/)
  } catch (error) {
    console.log(await first.screenshot('backup-export-fail'))
    throw error
  }
  await first.close()

  // --- restore into a fresh profile, twice, then export one as Markdown ----
  const second = await launchApp({
    label: 'backup-b',
    env: { ASIDE_E2E_OPEN_PATH: backupFile, ASIDE_E2E_SAVE_PATH: markdownFile },
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
    }
  })
  t.after(() => second.close())

  try {
    const page = second.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openSettings(page)
    await openData(page)

    await page.getByRole('button', { name: '导入备份' }).click()
    await waitForNotice(page, '已导入 2 个对话 · 跳过 0 个')
    // The rail was refreshed: both conversations and the project are there.
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })
    await page.waitForSelector('[data-session-id="conv-a"]', { timeout: 5000 })
    assert.equal(await page.locator('[data-session-id="conv-b"]').count(), 1)
    assert.equal(
      await page.locator('.rail-project-name', { hasText: '丢失的项目' }).count(),
      1,
      '根目录不在本机，项目照样导入'
    )

    // The conversation opens with the same messages; the missing attachment
    // renders an empty placeholder, and the missing project root does not stop
    // the conversation from being read.
    await switchTo(page, 'conv-a')
    await page.waitForFunction(
      () => document.body.innerText.includes('被导入的问题') &&
        document.body.innerText.includes('被导入的回答'),
      undefined,
      { timeout: 5000 }
    )
    await page.waitForSelector('.attach-single-empty', { timeout: 5000 })

    // The index really has the restored ids, not only the in-memory list.
    const index = JSON.parse(await readFile(join(second.userData, 'sessions', 'index.json'), 'utf8'))
    assert.ok(index.sessions['conv-a'])
    assert.ok(index.sessions['conv-b'])

    // Importing the same file again imports nothing.
    await openSettings(page)
    await openData(page)
    await page.getByRole('button', { name: '导入备份' }).click()
    await waitForNotice(page, '已导入 0 个对话 · 跳过 2 个')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.sheet', { state: 'detached', timeout: 5000 })

    // One conversation as Markdown, through the row menu.
    await railRow(page, 'conv-a').hover()
    await railRow(page, 'conv-a').locator('.rail-more').click()
    await page.getByRole('menuitem', { name: '导出为 Markdown' }).click()
    await waitForNotice(page, '已导出 Markdown')
    const markdown = await readFile(markdownFile, 'utf8')
    assert.match(markdown, /^# 对话 A/)
    assert.match(markdown, /\*\*你\*\*\n\n> notes\.md · L2\n> 引用的原文\n\n被导入的问题/)
    assert.match(markdown, /\*\*e2e-model\*\*\n\n被导入的回答/)
  } catch (error) {
    console.log(await second.screenshot('backup-import-fail'))
    throw error
  }
  await second.close()

  // --- a restart reads the restored files from disk -----------------------
  const third = await launchApp({
    label: 'backup-c',
    dataDir: second.userData,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
    }
  })
  t.after(() => third.close())
  try {
    const page = third.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'conv-a')
    await page.waitForFunction(
      () => document.body.innerText.includes('被导入的回答'),
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await third.screenshot('backup-restart-fail'))
    throw error
  }
})
