import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { E2E_DIR, makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, waitForIdle, waitForReply } from './harness.mjs'

/**
 * Text that did not survive the way it was written.
 *
 * An answer is on screen for a minute before it is finished, and a composer
 * holds a sentence nobody has sent. Both used to live only in memory: a quit or
 * a crash took them. These scenarios are the reader's own actions — watch an
 * answer, kill the app, quit, type — and the file on disk is what they check.
 */

// ~1000 characters over 24 chunks: about five seconds of slow answer.
const LONG = {
  text: Array.from({ length: 24 }, (_, index) => `第${index + 1}段，一个还在慢慢写下的回答。`).join(
    '\n\n'
  ),
  chunks: 24,
  delay: 220
}

const SHOTS = join(E2E_DIR, 'shots', 'nolost')
mkdirSync(SHOTS, { recursive: true })

const COMPOSER = '.composer-page textarea.composer-input'
const BRANCH_COMPOSER = '.margin .composer-margin textarea.composer-input'

function seededSession(id, title) {
  const now = Date.now()
  return makeSession({
    id,
    title,
    nodes: {
      q1: { id: 'q1', role: 'user', content: '问题', createdAt: now - 2000 },
      a1: { id: 'a1', role: 'assistant', content: '回答', createdAt: now - 1000 }
    },
    nodeIds: ['q1', 'a1']
  })
}

async function sessionOnDisk(userData, id) {
  try {
    return JSON.parse(await readFile(join(userData, 'sessions', `${id}.json`), 'utf8'))
  } catch {
    return null
  }
}

/** Waits until the crash-safe save on disk holds `min` characters of answer. */
async function waitForSavedAnswer(userData, id, min) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const file = await sessionOnDisk(userData, id)
    const node = file && Object.values(file.nodes).find((item) => item.role === 'assistant' && item.streaming)
    if (node && node.content.length >= min) return node.content
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('磁盘上没有等到正在流式写入的部分回答')
}

const squash = (text) => text.replace(/\s+/g, '')

async function screenshot(page, name) {
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

test('生成中途被 SIGKILL：重开后回答在那里，标着已停止，可以重试', async (t) => {
  const app = await launchApp({
    label: 'nolost-crash',
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.activeSessionId = 'crash-conv'
      await writeSettings(userData, settings)
      await writeSession(userData, seededSession('crash-conv', '崩溃测试'))
      return undefined
    }
  })
  let second
  t.after(async () => {
    await app.close()
    await second?.close()
  })
  const page = app.page

  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.plan(LONG)
    await ask(page, '一个会写很久的问题')
    await waitForReply(page)
    // The last reply, not the first: the seeded answer keeps its own short text.
    await page.waitForFunction(
      () => {
        const list = document.querySelectorAll('.msg-reply .prose')
        return (list[list.length - 1]?.innerText.length ?? 0) >= 200
      },
      undefined,
      { timeout: 15_000 }
    )
    // The last crash-safe save, as the disk has it. The kill comes after it, so
    // this text must survive; anything streamed later may or may not.
    const saved = await waitForSavedAnswer(app.userData, 'crash-conv', 200)
    assert.ok(saved.length >= 200)

    await app.killNow()

    second = await launchApp({
      label: 'nolost-crash-2',
      dataDir: app.userData,
      seed: async ({ userData, fake }) => {
        const settings = settingsFor({ baseURL: fake.baseURL })
        settings.activeSessionId = 'crash-conv'
        await writeSettings(userData, settings)
        return undefined
      }
    })
    const reopened = second.page
    await reopened.waitForSelector('.rail-mark', { timeout: 20000 })

    const answer = await reopened.locator('.msg-reply .prose').last().innerText()
    assert.ok(
      squash(answer).includes(squash(saved).slice(0, 120)),
      '重开后保留到崩溃前最后一个保存点'
    )
    const stopped = reopened.locator('.msg-reply .msg-stopped')
    await stopped.waitFor({ timeout: 5000 })
    assert.equal(await stopped.innerText(), '已停止')
    assert.equal(await reopened.locator('.caret').count(), 0, '没有卡在转圈')

    second.fake.default({ text: '重试之后得到的完整回答。' })
    await reopened.locator('.msg-reply .msg-act[data-name="重试"]').click()
    await waitForIdle(reopened)
    const retried = await reopened.locator('.msg-reply .prose').last().innerText()
    assert.match(retried, /重试之后得到的完整回答/)
    assert.equal(await reopened.locator('.msg-stopped').count(), 0, '重试后不再是已停止')
  } catch (error) {
    console.log(await app.screenshot('nolost-crash-fail'))
    throw error
  }
})

test('停止按钮：标着已停止，重开后还在；深色浅色各看一眼', async (t) => {
  const app = await launchApp({
    label: 'nolost-stop',
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.activeSessionId = 'stop-conv'
      await writeSettings(userData, settings)
      await writeSession(userData, seededSession('stop-conv', '停止测试'))
      return undefined
    }
  })
  let second
  t.after(async () => {
    await app.close()
    await second?.close()
  })
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.plan(LONG)
    await ask(page, '写到一半就停')
    await waitForReply(page)
    await page.waitForFunction(() => {
      const list = document.querySelectorAll('.msg-reply .prose')
      return (list[list.length - 1]?.innerText.length ?? 0) >= 100
    })
    await page.locator('.send-stop').click()
    await waitForIdle(page)
    const stopped = page.locator('.msg-reply .msg-stopped')
    await stopped.waitFor({ timeout: 5000 })
    assert.equal(await stopped.innerText(), '已停止')

    await screenshot(page, 'stop-light')
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    await page.waitForTimeout(200)
    await screenshot(page, 'stop-dark')
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light'
    })

    // A normal quit and a relaunch: the marker is on disk, not in the run map.
    await app.close()
    second = await launchApp({
      label: 'nolost-stop-2',
      dataDir: app.userData,
      seed: async ({ userData, fake }) => {
        const settings = settingsFor({ baseURL: fake.baseURL })
        settings.activeSessionId = 'stop-conv'
        await writeSettings(userData, settings)
        return undefined
      }
    })
    const reopened = second.page
    await reopened.waitForSelector('.rail-mark', { timeout: 20000 })
    await reopened.locator('.msg-reply .msg-stopped').waitFor({ timeout: 5000 })
    assert.equal(await reopened.locator('.msg-reply .msg-stopped').innerText(), '已停止')
    assert.ok(
      (await reopened.locator('.msg-reply .prose').last().innerText()).length > 0,
      '停止时已经写下的文字还在'
    )
  } catch (error) {
    console.log(await app.screenshot('nolost-stop-fail'))
    throw error
  }
})

test('草稿：主输入框和分支各一份，正常退出再开都在；发出去的那份清空', async (t) => {
  const mainDraft = '第一行草稿\n第二行草稿\n第三行'
  const branchDraft = '分支里的半句话\n还没有发出去'
  const app = await launchApp({
    label: 'nolost-drafts',
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.activeSessionId = 'draft-conv'
      await writeSettings(userData, settings)
      await writeSession(userData, seededSession('draft-conv', '草稿测试'))
      return undefined
    }
  })
  let second
  let third
  t.after(async () => {
    await app.close()
    await second?.close()
    await third?.close()
  })
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator(COMPOSER).fill(mainDraft)
    await page.locator('.msg-reply .fork-glyph').last().click()
    await page.locator(BRANCH_COMPOSER).waitFor({ timeout: 5000 })
    await page.locator(BRANCH_COMPOSER).fill(branchDraft)
    // No pause: the window is closing while the 500 ms debounce is still armed,
    // so these words are on disk only because the close flushed them.
    await app.close()

    second = await launchApp({
      label: 'nolost-drafts-2',
      dataDir: app.userData,
      seed: async ({ userData, fake }) => {
        const settings = settingsFor({ baseURL: fake.baseURL })
        settings.activeSessionId = 'draft-conv'
        await writeSettings(userData, settings)
        return undefined
      }
    })
    const reopened = second.page
    await reopened.waitForSelector('.rail-mark', { timeout: 20000 })
    await reopened.locator(COMPOSER).waitFor({ timeout: 5000 })
    assert.equal(await reopened.locator(COMPOSER).inputValue(), mainDraft, '主输入框的草稿回来了')

    await reopened.locator('.msg-reply .fork-glyph').last().click()
    await reopened.locator(BRANCH_COMPOSER).waitFor({ timeout: 5000 })
    assert.equal(
      await reopened.locator(BRANCH_COMPOSER).inputValue(),
      branchDraft,
      '分支输入框的草稿也回来了'
    )

    // Send the main draft, then quit and look again: that composer is empty.
    second.fake.default({ text: '收到。' })
    await reopened.locator(COMPOSER).click()
    await reopened.locator(COMPOSER).press('Enter')
    await waitForIdle(reopened)
    await second.close()

    third = await launchApp({
      label: 'nolost-drafts-3',
      dataDir: app.userData,
      seed: async ({ userData, fake }) => {
        const settings = settingsFor({ baseURL: fake.baseURL })
        settings.activeSessionId = 'draft-conv'
        await writeSettings(userData, settings)
        return undefined
      }
    })
    const last = third.page
    await last.waitForSelector('.rail-mark', { timeout: 20000 })
    await last.locator(COMPOSER).waitFor({ timeout: 5000 })
    assert.equal(await last.locator(COMPOSER).inputValue(), '', '发出去之后草稿不回来')
  } catch (error) {
    console.log(await app.screenshot('nolost-drafts-fail'))
    throw error
  }
})

test('打了草稿就 SIGKILL：至少上一个 500 ms 窗口里的前缀还在', async (t) => {
  const first = '先写下的第一段\n'
  const rest = '最后半秒里敲的第二段'
  const app = await launchApp({
    label: 'nolost-draft-crash',
    seed: async ({ userData, fake }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.activeSessionId = 'draft-crash'
      await writeSettings(userData, settings)
      await writeSession(userData, seededSession('draft-crash', '草稿崩溃'))
      return undefined
    }
  })
  let second
  t.after(async () => {
    await app.close()
    await second?.close()
  })
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    const box = page.locator(COMPOSER)
    await box.fill(first)
    // Longer than the debounce: the first paragraph is on disk now.
    await page.waitForTimeout(800)
    await box.fill(first + rest)
    await page.waitForTimeout(120)
    await app.killNow()

    second = await launchApp({
      label: 'nolost-draft-crash-2',
      dataDir: app.userData,
      seed: async ({ userData, fake }) => {
        const settings = settingsFor({ baseURL: fake.baseURL })
        settings.activeSessionId = 'draft-crash'
        await writeSettings(userData, settings)
        return undefined
      }
    })
    const reopened = second.page
    await reopened.waitForSelector('.rail-mark', { timeout: 20000 })
    await reopened.locator(COMPOSER).waitFor({ timeout: 5000 })
    const value = await reopened.locator(COMPOSER).inputValue()
    assert.ok(value.startsWith(first), `重开后至少有崩溃前最后一个窗口的前缀，实际是：${value}`)
  } catch (error) {
    console.log(await app.screenshot('nolost-draft-crash-fail'))
    throw error
  }
})
