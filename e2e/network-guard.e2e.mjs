import assert from 'node:assert/strict'
import test from 'node:test'

import { launchApp, waitUntil } from './harness.mjs'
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

/**
 * The reserved name both halves are about (`RFC 2606`): nothing answers it and
 * no service anybody owns is behind it. On a machine with an ordinary resolver
 * it does not resolve at all; behind the sandbox's fake-IP proxy it resolves to
 * a local address that closes the connection (measured:
 * `net::ERR_CONNECTION_CLOSED` after about 4 s). Both are "nothing was reached",
 * and neither is the guard's sentence — which is what makes the guard's own
 * failure, at the same address, evidence rather than a coincidence.
 *
 * Both tests use it and nothing else: the seed already names a real provider
 * (`api.anthropic.com`) for the app to fail on, and no test here adds a request
 * to an address somebody owns. What the renderer sends goes to this name, so a
 * guard that stops working leaves the machine nowhere to go.
 */
const ELSEWHERE = 'https://example.invalid/v1/models'

/** One request from the page, with both processes' account of what went wrong. */
async function blockedShape(app, url) {
  const page = app.page
  const failures = []
  const onFailed = (request) => {
    if (!request.url().startsWith(url)) return
    failures.push(request.failure()?.errorText ?? '(没有失败原因)')
  }
  // Only what this attempt produced: the same launch makes both attempts, and
  // the guarded one's line must not be read as the unguarded one's.
  const since = app.mainLines.length
  page.on('requestfailed', onFailed)
  try {
    const outcome = await page.evaluate(async (target) => {
      const started = performance.now()
      try {
        const response = await fetch(target)
        return `reached ${response.status}`
      } catch (error) {
        // The page's own message is generic ("Failed to fetch") for every
        // network failure, so it is printed and not asserted on.
        return `${error.name}: ${error.message}，${Math.round(performance.now() - started)}ms`
      }
    }, url)
    // The failure event is browser-side and asynchronous; this is the wait that
    // reads it, not a fixed pause.
    await waitUntil(() => failures.length > 0, { timeoutMs: 20_000, what: `${url} 的失败原因` })
    // The main process's console arrives over a stream, so a line can land a
    // moment after the request it is about. It is read from the end of the
    // attempt instead; a guard that never logs still fails the assertion below.
    return {
      outcome,
      failures: [...failures],
      lines: app.mainLines.slice(since).filter((line) => line.startsWith('[e2e] network blocked:'))
    }
  } finally {
    page.off('requestfailed', onFailed)
  }
}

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

    // The renderer's half, which the main process's `fetch` cannot cover: the
    // opening above asks a provider for its model list, and this asks the same
    // question from the page, where only the session's `webRequest` can answer
    // it. The address is the reserved name rather than the provider's, so even a
    // broken guard leaves the machine to nowhere (`ELSEWHERE`).
    const pageAttempt = await blockedShape(app, ELSEWHERE)
    assert.ok(
      pageAttempt.outcome.startsWith('TypeError'),
      `渲染进程的请求没有被挡下：${pageAttempt.outcome}`
    )
    const host = new URL(ELSEWHERE).host
    assert.ok(
      pageAttempt.lines.some((line) => line.includes(`${host} renderer`)),
      `渲染进程请求 ${host} 没有被 session 挡下（要的是「network blocked: ${host} renderer」那一行）。` +
        `本次拦截行：${pageAttempt.lines.join('、') || '(无)'}`
    )
    // Nothing went out: a cancelled request never has a response, and the page
    // saw a failure rather than a 401 from a third party.
    const rendererBlocked = pageAttempt.lines.filter((line) =>
      line.startsWith(`[e2e] network blocked: ${host} renderer`)
    )
    console.log(`[network-guard] 渲染进程：${pageAttempt.outcome}（${pageAttempt.failures.join('、')}）`)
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

/**
 * The reverse self-proof for the test above: the guard really is what refused
 * that request, and not the runner having no network.
 *
 * The claim under test is the file's opening paragraph — a blocked fetch and a
 * fetch that reaches a dead network both finish fast, so the clock proves
 * nothing — and until now the only evidence was the guard's own line, which is
 * the thing being trusted. So one launch makes the same request at an address
 * that reaches nothing (`ELSEWHERE`) twice, either side of taking the guard off:
 *
 * - guarded: the loud line names the host, and the browser's own account of the
 *   request is `net::ERR_BLOCKED_BY_CLIENT` — the code Chromium uses for "a
 *   client cancelled this", which is exactly what the guard is;
 * - unguarded (`releaseNetworkGuard`): no line at all, and the failure is the
 *   machine's own — `net::ERR_CONNECTION_CLOSED` after seconds of trying, here,
 *   or a name that does not resolve on a desk.
 *
 * The two codes are the evidence: a runner with no network produces the second
 * one whatever the guard says, so the first one cannot be explained by the
 * absence of wifi. No `Date.now` comparison is made — the codes already say
 * which of the two happened, and a duration would only add the runner's load.
 *
 * Nothing is asked of anybody: `.invalid` cannot resolve to a service (RFC
 * 2606), and the only traffic is two attempts that are both expected to fail.
 */

test('反向自证：同一个请求，有守卫是被它挡下，没有守卫才是机器自己的失败', { timeout: 180_000 }, async (t) => {
  const app = await launchApp({ label: 'network-guard-selfproof' })
  try {
    const page = app.page
    await page.waitForSelector('.rail-mark', { timeout: 30_000 })
    const host = new URL(ELSEWHERE).host

    // Half one: the guard every other run of this file relies on.
    const guarded = await blockedShape(app, ELSEWHERE)
    console.log(`[network-guard] 守卫开：${ELSEWHERE} → ${guarded.outcome}`)
    console.log(`[network-guard] 守卫开：失败原因 ${guarded.failures.join('、')}`)
    console.log(`[network-guard] 守卫开：拦截行 ${guarded.lines.join('、') || '(无)'}`)
    assert.ok(
      guarded.failures.includes('net::ERR_BLOCKED_BY_CLIENT'),
      `守卫开着，但请求不是被客户端取消的：${guarded.failures.join('、') || '(没有失败原因)'}`
    )
    assert.ok(
      guarded.lines.some((line) => line.includes(host)),
      `守卫开着，但主进程没有点名 ${host}：\n${guarded.lines.join('\n') || '(空)'}`
    )

    // Half two: the same launch, the same address, the guard taken off.
    await app.releaseNetworkGuard()
    const free = await blockedShape(app, ELSEWHERE)
    console.log(`[network-guard] 守卫关：${ELSEWHERE} → ${free.outcome}`)
    console.log(`[network-guard] 守卫关：失败原因 ${free.failures.join('、')}`)
    console.log(`[network-guard] 守卫关：拦截行 ${free.lines.join('、') || '(无)'}`)
    assert.deepEqual(
      free.lines.filter((line) => line.includes(host)),
      [],
      `卸下守卫之后仍然打出了 ${host} 的拦截行：\n${free.lines.join('\n')}`
    )
    assert.equal(free.outcome.startsWith('reached'), false, `没有守卫时居然连上了 ${ELSEWHERE}：${free.outcome}`)
    // The half that makes the first one evidence: the machine's failure is not
    // the guard's. A runner with no network reaches this branch too, which is
    // exactly why the guarded half cannot be explained away by it.
    assert.equal(
      free.failures.includes('net::ERR_BLOCKED_BY_CLIENT'),
      false,
      `没有守卫，失败原因却还是客户端取消：${free.failures.join('、')}`
    )
    console.log(
      `[network-guard] 两半不同：有守卫 ${guarded.failures.join('、')} / 无守卫 ${free.failures.join('、')}`
    )
    console.log(await app.screenshot('network-guard-selfproof'))
  } catch (error) {
    console.log(app.mainLines.join('\n'))
    console.log(app.consoleLines.join('\n'))
    await app.screenshot('network-guard-selfproof-fail').catch(() => undefined)
    throw error
  } finally {
    await app.close()
  }
})
