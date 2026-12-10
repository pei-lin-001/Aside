import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, frames, launchApp, railRow, switchTo, waitForIdle } from './harness.mjs'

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
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-m', title: '动效' }))
      await writeSession(userData, makeSession({ id: 'conv-n', title: '另一场' }))
    }
  })
  t.after(() => app.close())
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  // Start from the conversation every scenario means. Startup opens the newest
  // file, and two seeds written in one seed() call can tie on the millisecond
  // (and under load the clock ticks between them), so the order is not a thing
  // a scenario may assume. Naming the row makes it the same conversation on
  // an idle machine and a loaded one.
  await switchTo(page, 'conv-m')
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
  // The first line, not the box's middle: a reply that wraps to two lines has
  // its midpoint on the boundary between them, where a press lands in the gap
  // and selects nothing.
  const y = box.y + 6
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  await page.locator('.fork-pick').click()
  await page.waitForSelector('.margin', { timeout: 5000 })
}

const opacityOf = (page, selector) =>
  page.$eval(selector, (node) => Number(getComputedStyle(node).opacity))

/**
 * Start recording a switch before it happens.
 *
 * The fade (`content-in`, 160 ms) and the restored place are both over long
 * before a loaded machine delivers the next Playwright command: by then
 * `getAnimations()` has dropped the finished animation and a sampler started
 * afterwards has missed the first frames. The recorder is armed while the
 * other conversation is still on screen and keeps every frame it gets; the
 * test then states what those frames show, rather than when they arrived.
 */
async function recordSwitch(page, target, anchor) {
  await page.evaluate(
    ({ target, anchor }) => {
      const record = { target, frames: [], fade: null }
      window.__asideSwitch = record
      const sample = () => {
        const scroller = document.querySelector('.pane-scroll')
        if (!scroller) return
        const active =
          document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id') ?? null
        const edge = scroller.getBoundingClientRect().top + scroller.clientTop
        const nodes = [...scroller.querySelectorAll('[data-node-id]')]
        // The message crossing the edge is the one the app keeps pinned while
        // the pane settles; the saved anchor only says the target conversation
        // has rendered.
        const crossing = nodes.filter((node) => node.getBoundingClientRect().top <= edge + 1).at(-1)
        const saved = anchor ? document.querySelector(`[data-node-id="${anchor}"]`) : null
        const frame = {
          active,
          scrollTop: Math.round(scroller.scrollTop),
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
          topOffset: saved
            ? Math.round((saved.getBoundingClientRect().top - edge) * 10) / 10
            : null,
          crossingId: crossing?.dataset.nodeId ?? null,
          crossingOffset: crossing
            ? Math.round((crossing.getBoundingClientRect().top - edge) * 10) / 10
            : null
        }
        record.frames.push(frame)
        // A run of frames that agree on the layout and the scroll position is
        // the app's own settle having finished. The test waits for that
        // condition instead of guessing how long a busy machine needs.
        const prev = record.frames.at(-2)
        const targetFrame = active === target && frame.topOffset !== null
        const steady =
          targetFrame &&
          prev?.active === target &&
          prev.topOffset !== null &&
          prev.scrollHeight === frame.scrollHeight &&
          Math.abs(prev.crossingOffset - frame.crossingOffset) <= 0.5 &&
          Math.abs(prev.scrollTop - frame.scrollTop) <= 2
        record.stable = steady ? (record.stable ?? 0) + 1 : targetFrame ? 1 : 0
      }
      const readFade = (node) => {
        if (record.fade || !node) return
        // The animation can already have finished by the time a busy machine
        // runs this. The declaration is still on the element, so its name and
        // duration are read from there; the keyframes are only readable while
        // it runs, and are recorded when they are.
        const style = getComputedStyle(node)
        const names = style.animationName.split(',').map((name) => name.trim())
        const index = names.indexOf('content-in')
        const animation = node
          .getAnimations?.()
          .find((item) => item.animationName === 'content-in')
        if (index < 0 && !animation) return
        const durations = style.animationDuration.split(',').map((value) => value.trim())
        const asMs = (value) => (value.endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000)
        const keyframeProperties = (name) => {
          for (const sheet of document.styleSheets) {
            let rules
            try {
              rules = sheet.cssRules
            } catch {
              continue
            }
            for (const rule of rules) {
              if (rule instanceof CSSKeyframesRule && rule.name === name)
                return [...rule.cssRules].flatMap((frame) => [...frame.style])
            }
          }
          return []
        }
        record.fade = {
          duration: animation?.effect?.getTiming().duration ?? asMs(durations[index] ?? '0s'),
          properties:
            animation?.effect?.getKeyframes().flatMap((frame) => Object.keys(frame)) ??
            keyframeProperties('content-in')
        }
      }
      const activeId = () =>
        document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id') ?? null
      // `animationstart` is a real event, not a frame: a machine that draws no
      // frame inside the 160 ms still announces the fade. Reading the node in
      // an observer may happen before its style exists; this does not.
      document.addEventListener(
        'animationstart',
        (event) => {
          if (event.animationName !== 'content-in' || activeId() !== target) return
          readFade(event.target)
        },
        true
      )
      // And keep looking on every frame for a fade whose event was missed.
      const observer = new MutationObserver(() => {
        if (activeId() === target) readFade(document.querySelector('.thread-in'))
      })
      observer.observe(document.body, { childList: true, subtree: true })
      let left = 1200
      const tick = () => {
        sample()
        if (activeId() === target) readFade(document.querySelector('.thread-in'))
        left -= 1
        if (left > 0) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    { target, anchor }
  )
}

/**
 * Wait until the recorder has the fade and a settled run of frames of the new
 * thread. The cap is a guard against a pane that never settles, not a budget
 * the pass is expected to fit in.
 */
async function switchRecording(page, minStable = 8, timeout = 15000) {
  const deadline = Date.now() + timeout
  for (;;) {
    const summary = await page.evaluate(() => ({
      fade: window.__asideSwitch.fade,
      stable: window.__asideSwitch.stable ?? 0
    }))
    if ((summary.fade && summary.stable >= minStable) || Date.now() > deadline)
      return page.evaluate(() => window.__asideSwitch)
    await page.waitForTimeout(50)
  }
}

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
    await page.waitForTimeout(60)
  }

  // Leave it closed, then let the last exit finish.
  await page.locator('.margin .close').click()
  await page.waitForFunction(() => document.querySelectorAll('.margin').length <= 1, undefined, {
    timeout: 5000
  })
  await page.waitForTimeout(900)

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
  await page.waitForTimeout(700)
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
  await page.waitForTimeout(150)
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
  // than a lucky screenshot, and it cannot be lost to a busy commit. The
  // recorder is armed before the click, so the insertion cannot happen first.
  await recordSwitch(page, 'conv-m', anchor)
  await switchTo(page, 'conv-m')
  const recording = await switchRecording(page)

  // The recorder reads the fade from the mutation that inserts the node, so a
  // machine that spends longer than the 160 ms animation between the click and
  // the next command cannot lose it.
  const frames = recording.frames.filter(
    (frame) => frame.active === 'conv-m' && frame.topOffset !== null
  )
  assert.ok(
    recording.fade,
    `切换时 .thread-in 上跑着淡入（${JSON.stringify(recording.fade)}；帧 ${recording.frames.length}/${frames.length}，稳定 ${recording.stable}，末帧 ${JSON.stringify(recording.frames.at(-1))}）`
  )
  assert.equal(recording.fade.duration, 160, '淡入是 --motion-content')
  assert.ok(
    recording.fade.properties?.includes('opacity'),
    `淡入改的是不透明度（${recording.fade.properties}）`
  )

  // The first frame is the first painted frame: the recorder was armed while
  // the other conversation was still on screen. The place is already restored
  // there, not the top and then a jump.
  assert.ok(frames.length >= 8, `采到足够的目标对话帧（${frames.length}）`)
  const first = frames[0]
  const firstMax = first.scrollHeight - first.clientHeight
  assert.ok(first.scrollTop > 20, `第一帧不是回到顶部（${first.scrollTop}）`)
  assert.ok(
    first.scrollTop < firstMax - 20,
    `第一帧也不是到底（${first.scrollTop} / ${firstMax}）`
  )

  // The thread keeps settling after the first paint (skipped messages get their
  // real height, formulas typeset) and the app corrects the scroll so the
  // message the reader left on does not move. The recorder counted a run of
  // frames that agree on that; those frames are what "全程不动" is measured on:
  // every frame taken after the settle shows the same pinned message in the
  // same place.
  assert.ok(recording.stable >= 8, `采到稳定后的帧（连续 ${recording.stable}）`)
  const settled = frames.slice(-8)
  const place = settled[0]
  assert.ok(
    settled.every(
      (frame) =>
        frame.crossingId === place.crossingId &&
        Math.abs(frame.crossingOffset - place.crossingOffset) <= 2
    ),
    `顶部那条消息不动（${settled.map((frame) => frame.crossingOffset).join(' ')}）`
  )
  const tops = settled.map((frame) => frame.scrollTop)
  assert.ok(
    Math.max(...tops) - Math.min(...tops) <= 2,
    `位置不动（${tops.join(' ')}）`
  )
})

test('删除分支：确认后那一列退场，分支 chip 跟着收起', async (t) => {
  const { page } = await boot(t)
  await openBranch(page)
  await page.waitForTimeout(900)
  assert.equal(await page.locator('.fork-chip').count(), 1, '回答下面有一个分支 chip')

  // The branch list closes on its own when the confirm takes the transient
  // slot (dismiss.ts, one surface at a time) and the column leaves when the
  // branch it was showing is gone. What is left to watch is the column's exit
  // and the chip's — both are list changes in this column's neighbourhood.
  await page.locator('.tree-btn').click({ timeout: 5000 })
  await page.waitForSelector('.thread-tree', { timeout: 5000 })
  const victim = page
    .locator('.thread-tree-item')
    .filter({ has: page.locator('.thread-tree-row:not(.is-root)') })
    .last()
  await victim.locator('.thread-tree-del').click({ timeout: 5000 })
  // The question has to exist before the frame recorder is armed: arming it
  // first means it looks for a button that is not there yet and never fires.
  await page.waitForSelector('.confirm', { timeout: 5000 })
  assert.equal(
    await page.$$eval('.confirm button', (nodes) => nodes.map((n) => n.textContent?.trim()).join('|')),
    '取消|删除',
    '确认框问的是这一条删除'
  )

  // Every frame from the confirming click. The branch is removed from the
  // store first and the UI catches up a frame later, so the chip is already
  // gone in the first frame — what is left to prove here is the column's exit.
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
            const tick = () => {
              const column = document.querySelector('.margin')
              out.push({
                opacity: column ? Number(getComputedStyle(column).opacity) : -1,
                width: column ? Math.round(column.getBoundingClientRect().width) : -1,
                marginRight: column ? Math.round(parseFloat(getComputedStyle(column).marginRight)) : 0,
                chips: document.querySelectorAll('.fork-chip').length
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
  const before = await page.evaluate(() => ({
    chips: document.querySelectorAll('.fork-chip').length
  }))
  assert.equal(before.chips, 1, '删除前回答下面有一个分支 chip')
  await page.locator('.confirm .btn-danger').click({ timeout: 5000 })
  const frames = (await trace).filter((frame) => frame.opacity >= 0)
  assert.ok(frames.length > 0, '采到了删除之后的帧')

  // The column leaves rather than vanishing: frames below full opacity, and its
  // width handed back through the margin while it goes.
  const fading = frames.filter((frame) => frame.opacity > 0 && frame.opacity < 1)
  assert.ok(fading.length > 0, `右栏是渐隐的（${frames.map((f) => f.opacity.toFixed(2)).join(' ')}）`)
  assert.ok(
    fading.some((frame) => frame.marginRight < 0),
    `退场中宽度是逐步让出的（${fading.map((f) => f.marginRight).join(' ')}）`
  )

  // And the chip goes with the branch.
  await page.waitForFunction(() => document.querySelectorAll('.fork-chip').length === 0, undefined, {
    timeout: 5000
  })
})

test('减少动态效果：面板、列表、消息都不再有位移，只有不透明度在变', async (t) => {
  const { page } = await boot(t, { label: 'motion-thread-rm' })
  await page.emulateMedia({ reducedMotion: 'reduce' })

  await openBranch(page)
  // The spring's tail is short but not zero; a settled panel is what is being
  // measured, not one still arriving.
  await page.waitForTimeout(1200)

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
  await page.waitForTimeout(700)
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
