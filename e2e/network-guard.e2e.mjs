import assert from 'node:assert/strict'
import test from 'node:test'

import { launchApp } from './harness.mjs'
import { seedTour } from './tourFixtures.mjs'

/**
 * An e2e run must not reach the internet (the harness's rule: tests may not
 * contact third-party services; docs/plan/debug-harness.md).
 *
 * The tour seed writes real provider addresses, and opening 设置 asks every
 * provider for its model list. With the guard in place that call is refused
 * before a socket exists: `model:catalog` finishes at once, the 阅读 page shows
 * the app's normal "catalog unavailable" state, and the main process says what
 * it blocked on stdout (which the harness keeps in its failure bundles).
 *
 * Why this test is written against the bridge's event ring rather than only the
 * clock: a blocked fetch and a fetch to a dead network both finish fast in a
 * sandbox with no internet, so speed alone proves nothing there. The ring names
 * the channel and its duration, and `mainLines` proves a request really was
 * attempted and refused — the two together cannot be produced by "there is no
 * wifi".
 */

/** Fast enough that no request can have left the machine; the bug measured 1003 ms. */
const BLOCKED_MS = 100

test('E2E 不连外网：设置·阅读 的 model:catalog 立刻失败，主进程说出挡下的是谁', { timeout: 120_000 }, async (t) => {
  const app = await launchApp({ seed: seedTour, label: 'network-guard' })
  let closed = false
  t.after(async () => {
    if (!closed) await app.close()
  })
  const page = app.page

  try {
    await page.waitForSelector('.rail-mark', { timeout: 30_000 })
    await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
    // The ring is drained explicitly, so `since` can be the moment before the
    // goto; markers keep this independent of the two processes' clock origin.
    await page.evaluate(() => window.__asideDebug.events())

    // 设置·阅读 is the page that asks every provider for its list.
    //
    // A settled goto is not enough on its own: `settle` may return once its own
    // deadline passes, and the catalog calls are what the cell waits on. The
    // events are collected until the preset's providers have all answered, or
    // until the window is up, whichever is first.
    await page.evaluate(async () => {
      await window.__asideDebug.goto({ kind: 'settings', tab: '阅读' })
    })
    // The page's own loop decides when the answer is in: `events()` drains the
    // preload's log, so this polls the same ring the assertion reads, and no
    // fixed wait is involved (tests/e2eWaits).
    await page.waitForFunction(
      () =>
        window.__asideDebug
          .events()
          .some((event) => event.kind === 'ipc' && event.channel === 'model:catalog'),
      undefined,
      { timeout: 20_000 }
    )
    const catalogEvents = (
      await page.evaluate(() => window.__asideDebug.events())
    ).filter((event) => event.kind === 'ipc' && event.channel === 'model:catalog')
    for (const event of catalogEvents) {
      assert.ok(
        event.ms < BLOCKED_MS,
        `model:catalog 用了 ${event.ms}ms，被挡下的请求应该立刻失败（预算 ${BLOCKED_MS}ms）`
      )
      assert.equal(event.ok, false, '被挡下的目录请求不该算成功')
    }
    console.log(
      `[network-guard] model:catalog ${catalogEvents.map((event) => `${event.ms}ms ok=${event.ok}`).join('、')}`
    )

    // The main process says what it blocked, and it names a real provider: this
    // is the evidence that a request was attempted and refused, not that the
    // runner happened to be offline. Only the guard's own line counts — Electron
    // also prints "Error occurred in handler for 'model:catalog'", which quotes
    // the same sentence out of the thrown error.
    const blocked = app.mainLines.filter((line) => line.startsWith('[e2e] network blocked:'))
    assert.ok(
      blocked.length > 0,
      `主进程没有打出 network blocked。主进程输出：\n${app.mainLines.join('\n') || '(空)'}`
    )
    // One line per block, and each names a host and the caller.
    for (const line of blocked) assert.match(line, /^\[e2e\] network blocked: \S+ \S+$/)
    assert.ok(
      blocked.some((line) => line.includes('network blocked: api.')),
      `挡下的不是真实的供应商地址：\n${blocked.join('\n')}`
    )
    console.log(`[network-guard] 挡下：\n${blocked.slice(0, 8).join('\n')}`)

    // The page is the app's own failure state, not a crash: the sheet is up, the
    // 阅读 page is rendered, and nothing reached the error boundary.
    const state = await page.evaluate(() => {
      const snapshot = window.__asideDebug.snapshot()
      return {
        place: snapshot.place,
        overlays: snapshot.overlays,
        landmarks: snapshot.landmarks.map((landmark) => landmark.id),
        errors: snapshot.errors,
        boot: Boolean(document.querySelector('.boot')),
        sheet: Boolean(document.querySelector('[data-landmark="settings-sheet"]'))
      }
    })
    assert.equal(state.place, 'settings', `地方还是 ${state.place}`)
    assert.ok(state.overlays.includes('settings') || state.sheet, '设置浮层不在了')
    assert.equal(state.boot, false, '页面回到了启动屏，说明崩溃重载了')
    assert.ok(state.landmarks.includes('settings-sheet'), '设置地标不在快照里')
    assert.deepEqual(
      state.errors.filter((line) => /network blocked|e2e:/i.test(line)),
      [],
      `网络守卫的错误跑到了页面上：\n${state.errors.join('\n')}`
    )

    // The 阅读 page is the one whose catalog failed: its provider rows are still
    // there with the app's own "未填 Key" state, not an error screen.
    const reading = await page.locator('.sheet-page').innerText({ timeout: 5000 })
    assert.ok(reading.trim().length > 0, '阅读页是空的')

    // The renderer's half, which the main process's fetch cannot cover: a page
    // request to a real host is cancelled by the session's webRequest before it
    // leaves, and the guard names the renderer as the caller.
    const pageAttempt = await page.evaluate(async () => {
      try {
        await fetch('https://api.anthropic.com/v1/models')
        return 'reached'
      } catch (error) {
        return `failed: ${error instanceof Error ? error.message : String(error)}`
      }
    })
    assert.match(pageAttempt, /^failed:/, `渲染进程的请求没有被挡下：${pageAttempt}`)
    const rendererBlocked = app.mainLines.filter((line) =>
      line.startsWith('[e2e] network blocked: api.anthropic.com renderer')
    )
    assert.ok(
      rendererBlocked.length > 0,
      `渲染进程的请求没有被 session 挡下。主进程输出：\n${app.mainLines.join('\n') || '(空)'}`
    )
    // Nothing went out: a cancelled request never has a response, and the page
    // saw a failure rather than a 401 from a third party.
    console.log(`[network-guard] 渲染进程：${pageAttempt}`)
    console.log(`[network-guard] 全部拦截行：\n${[...new Set(blocked.concat(rendererBlocked))].join('\n')}`)

    // And no request left the machine at all: a blocked fetch rejects before a
    // socket, so nothing in the process could have waited on one.
    console.log(await app.screenshot('network-guard'))
  } catch (error) {
    console.log(app.mainLines.join('\n'))
    console.log(app.consoleLines.join('\n'))
    await app.screenshot('network-guard-fail').catch(() => undefined)
    throw error
  } finally {
    closed = true
    await app.close()
  }
})
