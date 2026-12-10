import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  mainThread,
  makeSession,
  settingsFor,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { launchApp, railRow, switchTo } from './harness.mjs'

/**
 * Deleting a conversation or a branch is immediate and undoable for as long as
 * the notice lasts. These scenarios are the reader's whole gesture: open the
 * menu, delete, press 撤销, and check both the rail and the files on disk.
 */

const SHOTS = '/tmp/aside-e2e/shots/undo'
const node = (id, role, content, at) => ({ id, role, content, createdAt: at })
const pair = (at, question, answer) => ({
  [`u${at}`]: node(`u${at}`, 'user', question, at),
  [`a${at}`]: node(`a${at}`, 'assistant', answer, at + 1)
})

async function boot(t, label, seed, options = {}) {
  const app = await launchApp({
    label,
    ...options,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, seed.settings ?? settingsFor({ baseURL: fake.baseURL }))
      for (const session of seed.sessions) await writeSession(userData, session)
      await seed.after?.({ userData, fake })
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function deleteViaMenu(page, id) {
  await railRow(page, id).hover()
  await railRow(page, id).locator('.rail-more').click()
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
}

const rowIds = (page) =>
  page.$$eval('.rail-item', (rows) => rows.map((row) => row.getAttribute('data-session-id')))
const rowTitle = (page, id) => railRow(page, id).locator('.rail-title').innerText()
const rowHeight = (page, id) => railRow(page, id).evaluate((el) => el.parentElement.getBoundingClientRect().height)
const settle = (page) =>
  page.waitForFunction(
    () => !document.getAnimations().some((a) => a.playState === 'running'),
    undefined,
    { timeout: 5000 }
  )

const many = () => {
  const nodes = {}
  const ids = []
  for (let i = 0; i < 5; i += 1) {
    const at = i * 10
    Object.assign(nodes, pair(at, `第 ${i} 个问题，用来把这一栏撑到可以滚动。`, `第 ${i} 段回答，内容足够长，滚动时能停在一个明确的位置。`))
    ids.push(`u${at}`, `a${at}`)
  }
  return { nodes, ids }
}

test('1 删除非当前对话，撤销后回到原位置，标题和置顶都不变', async (t) => {
  const { app, page } = await boot(t, 'undo-pos', {
    sessions: [
      { ...makeSession({ id: 'pinned', title: '置顶的一场', updatedAt: 200 }), pinnedAt: 150 },
      makeSession({ id: 'newest', title: '最新的一场', updatedAt: 300 }),
      makeSession({ id: 'older', title: '较早的一场', updatedAt: 100 })
    ]
  })
  try {
    await switchTo(page, 'older')
    const before = await rowIds(page)
    assert.deepEqual(before, ['pinned', 'newest', 'older'])
    await mkdir(SHOTS, { recursive: true })
    await deleteViaMenu(page, 'pinned')
    await page.waitForFunction(() => !document.querySelector('[data-session-id="pinned"]'))
    await page.waitForSelector('.notice-action')
    await page.screenshot({ path: join(SHOTS, 'notice-light.png') })

    await page.locator('.notice-action').click()
    await page.waitForSelector('[data-session-id="pinned"]')
    assert.deepEqual(await rowIds(page), before, '行回到原来的位置')
    assert.equal(await rowTitle(page, 'pinned'), '置顶的一场')
    assert.equal(await railRow(page, 'pinned').locator('.rail-pin').count(), 1, '置顶标记还在')
    assert.ok(JSON.parse(await readFile(join(app.userData, 'sessions', 'pinned.json'), 'utf8')))
    assert.equal(
      (await readdir(join(app.userData, 'trash'))).some((name) => name.startsWith('pinned.')),
      false,
      '回收站里没有这一份了'
    )
  } catch (error) {
    console.log(await app.screenshot('undo-pos-fail'))
    throw error
  }
})

test('2 删除当前对话后切走，撤销重新打开并还原滚动位置', async (t) => {
  const { nodes, ids } = many()
  const dark = {
    ...settingsFor({ baseURL: 'http://127.0.0.1:1/v1' }),
    preferences: { theme: 'dark' }
  }
  const { app, page } = await boot(t, 'undo-scroll', {
    sessions: [
      makeSession({ id: 'long', title: '长对话', updatedAt: 300, nodes, nodeIds: ids }),
      makeSession({ id: 'other', title: '另一场', updatedAt: 100 })
    ],
    settings: dark
  })
  try {
    await switchTo(page, 'long')
    const scroller = page.locator('.pane-scroll').first()
    await scroller.evaluate((el) => {
      el.scrollTop = 420
    })
    // Lazy message layout can clamp the first programmatic scroll; what the
    // reader leaves is where it settles, and that is what must come back.
    await page.waitForTimeout(800)
    const before = await scroller.evaluate((el) => el.scrollTop)
    assert.ok(before > 100, `滚动到了中间（${before}）`)

    await deleteViaMenu(page, 'long')
    await page.waitForFunction(
      () => document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id') === 'other',
      undefined,
      { timeout: 10000 }
    )
    await page.waitForSelector('.notice-action')
    await page.screenshot({ path: join(SHOTS, 'notice-dark.png') })
    await page.locator('.notice-action').click()
    await page.waitForFunction(
      () => document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id') === 'long',
      undefined,
      { timeout: 10000 }
    )
    await page.waitForSelector('.pane-scroll')
    await page.waitForTimeout(2500)
    const after = await page.locator('.pane-scroll').first().evaluate((el) => el.scrollTop)
    if (Math.abs(after - before) > 2)
      console.log(
        'scroll debug',
        before,
        after,
        await page.evaluate(() => localStorage.getItem('study-scroll'))
      )
    assert.ok(Math.abs(after - before) <= 2, `滚动位置一致（删除前 ${before}，撤销后 ${after}）`)
  } catch (error) {
    console.log(await app.screenshot('undo-scroll-fail'))
    throw error
  }
})

test('3 不撤销：文件留在回收站，重启后不在左栏，31 天后被清掉', async (t) => {
  const { app, page } = await boot(t, 'undo-sweep', {
    sessions: [
      makeSession({ id: 'gone', title: '要删的', updatedAt: 300 }),
      makeSession({ id: 'kept', title: '留下的', updatedAt: 100 })
    ]
  })
  let second
  let third
  try {
    const before = Date.now()
    await deleteViaMenu(page, 'gone')
    await page.waitForFunction(() => !document.querySelector('[data-session-id="gone"]'))
    await page.waitForSelector('.notice', { state: 'detached', timeout: 12000 })
    assert.equal(
      await stat(join(app.userData, 'sessions', 'gone.json')).then(() => true, () => false),
      false,
      '会话目录里没有它'
    )
    const trashName = (await readdir(join(app.userData, 'trash'))).find((name) => name.startsWith('gone.'))
    assert.ok(trashName, '文件在回收站里')
    assert.ok(Date.now() - before < 12000)
    await app.close()

    second = await launchApp({ label: 'undo-restart', dataDir: app.userData })
    await second.page.waitForSelector('.rail-mark', { timeout: 20000 })
    assert.equal(await railRow(second.page, 'gone').count(), 0, '重启后左栏没有它')
    assert.equal(await railRow(second.page, 'kept').count(), 1, '另一场还在')
    await second.close()

    const old = Date.now() - 31 * 24 * 60 * 60 * 1000
    await utimes(join(app.userData, 'trash', trashName), old / 1000, old / 1000)
    third = await launchApp({ label: 'undo-sweep', dataDir: app.userData })
    await third.page.waitForSelector('.rail-mark', { timeout: 20000 })
    assert.equal(
      (await readdir(join(app.userData, 'trash'))).some((name) => name.startsWith('gone.')),
      false,
      '超过 30 天的文件被清掉'
    )
  } catch (error) {
    console.log(await app.screenshot('undo-sweep-fail'))
    throw error
  } finally {
    await second?.close().catch(() => undefined)
    await third?.close().catch(() => undefined)
  }
})

test('4 连续删 A、B：只有 B 的提示，撤销只带回 B', async (t) => {
  const { app, page } = await boot(t, 'undo-two', {
    sessions: [
      makeSession({ id: 'a', title: '甲', updatedAt: 300 }),
      makeSession({ id: 'b', title: '乙', updatedAt: 200 }),
      makeSession({ id: 'c', title: '丙', updatedAt: 100 })
    ]
  })
  try {
    await switchTo(page, 'c')
    await deleteViaMenu(page, 'a')
    await page.waitForFunction(() => !document.querySelector('[data-session-id="a"]'))
    await deleteViaMenu(page, 'b')
    await page.waitForFunction(() => !document.querySelector('[data-session-id="b"]'))
    assert.match(await page.locator('.notice-text').innerText(), /已删除「乙」/)
    await page.locator('.notice-action').click()
    await page.waitForSelector('[data-session-id="b"]')
    await page.waitForTimeout(300)
    assert.equal(await railRow(page, 'a').count(), 0, '甲没有回来')
    assert.equal(await railRow(page, 'b').count(), 1, '乙回来了')
  } catch (error) {
    console.log(await app.screenshot('undo-two-fail'))
    throw error
  }
})

const branchSession = () => {
  const nodes = {
    u1: node('u1', 'user', '主问题', 1),
    a1: node('a1', 'assistant', '主回答', 2),
    u2: node('u2', 'user', '分支里的问题', 3),
    a2: node('a2', 'assistant', '分支里的回答', 4)
  }
  return makeSession({
    id: 'branchy',
    title: '有分支的对话',
    nodes,
    nodeIds: ['u1', 'a1'],
    threads: {
      'th-main': { ...mainThread('th-main'), nodeIds: ['u1', 'a1'], forkFromNodeId: null },
      'th-branch': {
        id: 'th-branch',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: 'a1' },
        forkFromNodeId: 'a1',
        nodeIds: ['u2', 'a2'],
        createdAt: 3
      }
    }
  })
}

const withoutTimes = (session) => {
  const copy = JSON.parse(JSON.stringify(session))
  delete copy.updatedAt
  return copy
}

test('5 删除分支，撤销后内容回来，写盘内容与删除前一致', async (t) => {
  const { app, page } = await boot(t, 'undo-branch', {
    sessions: [branchSession(), makeSession({ id: 'other', title: '另一场', updatedAt: 1 })]
  })
  try {
    await switchTo(page, 'branchy')
    const path = join(app.userData, 'sessions', 'branchy.json')
    const before = withoutTimes(JSON.parse(await readFile(path, 'utf8')))
    // The seeded branch shows as a chip on its answer; entering it opens the
    // right column, whose head carries 全部分支.
    await page.locator('.fork-chip').click()
    await page.waitForSelector('.margin .tree-btn')
    await page.locator('.margin .tree-btn').click()
    await page.waitForSelector('.thread-tree')
    const row = page
      .locator('.thread-tree-item')
      .filter({ has: page.locator('.thread-tree-row:not(.is-root)') })
      .last()
    await row.hover()
    await row.locator('.thread-tree-del').click()
    await page.waitForSelector('.notice-action')
    assert.match(await page.locator('.notice-text').innerText(), /已删除分支/)

    await page.locator('.notice-action').click()
    await page.waitForFunction(
      () => document.querySelectorAll('.fork-chip').length === 1,
      undefined,
      { timeout: 5000 }
    )
    await page.waitForSelector('.margin')
    // The save is a queued IPC write; poll the file until the branch is there.
    await page.waitForFunction(
      async () => {
        const raw = await window.api.loadSession('branchy')
        return Boolean(raw?.threads?.['th-branch'])
      },
      undefined,
      { timeout: 5000 }
    )
    const after = withoutTimes(JSON.parse(await readFile(path, 'utf8')))
    assert.deepEqual(after, before, '磁盘上的会话与删除前一致')
  } catch (error) {
    console.log(await app.screenshot('undo-branch-fail'))
    throw error
  }
})

test('6 打断：删除后立即撤销，这一行只出现一次，最终高度正常', async (t) => {
  const { app, page } = await boot(t, 'undo-interrupt', {
    sessions: [
      makeSession({ id: 'victim', title: '会被删的一场', updatedAt: 300 }),
      makeSession({ id: 'neighbour', title: '邻居', updatedAt: 200 }),
      makeSession({ id: 'current', title: '现在这场', updatedAt: 100 })
    ]
  })
  try {
    await switchTo(page, 'current')
    const normal = await rowHeight(page, 'neighbour')
    await railRow(page, 'victim').hover()
    await railRow(page, 'victim').locator('.rail-more').click()
    // Click 撤销 the instant the notice exists, while the row is still leaving.
    const undone = page.evaluate(
      () =>
        new Promise((resolve) => {
          const observer = new MutationObserver(() => {
            const action = document.querySelector('.notice-action')
            if (!action) return
            observer.disconnect()
            action.click()
            resolve(true)
          })
          observer.observe(document.body, { childList: true, subtree: true })
        })
    )
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await undone
    await mkdir(SHOTS, { recursive: true })
    await page.screenshot({ path: join(SHOTS, 'undo-in-progress.png') })
    await page.waitForSelector('[data-session-id="victim"]')
    await settle(page)
    assert.equal(await railRow(page, 'victim').count(), 1, '只有一行')
    assert.ok(Math.abs((await rowHeight(page, 'victim')) - normal) <= 2, '最终高度正常')
  } catch (error) {
    console.log(await app.screenshot('undo-interrupt-fail'))
    throw error
  }
})

test('7 减少动态效果：删除与撤销只有不透明度在变', async (t) => {
  const { app, page } = await boot(t, 'undo-calm', {
    sessions: [
      makeSession({ id: 'victim', title: '淡出的对话', updatedAt: 300 }),
      makeSession({ id: 'neighbour', title: '邻居', updatedAt: 200 }),
      makeSession({ id: 'current', title: '现在这场', updatedAt: 100 })
    ]
  })
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await switchTo(page, 'current')
    const trace = page.evaluate(
      () =>
        new Promise((resolve) => {
          const out = []
          const start = performance.now()
          const tick = () => {
            const item = document.querySelector('[data-session-id="victim"]')
            const box = item?.parentElement
            if (box)
              out.push({
                height: box.getBoundingClientRect().height,
                opacity: Number(getComputedStyle(box).opacity)
              })
            if (performance.now() - start < 700) requestAnimationFrame(tick)
            else resolve(out)
          }
          requestAnimationFrame(tick)
        })
    )
    await deleteViaMenu(page, 'victim')
    const framesSeen = await trace
    const visible = framesSeen.filter((frame) => frame.height > 0)
    assert.ok(visible.length > 1, '抓到了退场的帧')
    assert.ok(
      visible.every((frame) => Math.abs(frame.height - visible[0].height) <= 0.5),
      `高度不变（${visible.map((f) => f.height).join(', ')}）`
    )
    assert.ok(
      visible.some((frame) => frame.opacity < 1),
      `只淡出（${visible.map((f) => f.opacity).join(', ')}）`
    )
    await page.locator('.notice-action').click()
    await page.waitForSelector('[data-session-id="victim"]')
    await settle(page)
    assert.equal(await railRow(page, 'victim').count(), 1)
  } catch (error) {
    console.log(await app.screenshot('undo-calm-fail'))
    throw error
  }
})
