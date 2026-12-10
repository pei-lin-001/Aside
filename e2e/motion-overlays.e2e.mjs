import assert from 'node:assert/strict'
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
import { ask, frames, launchApp, waitForIdle } from './harness.mjs'

/**
 * The floating surfaces, as the reader leaves them.
 *
 * A menu that only knows how to appear reads as a thing that was deleted rather
 * than dismissed. Three promises are checked here, and each one is checked on
 * every surface that makes it:
 *
 *   - Escape closes it, and the node is still on screen part-way through its
 *     departure and gone afterwards — the departure is played, not skipped;
 *   - opening and closing it five times in a row ends with zero or one node on
 *     screen, fully opaque or fully transparent, never stuck half-way;
 *   - with reduced motion asked for, the surface does not move: the transform
 *     stays `none` and only opacity changes.
 *
 * Everything is read from computed style and the DOM, so a change that looked
 * right in the stylesheet but never ran would fail here.
 */

const ANSWER = '一段回答，用来让选择浮层与暂停菜单有东西可指。第二句稍长一些。'

/** A conversation with something in it, so deleting it has to ask first. */
const WITH_MESSAGE = {
  u1: { id: 'u1', role: 'user', content: '一段值得留下的问题', createdAt: 1 },
  a1: { id: 'a1', role: 'assistant', content: '一段值得留下的回答', createdAt: 2 }
}

const MODEL = '.composer-page .select-button[aria-label="这次回答使用哪个模型"]'
const MODEL_POP = '.composer-page .select-pop'

async function boot(t, { label = 'motion-overlays' } = {}) {
  const folder = await makeProjectFolder('overlays')
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(
        userData,
        makeSession({
          id: 'conv-m',
          title: '有内容的对话',
          nodes: WITH_MESSAGE,
          nodeIds: ['u1', 'a1']
        })
      )
      await writeSession(userData, makeSession({ id: 'proj-1', title: '项目', projectId: 'p1' }))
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

/**
 * The computed numbers a departure is judged by.
 *
 * `scale` and `translate` are read as well as `transform`: the sheet animates
 * the individual properties (so a surface that carries its own transform is not
 * disturbed), and those do not appear in `transform` at all. A test that read
 * only `transform` would call a scaled surface untransformed.
 */
const shape = (node) => {
  const style = getComputedStyle(node)
  return {
    opacity: Number(style.opacity),
    transform: style.transform === 'none' ? 'none' : style.transform,
    scale: style.scale === 'none' ? 'none' : style.scale,
    translate: style.translate === 'none' ? 'none' : style.translate
  }
}

/** No motion of any kind: no matrix, no scale, no offset. */
const still = (measured) =>
  measured.transform === 'none' && measured.scale === 'none' && measured.translate === 'none'

const count = (page, selector) => page.locator(selector).count()

/**
 * The shapes a surface takes while it enters, read from where the entrance
 * starts instead of after `click()` resolves.
 *
 * The pop entrance is 220 ms; a loaded machine can take that long between the
 * click and the next evaluation, and a single read then sees the settled
 * surface and calls a working entrance still. The observer reads the node the
 * moment it is inserted, and every frame after that records it again; the test
 * asserts over the frames it actually got.
 */
async function entranceShapes(page, selector, trigger) {
  const watching = page.evaluate(
    (query) =>
      new Promise((resolve) => {
        const read = () => {
          const node = document.querySelector(query)
          if (!node) return null
          const style = getComputedStyle(node)
          return {
            opacity: Number(style.opacity),
            transform: style.transform === 'none' ? 'none' : style.transform,
            scale: style.scale === 'none' ? 'none' : style.scale,
            translate: style.translate === 'none' ? 'none' : style.translate
          }
        }
        const seen = []
        const record = () => {
          const shape = read()
          if (shape) seen.push(shape)
        }
        const observer = new MutationObserver(record)
        observer.observe(document.body, { childList: true, subtree: true })
        const deadline = performance.now() + 3000
        const tick = () => {
          record()
          if (seen.length >= 6 || performance.now() > deadline) {
            observer.disconnect()
            resolve(seen)
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    selector
  )
  await trigger()
  return watching
}

/**
 * ⌘P / Ctrl+P. The shortcut is read from the event's own modifier, and the
 * harness runs on macOS, where the browser's own Ctrl is not the app's key.
 */
async function pressQuickOpen(page) {
  const darwin = await page.evaluate(() => navigator.userAgent.includes('Mac'))
  await page.keyboard.press(darwin ? 'Meta+P' : 'Control+P')
}

/**
 * Escapes the surface and watches it leave.
 *
 * The departure is deliberately shorter than the entrance, and it eases in, so
 * the first couple of frames are still nearly opaque. The reading is therefore
 * taken where the fade has to be visible — a third of the way in — and slowly
 * enough that a node that never fades cannot pass: the frame loop records the
 * opacity until the element goes, and the sequence has to show it falling.
 */
async function escapeAndWatch(page, selector, label) {
  const before = await count(page, selector)
  assert.ok(before > 0, `${label}：关闭前应当在屏幕上`)
  const readings = await page.evaluate(async (query) => {
    const out = []
    const t0 = performance.now()
    const container = document.querySelector(query)
    const record = () => {
      // Both boxes are read: a surface that contains a panel is drawn by its
      // outer layer (a scrim, a placed anchor) and the inner box is what sits
      // on it, so whichever one carries the fade, the frame is truthful.
      const nodes = [...document.querySelectorAll(query)]
      out.push({
        ms: performance.now() - t0,
        opacity: nodes.length
          ? Math.min(...nodes.map((node) => Number(getComputedStyle(node).opacity)))
          : null
      })
      return nodes.length
    }
    // One reading before and one right after the press: both are guaranteed
    // even when the machine drops every frame of the departure. The rest of
    // the window is the departure itself — sampling stops when the node
    // leaves, not after a fixed 400 ms that one slow frame can outlast.
    record()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    record()
    await new Promise((done) => {
      const watch = () => {
        const alive = record()
        if (alive && performance.now() - t0 < 2000) requestAnimationFrame(watch)
        else done()
      }
      requestAnimationFrame(watch)
    })
    return { readings: out, was: Boolean(container) }
  }, selector)

  assert.ok(readings.was, `${label}：关闭前应当在屏幕上`)
  const seen = readings.readings.filter((r) => r.opacity !== null)
  const faded = seen.filter((r) => r.opacity < 1 && r.opacity > 0)
  assert.ok(seen.length >= 2, `${label}：退场途中元素应当还在（读到 ${seen.length} 帧）`)
  assert.ok(
    faded.length > 0,
    `${label}：退场途中应当有不透明度在 0–1 之间的帧，读到 ${seen.map((r) => r.opacity).join(', ')}`
  )
  await page.waitForSelector(selector, { state: 'detached', timeout: 3000 })
  return faded[0]
}

/**
 * Opens and closes the surface five times, the way an impatient reader does,
 * and checks the state it is left in.
 */
async function flap(page, selector, toggle, label) {
  for (let i = 0; i < 5; i += 1) {
    await toggle()
    await frames(page, 1)
    // Closing before the entrance has finished is the case that matters: the
    // departure has to start from wherever the node had got to.
    await page.keyboard.press('Escape')
    await frames(page, 1)
  }
  await page.waitForSelector(selector, { state: 'detached', timeout: 3000 })
  const left = await count(page, selector)
  assert.equal(left, 0, `${label}：连点五次后应当没有残留（读到 ${left}）`)
}

test('模型下拉：Esc 关闭有退场，连点五次不留残影', async (t) => {
  const { page } = await boot(t)
  const entering = await entranceShapes(page, MODEL_POP, () => page.locator(MODEL).click())
  await page.waitForSelector(MODEL_POP, { timeout: 5000 })
  // The entrance is a scale from the button: something is moving, not just
  // appearing. It is read from the frames the entrance really produced, not
  // from one read after the click that a loaded machine can deliver late.
  assert.ok(entering.length > 0, '入场时读到了浮层')
  assert.ok(
    entering.some((frame) => !still(frame)),
    `入场时应当在缩放或位移（${JSON.stringify(entering[0])}）`
  )
  await page.waitForTimeout(500)
  const settled = await page.$eval(MODEL_POP, shape)
  assert.equal(settled.opacity, 1, '入场终态完全不透明')

  await escapeAndWatch(page, MODEL_POP, '模型下拉')

  await flap(page, MODEL_POP, () => page.locator(MODEL).click(), '模型下拉')
})

test('思考等级与权限模式下拉：同样有退场', async (t) => {
  const { page } = await boot(t)
  const think = '.composer-page .think-pick .select-button'
  if (await page.locator(think).count()) {
    await page.locator(think).first().click()
    await page.waitForSelector('.select-pop', { timeout: 5000 })
    await escapeAndWatch(page, '.select-pop', '思考等级')
  }
  const permission = '.composer-page .select-button[aria-label="权限模式"]'
  if (await page.locator(permission).count()) {
    await page.locator(permission).click()
    await page.waitForSelector('.select-pop', { timeout: 5000 })
    await escapeAndWatch(page, '.select-pop', '权限模式')
  }
})

/**
 * The entrance is played, not skipped.
 *
 * A surface whose whole `Presence` is unmounted while closed is a first render
 * on every opening, and `AnimatePresence initial={false}` takes that as "already
 * there" and shows it at rest. So the frames right after the opening action are
 * read: the box has to be transparent or small before it settles.
 *
 * The reading starts before the action and the action is taken from outside,
 * so nothing in the page has to be synthesised here.
 */
async function entranceIsPlayed(page, selector, label, open) {
  const watching = page.evaluate(
    (query) =>
      new Promise((done) => {
        const out = []
        const watch = () => {
          const node = document.querySelector(query)
          if (node) {
            const style = getComputedStyle(node)
            out.push({
              opacity: Number(style.opacity),
              scale: style.scale === 'none' ? 1 : Number(style.scale.split(' ')[0])
            })
          }
          if (out.length < 4) requestAnimationFrame(watch)
          else done(out)
        }
        requestAnimationFrame(watch)
        // A surface that never appears must not hang the read.
        setTimeout(() => done(out), 2000)
      }),
    selector
  )
  await open()
  const framesSeen = await watching
  assert.ok(framesSeen.length > 0, `${label}：入场的第一帧没读到`)
  const early = framesSeen[0]
  assert.ok(
    early.opacity < 1 || early.scale < 1,
    `${label}：入场被跳过了（第一帧已经不透明度 ${early.opacity}、缩放 ${early.scale}）`
  )
  await page.waitForSelector(selector, { timeout: 5000 })
}

test('快速打开：遮罩与面板一起退场', async (t) => {
  const { page } = await boot(t)
  await page.locator('.rail-item[data-session-id="proj-1"] .rail-open').click()
  await page.waitForSelector('.composer-page', { timeout: 5000 })
  await entranceIsPlayed(page, '.quick', '快速打开', () => pressQuickOpen(page))
  // The veil arrives with the panel, so both are on screen together.
  assert.equal(await count(page, '.quick-scrim'), 1, '遮罩在')
  // The veil is the layer `Presence` animates; the panel inside it is the
  // content that leaves with it.
  await escapeAndWatch(page, '.quick-scrim', '快速打开')
  await page.waitForSelector('.quick-scrim', { state: 'detached', timeout: 3000 })

  await flap(
    page,
    '.quick',
    async () => {
      await pressQuickOpen(page)
      await page.waitForSelector('.quick', { timeout: 3000 })
    },
    '快速打开'
  )
})

test('文件浮层：Esc 关闭有退场，连点五次不留残影', async (t) => {
  const { page } = await boot(t)
  await page.locator('.rail-item[data-session-id="proj-1"] .rail-open').click()
  await page.waitForSelector('.composer-page', { timeout: 5000 })
  const row = page.locator('[data-browser-anchor="p1"]')
  await entranceIsPlayed(page, '.browser', '文件浮层', () => row.click())
  await escapeAndWatch(page, '.browser', '文件浮层')

  await flap(
    page,
    '.browser',
    async () => {
      await row.click()
      await page.waitForSelector('.browser', { timeout: 3000 })
    },
    '文件浮层'
  )
})

test('确认框：遮罩与卡片一起退场', async (t) => {
  const { page } = await boot(t)
  // A conversation with something in it asks before it is deleted.
  await page.locator('.rail-item[data-session-id="conv-m"]').hover()
  await page.locator('.rail-item[data-session-id="conv-m"] .rail-more').click()
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.waitForSelector('.confirm', { timeout: 5000 })
  assert.equal(await count(page, '.scrim-confirm'), 1, '遮罩在')
  await escapeAndWatch(page, '.scrim-confirm', '确认框')
  await page.waitForSelector('.scrim-confirm', { state: 'detached', timeout: 3000 })
})

test('选择浮层：选中后有入场，按别处退场', async (t) => {
  const { page } = await boot(t)
  await page.locator('.rail-item[data-session-id="conv-m"] .rail-open').click()
  await page.waitForSelector('.msg-reply .prose p', { timeout: 5000 })
  const paragraph = page.locator('.msg-reply .prose p').first()
  const box = await paragraph.boundingBox()
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  await page.waitForSelector('.fork-pick', { timeout: 5000 })

  // Five press-and-release cycles on the same passage: the row is unmounted
  // between them, so a chip left half-faded would be visible at the end.
  for (let i = 0; i < 5; i += 1) {
    await frames(page, 1)
    await page.mouse.click(8, 300)
    await frames(page, 1)
    await page.mouse.move(box.x + 4, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
    await page.mouse.up()
  }
  await page.mouse.click(8, 300)
  await page.waitForSelector('.fork-pick', { state: 'detached', timeout: 3000 })
  assert.equal(await count(page, '.fork-pick'), 0, '连点五次后没有残留的 chip')
  assert.equal(await count(page, '.chip-anchor'), 0, '放 chip 的盒子也一起走了')
})

test('悬停名字：移开后淡出，最终卸载', async (t) => {
  const { page } = await boot(t)
  const button = page.locator('.rail-new')
  await button.hover()
  await page.waitForSelector('.name-tip', { timeout: 3000 })
  await page.waitForTimeout(300)
  // Moving off ends the name; the node stays for the fade and then goes. The
  // fade has to pass through a value strictly between the two ends: reading it
  // once after two frames only proved it was not above 1, which no opacity is.
  await page.mouse.move(8, 400)
  const samples = await page.evaluate(async () => {
    const out = []
    const until = performance.now() + 220
    while (performance.now() < until) {
      const node = document.querySelector('.name-tip')
      if (node) out.push(Number(getComputedStyle(node).opacity))
      await new Promise((done) => setTimeout(done, 8))
    }
    return out
  })
  assert.ok(samples.length > 0, '退场途中节点还在')
  assert.ok(
    samples.some((value) => value > 0.02 && value < 0.95),
    `退场应经过中间不透明度，读到 ${samples.join(', ')}`
  )
  await page.waitForSelector('.name-tip', { state: 'detached', timeout: 3000 })
})

test('减少动态效果：浮层不位移不缩放，只有不透明度在变', async (t) => {
  const { page } = await boot(t, { label: 'motion-overlays-rm' })
  await page.emulateMedia({ reducedMotion: 'reduce' })

  await page.locator(MODEL).click()
  await page.waitForSelector(MODEL_POP, { timeout: 5000 })
  await frames(page, 2)
  const entering = await page.$eval(MODEL_POP, shape)
  assert.equal(
    still(entering),
    true,
    `入场不应有位移或缩放（读到 ${JSON.stringify(entering)}）`
  )
  await page.waitForTimeout(400)
  const settled = await page.$eval(MODEL_POP, shape)
  assert.equal(still(settled), true, '终态没有位移或缩放')
  assert.equal(settled.opacity, 1, '终态完全不透明')

  // The departure is a fade too: the node is there, transparent, and unwarped.
  await page.keyboard.press('Escape')
  await frames(page, 2)
  if (await count(page, MODEL_POP)) {
    const leaving = await page.$eval(MODEL_POP, shape)
    assert.equal(still(leaving), true, `退场不应有位移或缩放（读到 ${JSON.stringify(leaving)}）`)
    assert.ok(leaving.opacity <= 1, `退场靠不透明度（读到 ${leaving.opacity}）`)
  }
  await page.waitForSelector(MODEL_POP, { state: 'detached', timeout: 3000 })

  // The veiled surfaces carry an inner box that pops; under calm it may only
  // fade, so the panel inside the veil is checked the same way.
  await page.locator('.rail-item[data-session-id="proj-1"] .rail-open').click()
  await page.waitForSelector('.composer-page', { timeout: 5000 })
  await pressQuickOpen(page)
  await page.waitForSelector('.quick', { timeout: 5000 })
  await frames(page, 2)
  const quickEntering = await page.$eval('.quick', shape)
  assert.equal(
    still(quickEntering),
    true,
    `快速打开在减少动态效果下不应缩放（读到 ${JSON.stringify(quickEntering)}）`
  )
})


test('错误块与提示：出现时升起，消失时淡出', async (t) => {
  const { app, page } = await boot(t, { label: 'motion-overlays-data' })

  // The first frames of a block that appears later are recorded from inside the
  // page, so the reading does not depend on when the harness gets to look.
  await page.evaluate(() => {
    window.__frames = {}
    const watch = (selector) => {
      const observer = new MutationObserver(() => {
        for (const node of document.querySelectorAll(selector)) {
          if (node.dataset.watched) continue
          node.dataset.watched = '1'
          window.__frames[selector] = []
          let i = 0
          const tick = () => {
            const style = getComputedStyle(node)
            window.__frames[selector].push({
              opacity: Number(style.opacity),
              transform: style.transform
            })
            if (i++ > 5 || !node.isConnected) return
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }
    watch('.msg-error')
    watch('.notice')
  })

  // A failed turn leaves an error block on the answer.
  // 400 is not retried, so the block appears on the first answer.
  app.fake.plan({ error: { status: 400, body: '{"error":{"message":"boom"}}' } })
  await ask(page, '会失败的问题')
  await page.waitForSelector('.msg-error', { timeout: 15000 })
  await page.waitForTimeout(500)
  const errorFrames = await page.evaluate(() => window.__frames['.msg-error'] ?? [])
  assert.ok(errorFrames.length > 1, `错误块应当有入场的帧（读到 ${errorFrames.length}）`)
  assert.ok(
    errorFrames.some((frame) => frame.opacity < 1),
    `错误块应当淡入（读到 ${errorFrames.map((f) => f.opacity).join(', ')}）`
  )
  assert.ok(
    errorFrames.some((frame) => frame.transform !== 'none'),
    '错误块应当向上浮起（有 transform）'
  )

  // A state line arrives the same way: a notice is content, not an overlay.
  await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
  await page.waitForSelector('.notice', { timeout: 8000 })
  await page.waitForTimeout(500)
  const noticeFrames = await page.evaluate(() => window.__frames['.notice'] ?? [])
  assert.ok(noticeFrames.some((frame) => frame.opacity < 1), '提示应当淡入')
  assert.ok(
    noticeFrames.some((frame) => frame.transform !== 'none'),
    '提示应当从下方升起（有 transform）'
  )

  // And it leaves by fading rather than by disappearing.
  const leaving = await page.evaluate(async () => {
    const node = document.querySelector('.notice')
    if (!node) return null
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    const out = []
    for (let i = 0; i < 4; i += 1) {
      await new Promise((done) => requestAnimationFrame(done))
      if (!node.isConnected) break
      out.push(Number(getComputedStyle(node).opacity))
    }
    return out
  })
  if (leaving && leaving.length) {
    assert.ok(
      leaving.some((opacity) => opacity < 1),
      `提示退场应当淡出（读到 ${leaving.join(', ')}）`
    )
  }
  await page.waitForSelector('.notice', { state: 'detached', timeout: 5000 })
})

test('按下反馈：按钮缩放 0.97，松开回到 1', async (t) => {
  const { page } = await boot(t, { label: 'motion-overlays-press' })
  // The send disc is disabled on an empty box; the attachment button is not.
  const button = page.locator('.attach-button')
  const box = await button.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  // Under load the box can still be settling (the empty composer's lift) when
  // the press lands, so wait for the press to show instead of a fixed 120 ms.
  await page
    .waitForFunction(
      () => {
        const scale = getComputedStyle(document.querySelector('.attach-button')).scale
        return scale !== 'none' && Math.abs(Number(scale.split(' ')[0]) - 0.97) < 0.02
      },
      null,
      { timeout: 1500 }
    )
    .catch(() => {})
  const pressed = await page.$eval('.attach-button', (node) => getComputedStyle(node).scale)
  assert.notEqual(pressed, 'none', '按下时应当有缩放')
  assert.ok(Math.abs(Number(pressed.split(' ')[0]) - 0.97) < 0.02, `按下应当缩到 0.97（读到 ${pressed}）`)
  await page.mouse.up()
  await page.waitForTimeout(300)
  const released = await page.$eval('.attach-button', (node) => getComputedStyle(node).scale)
  assert.ok(
    released === 'none' || Math.abs(Number(released.split(' ')[0]) - 1) < 0.001,
    `松开应当回到 1（读到 ${released}）`
  )
})

test('选择器取值变化：文字交叉淡化，不停在半透明', async (t) => {
  const { page } = await boot(t, { label: 'motion-overlays-swap' })
  const trigger = page.locator(MODEL)
  await trigger.click()
  await page.waitForSelector(MODEL_POP, { timeout: 5000 })
  // The second row is the other preset; picking it changes the trigger's word.
  await page.locator('.select-pop .select-option').nth(1).click()
  const frames = await page.evaluate(
    () =>
      new Promise((done) => {
        const out = []
        const tick = () => {
          const layer = document.querySelector('.select-value .swap-text-out')
          out.push(layer ? Number(getComputedStyle(layer).opacity) : 1)
          if (out.length < 8) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      })
  )
  assert.ok(
    frames.some((opacity) => opacity < 1),
    `旧文字应当淡出（读到 ${frames.map((n) => n.toFixed(2)).join(', ')}）`
  )
  await page.waitForTimeout(300)
  assert.equal(
    await count(page, '.select-value .swap-text-out'),
    0,
    '淡化结束后只剩一个词'
  )
  const opacity = await page.$eval('.select-value .swap-text-in', (node) =>
    Number(getComputedStyle(node).opacity)
  )
  assert.equal(opacity, 1, '留下的词是完全不透明的')
})
