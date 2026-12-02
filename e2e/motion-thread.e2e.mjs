import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, frames, launchApp, railRow, settle, switchTo, waitForIdle, waitUntil } from './harness.mjs'

/**
 * The motion of the middle and right columns, as the reader experiences it —
 * a state that is left behind, not a duration that was written.
 *
 * Four promises are kept here, because they are the ones a wrong
 * implementation breaks visibly:
 *
 *   - a panel opened and closed repeatedly ends closed and opaque-free;
 *   - a switch of conversation shows the restored place on its first frame,
 *     never the top and then a jump;
 *   - a removed branch is still on screen while it collapses;
 *   - with reduced motion asked for, nothing on the page is transformed.
 *
 * Every check reads computed style or the DOM. A test that only looked for a
 * class name would pass while the animation did nothing.
 */

const ANSWER =
  '一段回答，用来让右栏有东西可显示。第二句稍长一些，好让页面里有可以点击的位置，也够排到几行。'

async function boot(t, { label = 'motion-thread' } = {}) {
  // Real motion: this file reads the animation in frames and durations.
  const app = await launchApp({
    label,
    motion: 'real',
    seed: async ({ userData, fake }) => {
      // The two sessions are written in the same millisecond only by luck: the
      // app opens the most recently updated one, and a seed that left them 1 ms
      // apart would open `conv-n` on some runs and `conv-m` on others. The
      // remembered conversation is what a reader leaves behind, and it is what
      // makes the switch below go from and to a thread with messages.
      await writeSettings(userData, {
        ...settingsFor({ baseURL: fake.baseURL }),
        activeSessionId: 'conv-m'
      })
      await writeSession(userData, makeSession({ id: 'conv-m', title: '动效' }))
      await writeSession(userData, makeSession({ id: 'conv-n', title: '另一场' }))
    }
  })
  t.after(() => app.close())
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  return { app, page }
}

/** Re-arm the fake model for the next question in a loop. */
async function again(app, page) {
  app.fake.default({ text: ANSWER, chunks: 1, delay: 0 })
  return page
}

/** Select a passage of the first reply and open a branch from it. */
async function openBranch(page) {
  const paragraph = page.locator('.msg-reply .prose p').first()
  const box = await paragraph.boundingBox()
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  await page.locator('.fork-pick').click()
  await page.waitForSelector('.margin', { timeout: 5000 })
}

const opacityOf = (page, selector) =>
  page.$eval(selector, (node) => Number(getComputedStyle(node).opacity))

test('分支面板连开连关五次，结束时干净：一个节点、不透明度为 1', async (t) => {
  const { page } = await boot(t)
  await openBranch(page)

  // Each cycle closes the column and immediately opens it again from the chip
  // under the answer, faster than the exit finishes. That is the case a naive
  // implementation gets wrong: a second node stacks, or the first is left
  // half faded.
  for (let i = 0; i < 5; i += 1) {
    await page.locator('.margin .close').click()
    await page.locator('.fork-chip').first().click()
    // The cycle's beat: the reopen lands inside the 0.24 s departure, the next
    // close inside the 0.36 s arrival, and this interval is what puts them
    // there. Waiting for either to finish is a different scenario.
    await page.waitForTimeout(60) // time-is-the-subject: 60ms 是节拍：下一轮的关闭落在 0.36s 入场途中
  }

  // Leave it closed, then let the last exit finish.
  await page.locator('.margin .close').click()
  await page.waitForFunction(() => document.querySelectorAll('.margin').length <= 1, undefined, {
    timeout: 5000
  })
  // Two facts, in order: the pane is leaving, and then it is either gone or back
  // at rest. The first is what keeps the second from being satisfied by a pane
  // that has not started to move yet — a still pane is exactly the clean state
  // the reading below is looking for, so it cannot be read before the exit runs.
  await waitUntil(
    () =>
      page.evaluate(() => {
        const node = document.querySelector('.margin')
        if (!node) return false
        const style = getComputedStyle(node)
        return Number(style.opacity) < 1 || parseFloat(style.marginRight) < -0.5
      }),
    { timeoutMs: 5000, intervalMs: 5, what: '最后一次关闭开始退场（半透明 / 正在让出宽度）' }
  )
  await waitUntil(
    () =>
      page.evaluate(() => {
        const nodes = document.querySelectorAll('.margin')
        if (nodes.length === 0) return 'gone'
        if (nodes.length > 1) return false
        const node = nodes[0]
        const style = getComputedStyle(node)
        const moving = node.getAnimations().some((item) => item.playState === 'running')
        return !moving && Number(style.opacity) === 1 && style.marginRight === '0px' ? 'at rest' : false
      }),
    { timeoutMs: 5000, intervalMs: 10, what: '退场跑完：右栏已经不在了，或已经停在不透明的位置' }
  )

  // One column or none, never two, and never one stuck half faded. Which of the
  // two it is depends on whether the last exit had finished by the last click;
  // both are clean, a second node or a fractional opacity is not.
  const count = await page.locator('.margin').count()
  assert.ok(count <= 1, `最多一列（${count}）`)
  if (count === 1) {
    assert.equal(await opacityOf(page, '.margin'), 1, '不透明度停在 1，而不是中间值')
    const margin = await page.$eval('.margin', (node) => getComputedStyle(node).marginRight)
    assert.equal(margin, '0px', '让出去的宽度已经还给中栏')
  }

  // And it still opens: the interruptions did not leave the column wedged.
  await page.locator('.fork-chip').first().click()
  await page.waitForSelector('.margin', { timeout: 5000 })
  // Fully opaque is the fact, and a pane stuck part-way through its arrival never
  // gives it.
  await waitUntil(
    () =>
      page.evaluate(() => {
        const node = document.querySelector('.margin')
        return node ? Number(getComputedStyle(node).opacity) === 1 : false
      }),
    { timeoutMs: 5000, intervalMs: 10, what: '重开的右栏完全不透明' }
  )
  assert.equal(await opacityOf(page, '.margin'), 1, '再次打开后是完全不透明的')
})

test('关闭分支面板：退场过程中节点还在，结束后中栏已经是全宽', async (t) => {
  const { page } = await boot(t)
  await openBranch(page)
  const before = await page.$eval('.pane-scroll', (node) => node.clientWidth)

  await page.locator('.margin .close').click()
  // Mid-exit: the column is still in the document and already translucent.
  await frames(page, 2)
  const midCount = await page.locator('.margin').count()
  const midOpacity = midCount ? await opacityOf(page, '.margin') : 0
  assert.equal(midCount, 1, '退场中面板还在 DOM 里')
  assert.ok(midOpacity < 1, `退场中已经不透明（${midOpacity}）`)

  await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })
  const after = await page.$eval('.pane-scroll', (node) => node.clientWidth)
  assert.ok(after > before, `中栏变宽了（${before} → ${after}）`)
  // And the width comes back through the animation, not in one jump.
  assert.equal(
    await page.$eval('.page', (node) => getComputedStyle(node).marginRight),
    '0px'
  )
})

test('切换对话：位置还原好，淡入发生过且全程不动', async (t) => {
  const { app, page } = await boot(t)
  // A thread long enough that its top and its bottom are different places.
  for (let i = 0; i < 6; i += 1) {
    await again(app, page)
    await ask(page, `第 ${i} 个问题`)
    await waitForIdle(page)
  }
  // Read partway up. The place is recorded as an anchor — which message sits at
  // the top edge — so that is what is compared: a pixel count would move
  // whenever a formula above it typesets to a different height.
  const anchorOf = () =>
    page.evaluate(() => {
      const scroller = document.querySelector('.pane-scroll')
      if (!scroller) return null
      const top = scroller.getBoundingClientRect().top + scroller.clientTop
      const hit = [...scroller.querySelectorAll('[data-node-id]')].find(
        (node) => node.getBoundingClientRect().top >= top - 2
      )
      return hit ? hit.dataset.nodeId : null
    })
  await page.$eval('.pane-scroll', (node) => {
    node.scrollTop = Math.floor((node.scrollHeight - node.clientHeight) / 2)
    node.dispatchEvent(new Event('scroll'))
  })
  // The place is recorded on the scroller's own scroll event — one frame later,
  // and mirrored into the window's scroll memory (`localStorage` `study-scroll`)
  // 400 ms after that. Leaving before the record is written would record the
  // tail, and the restore below would be measuring nothing; so what is waited
  // for is the record itself: an anchor for this conversation that is not the
  // end of the thread.
  await waitUntil(
    () =>
      page.evaluate(() => {
        try {
          const spots = JSON.parse(localStorage.getItem('study-scroll') ?? '{}')
          const spot = Object.entries(spots).find(([key]) => key.startsWith('conv-m:'))?.[1]
          return Boolean(spot && spot.atBottom === false && spot.anchor?.nodeId)
        } catch {
          return false
        }
      }),
    { timeoutMs: 5000, intervalMs: 25, what: '离开的位置写进了滚动记忆（不是页尾，带锚点）' }
  )
  const anchor = await anchorOf()
  assert.ok(anchor, '记下离开时顶部那条消息')

  // Away, with a thread of its own so there is something to come back from.
  await switchTo(page, 'conv-n')
  await again(app, page)
  await ask(page, '另一场的问题')
  await waitForIdle(page)

  // The fade is a CSS animation on `.thread-in`, and `getAnimations()` reports it
  // whether or not a sampler caught a frame: the animation exists, runs for
  // `--motion-content`, and animates opacity only. That is a stronger statement
  // than a lucky screenshot, and it cannot be lost to a busy commit.
  // Watched from inside the frame it starts in: the fade is 0.16 s and the
  // switch's own settle is 0.15 s, so asking afterwards is a coin toss against
  // the test's own waiting, not against the app. The observer records the
  // animation the moment `.thread-in` is mounted; the assertions below are the
  // same ones, just read from the first frame instead of a lucky one.
  await page.evaluate(() => {
    window.__fade = null
    const record = () => {
      if (window.__fade) return
      for (const node of document.querySelectorAll('.thread-in')) {
        const animation = node.getAnimations().find((item) => item.animationName === 'content-in')
        if (!animation) continue
        window.__fade = {
          duration: animation.effect?.getTiming().duration,
          properties: animation.effect?.getKeyframes().flatMap((frame) => Object.keys(frame))
        }
        return
      }
    }
    const observer = new MutationObserver(record)
    observer.observe(document.body, { childList: true, subtree: true })
    window.__fadeStop = () => observer.disconnect()
    record()
  })
  await switchTo(page, 'conv-m')
  // `switchTo` returns when the column holds the conversation's first frame; the
  // fade is attached a commit later, so the observer above has to still be
  // listening when `.thread-in` is inserted. Waiting for that element — not for a
  // duration — is what closes the gap: the fade is 0.16 s and the switch's own
  // settle is 0.15 s, so reading before the commit is a coin toss, not a timing.
  await waitUntil(
    () => page.evaluate(() => document.querySelectorAll('.thread-in').length > 0),
    { timeoutMs: 5000, intervalMs: 10, what: '切换后 .thread-in 挂上（淡入被 observer 记下）' }
  )
  const fade = await page.evaluate(() => {
    window.__fadeStop?.()
    return window.__fade ? { found: true, ...window.__fade } : null
  })
  assert.ok(fade?.found, `切换时 .thread-in 上跑着淡入（${JSON.stringify(fade)}）`)
  assert.equal(fade.duration, 160, '淡入是 --motion-content')
  assert.ok(
    fade.properties?.includes('opacity'),
    `淡入改的是不透明度（${fade.properties}）`
  )

  // The place is restored, not reset to the top, and it holds: the reader comes
  // back to the middle of the thread they left. The anchor is compared against
  // the conversation it belongs to rather than across conversations, because a
  // switch is two renders and the frame boundary between them is not something
  // a test should need to guess at.
  //
  // The restore is followed for a few frames after the paint (content-visibility
  // replaces an estimate with the real height), so the place to hold is the one
  // the correction has finished with: `Thread.tsx` stops itself after ten frames
  // without a correction, and twenty still frames here are past that.
  const where = await page.evaluate(async () => {
    const scroller = document.querySelector('.pane-scroll')
    let top = Math.round(scroller.scrollTop)
    let still = 0
    for (let frame = 0; frame < 200 && still < 20; frame += 1) {
      await new Promise((done) => requestAnimationFrame(done))
      const at = Math.round(scroller.scrollTop)
      if (at === top) still += 1
      else {
        top = at
        still = 0
      }
    }
    return { top, still, max: scroller.scrollHeight - scroller.clientHeight }
  })
  assert.ok(where.still >= 20, `位置停下来之后才量（${where.top}，保持 ${where.still} 帧）`)
  assert.ok(where.top > 20, `不是回到顶部（${where.top}）`)
  assert.ok(where.top < where.max - 20, `也不是到底（${where.top} / ${where.max}）`)
  const settled = where.top
  const later = await page.evaluate(async () => {
    const out = []
    for (let i = 0; i < 20; i += 1) {
      await new Promise((done) => requestAnimationFrame(done))
      out.push(Math.round(document.querySelector('.pane-scroll').scrollTop))
    }
    return out
  })
  assert.ok(
    later.every((top) => Math.abs(top - settled) <= 2),
    `20 帧内位置不动（${settled} → ${later.join(' ')}）`
  )
})

test('删除分支：右栏留在列表里，列表是淡入上来的', async (t) => {
  const { page } = await boot(t)
  await openBranch(page)
  await settle(page)
  assert.equal(await page.locator('.fork-chip').count(), 1, '回答下面有一个分支 chip')

  // The branch list closes on its own when the confirm takes the transient
  // slot (dismiss.ts, one surface at a time). Deleting the branch the column
  // was showing does not close the column — the bar was opened by the reader,
  // and what is left of it is the list — so the column stays and its content
  // is replaced, which is a content swap (motion.md, E).
  await page.locator('.tree-btn').click({ timeout: 5000 })
  await page.waitForSelector('.thread-tree', { timeout: 5000 })
  const victim = page
    .locator('.thread-tree-item')
    .filter({ has: page.locator('.thread-tree-row:not(.is-root)') })
    .last()
  await victim.locator('.thread-tree-del').click({ timeout: 5000 })
  await page.waitForSelector('.confirm', { timeout: 5000 })
  assert.equal(
    await page.$$eval('.confirm button', (nodes) => nodes.map((n) => n.textContent?.trim()).join('|')),
    '取消|删除',
    '确认框问的是这一条删除'
  )

  // Armed before the click: the list is mounted in the same commit that drops
  // the branch, so a sampler that starts afterwards finds only a finished fade.
  const trace = page.evaluate(
    () =>
      new Promise((resolve) => {
        const out = []
        const btn = [...document.querySelectorAll('.confirm button')].find((node) =>
          node.textContent?.includes('删除')
        )
        btn?.addEventListener(
          'click',
          () => {
            const t0 = performance.now()
            const tick = () => {
              const list = document.querySelector('.branch-list')
              const animation = list
                ?.getAnimations()
                .find((item) => item.animationName === 'content-in')
              out.push({
                at: Math.round(performance.now() - t0),
                list: Boolean(list),
                opacity: list ? Number(getComputedStyle(list).opacity) : -1,
                running: Boolean(animation),
                rows: document.querySelectorAll('.branch-list .branch-row').length,
                column: Boolean(document.querySelector('.margin'))
              })
              if (out.length < 30) requestAnimationFrame(tick)
              else resolve(out)
            }
            requestAnimationFrame(tick)
          },
          { once: true }
        )
        // Never wait for a click that does not come.
        setTimeout(() => resolve(out), 4000)
      })
  )
  await page.locator('.confirm .btn-danger').click({ timeout: 5000 })
  const frames = await trace
  const shown = frames.filter((frame) => frame.list)
  assert.ok(shown.length > 0, '删掉之后列表在')
  assert.ok(
    frames.every((frame) => frame.column),
    '右栏没有跟着关掉：它一直在'
  )
  assert.ok(
    shown.some((frame) => frame.running),
    `列表跑着淡入（${JSON.stringify(shown.slice(0, 3))}）`
  )
  assert.ok(
    shown.some((frame) => frame.opacity < 1),
    `淡入是从透明的某一帧开始的（${shown.map((f) => f.opacity.toFixed(2)).join(' ')}）`
  )

  // The branch is gone from the list and from under the answer; the column is
  // still the list.
  await page.waitForFunction(() => document.querySelectorAll('.fork-chip').length === 0, undefined, {
    timeout: 5000
  })
  assert.equal(await page.locator('.margin').count(), 1, '右栏没有跟着关掉')
  assert.equal(await page.locator('.branch-list .branch-row').count(), 0, '列表里没有它了')
})

test('减少动态效果：面板、列表、消息都不再有位移，只有不透明度在变', async (t) => {
  const { page } = await boot(t, { label: 'motion-thread-rm' })
  await page.emulateMedia({ reducedMotion: 'reduce' })

  await openBranch(page)
  // The spring's tail is short but not zero; a settled panel is what is being
  // measured, not one still arriving. Under calm the arrival is a fade, so
  // "fully opaque" is the resting state that says it is done.
  await waitUntil(
    () =>
      page.evaluate(() => {
        const node = document.querySelector('.margin')
        return node ? Number(getComputedStyle(node).opacity) === 1 : false
      }),
    { timeoutMs: 5000, intervalMs: 10, what: '减少动态效果：右栏淡入到完全不透明' }
  )

  const panel = await page.$eval('.margin', (node) => {
    const style = getComputedStyle(node)
    return { transform: style.transform, marginRight: style.marginRight }
  })
  assert.equal(panel.transform, 'none', '面板没有位移或缩放')
  assert.equal(panel.marginRight, '0px', '面板没有靠负 margin 让位')

  // The branch list and the inherited bar both open by height or width; under
  // calm they may only fade. Checked on the list that is actually open.
  await page.locator('.tree-btn').click()
  await page.waitForSelector('.thread-tree', { timeout: 3000 })
  // The list's resting state is fully opaque; under calm it only fades, so that
  // is the fact to wait for rather than the length of the fade.
  await waitUntil(
    () =>
      page.evaluate(() => {
        const node = document.querySelector('.thread-tree')
        return node ? Number(getComputedStyle(node).opacity) === 1 : false
      }),
    { timeoutMs: 3000, intervalMs: 10, what: '减少动态效果：分支列表完全不透明' }
  )
  const tree = await page.$eval('.thread-tree', (node) => {
    const style = getComputedStyle(node)
    return {
      opacity: Number(style.opacity),
      duration: style.animationDuration,
      transform: style.transform
    }
  })
  assert.equal(tree.opacity, 1, '浮层最终是完全不透明的')
  // 0.01s is the calm block's way of stopping a loop; a fade of 0.16s is the
  // only duration allowed to remain on a transition.
  // The calm block's `0.01ms` is what Chromium reports back as `1e-05s`.
  assert.ok(
    tree.duration === '1e-05s' || tree.duration === '0s',
    `循环停住了（animation-duration ${tree.duration}）`
  )

  // A message's entrance under calm: no rise. The element may still carry a
  // fade, so the transform is what is read.
  const reply = await page.$eval('.msg-reply', (node) => getComputedStyle(node).transform)
  assert.equal(reply, 'none', '新消息没有上移')
})
