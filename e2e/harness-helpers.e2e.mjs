/**
 * The bridge helpers every migrated e2e uses (`settle`, `goto`, `act`,
 * `snapshot`, `audit`), called against the real page.
 *
 * The unit tests in tests/harnessHelpers.test.mjs drive the helpers with a fake
 * page, and a fake page cannot know how Playwright serialises what the page
 * returns: on 2026-12-03 every async bridge method came back as `{}` (a promise
 * nested in the returned object) while the units were green. This file is the
 * check a fake cannot be: each helper once, on a real launch, with the shape of
 * its answer asserted.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, audit, goto, launchApp, settle, snapshot } from './harness.mjs'
import { speedMotion } from '../scripts/debug/harnessHelpers.mjs'
import { seedTour } from './tourFixtures.mjs'

test('助手在真实页面上：settle / goto / act / snapshot / audit 都拿到桥的真实回答', { timeout: 120_000 }, async (t) => {
  // Real motion: this test is about the *shape* of what the helpers answer
  // (`waitedFor` is the signals busy when settle began), so the page has to be
  // at the reader's speed for it. The speed-up has its own test below.
  const app = await launchApp({ seed: seedTour, label: 'harness-helpers', motion: 'real' })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })

  const settled = await settle(page)
  assert.equal(settled.ok, true)
  assert.equal(typeof settled.waitedMs, 'number')
  assert.ok(Array.isArray(settled.waitedFor) && settled.waitedFor.length > 0)

  const went = await goto(page, 'settings:阅读')
  assert.equal(went.ok, true)
  assert.equal(typeof went.waitedMs, 'number')

  const shot = await snapshot(page)
  assert.equal(shot.place, 'settings')
  assert.ok(Array.isArray(shot.landmarks) && shot.landmarks.length > 0)

  const report = await audit(page, { known: [] }).catch((error) => error)
  // audit throws only on violations outside `known`; either way it answered.
  assert.ok(Array.isArray(report) || report instanceof Error)

  // A wrong place is an error, not a quiet settle where the page already was.
  await assert.rejects(() => goto(page, 'settings:不存在'), /页签只能是/)
  await assert.rejects(() => goto(page, { kind: 'nowhere' }), /unknown place/)

  await goto(page, 'library')
  const acted = await act(page, 'hover:library-row')
  assert.equal(acted.ok, true)
  assert.equal(acted.settle.ok, true)
})

/**
 * `speedMotion` on a real page: both halves of the speed-up at once, the final
 * geometry left exactly where the real-speed page leaves it, and the switch
 * reversible and durable.
 *
 * The page's motion has two halves. CDP's `Animation.setPlaybackRate` runs CSS
 * transitions, CSS animations and WAAPI faster; it does nothing for Motion's
 * main-thread springs, whose numbers are written as inline styles frame by frame
 * and are not `Animation` objects. The right column's open is one of those, and
 * its half is the bridge's `instantMotion` — the assertion that matters is the
 * column's own settle, halved.
 *
 * Numbers measured before the assertions were written (tour seed, rate 1 vs rate
 * 10 with both halves on): the left rail's unfold 380 ms → 56 ms, its fold
 * 255 ms → 135 ms (a JS timer is the floor, which the rate must not touch), and
 * the right column's open 765 ms → ~50 ms. What no rate may change is the *end*
 * state: a settle that answered early leaves the column at the wrong width,
 * which is what the ±1px checks catch.
 */
test('speedMotion：两半都加速，终态几何与常速一致，reload 之后仍然加速', { timeout: 240_000 }, async (t) => {
  // The default mode: `launchApp` turned the page up before returning, and
  // throws instead of running slow (see `speedUpMotion` in harness.mjs).
  const app = await launchApp({ seed: seedTour, label: 'harness-speed' })
  t.after(() => app.close())
  assert.equal(app.motion, 'fast', 'launchApp 的默认模式是加速')
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
  await settle(page)

  const box = (selector) =>
    page.evaluate((sel) => {
      const node = document.querySelector(sel)
      if (!node) return null
      const rect = node.getBoundingClientRect()
      return { left: Math.round(rect.left), width: Math.round(rect.width) }
    }, selector)
  const railFolded = () => page.evaluate(() => Boolean(document.querySelector('.shell.rail-folded')))
  const fold = async () => {
    assert.equal(await railFolded(), false, '收起左栏之前它应当是展开的')
    await page.locator('button[aria-label="收起对话列表"]').click()
    return settle(page)
  }
  const unfold = async () => {
    assert.equal(await railFolded(), true, '展开左栏之前它应当是收起的')
    await page.locator('button[aria-label="展开对话列表"]').click()
    return settle(page)
  }
  const columnOpen = () => page.evaluate(() => Boolean(document.querySelector('.margin')))
  // The pointer leaves the button it just pressed (a reader's does too). Left
  // there, the app schedules its deferred tooltip — `HoverNames`, 500 ms off the
  // button's own `data-name` — and settle waits for it: measured 765 ms at rate 1
  // and 515 ms at rate 10, the tooltip's delay, which no speed-up may shorten and
  // which would hide the column's half behind the fixed 500 ms floor.
  const parkAway = () => page.mouse.move(640, 760)
  const openColumn = async () => {
    assert.equal(await columnOpen(), false, '打开右栏之前它应当是关着的')
    await page.locator('.branch-bar-toggle').click()
    await parkAway()
    return settle(page)
  }
  const closeColumn = async () => {
    assert.equal(await columnOpen(), true, '关掉右栏之前它应当是开着的')
    await page.locator('.margin .close').click()
    await parkAway()
    return settle(page)
  }
  const near = (one, two, label) => {
    assert.ok(one && two, `${label}：没有量到框`)
    assert.ok(Math.abs(one.left - two.left) <= 1, `${label}：左沿 ${one.left} ≠ ${two.left}`)
    assert.ok(Math.abs(one.width - two.width) <= 1, `${label}：宽 ${one.width} ≠ ${two.width}`)
  }
  // A signal that was already quiet when settle began never gets a quiet time.
  // For an animation that is the fastest answer there is, not a missing one.
  const animations = (result) => result.quietAt.animations ?? 0
  const within30 = (actual, baseline, label) => {
    const ratio = actual / baseline
    assert.ok(
      ratio > 0.7 && ratio < 1.3,
      `${label}：恢复后 ${actual}ms，常速 ${baseline}ms（${Math.round(ratio * 100)}%），不在 ±30% 里`
    )
  }

  // --- the reader's speed, as the baseline ---------------------------------
  const plain = await speedMotion(page, 1)
  assert.equal(plain.playbackRate, 1)
  assert.equal(plain.cdp, 'ok')
  assert.equal(plain.motion, 'off', 'speedMotion(page, 1) 把桥的那一半关掉')

  const plainFold = await fold()
  const plainUnfold = await unfold()
  assert.ok(plainUnfold.quietAt.animations > 0, '常速下左栏展开是在等动画')
  const plainOpen = await openColumn()
  const plainColumnBox = await box('.margin')
  const plainPageBox = await box('.page')
  const plainClose = await closeColumn()
  // The floor that makes 「half of it」 mean something: the column's entrance is
  // a spring measured at ~765 ms here.
  assert.ok(
    plainOpen.waitedMs >= 400,
    `常速下右栏打开只用了 ${plainOpen.waitedMs}ms，这条基线不像常速`
  )

  // --- both halves at ten times the speed ---------------------------------
  const fast = await speedMotion(page, 10)
  assert.equal(fast.playbackRate, 10)
  assert.equal(fast.cdp, 'ok')
  assert.equal(fast.motion, 'on', 'speedMotion(page, 10) 打开了桥的那一半')

  const fastFold = await fold()
  const fastUnfold = await unfold()
  assert.ok(
    fastUnfold.waitedMs < plainUnfold.waitedMs / 2,
    `展开左栏 ${fastUnfold.waitedMs}ms，常速 ${plainUnfold.waitedMs}ms，没有减半`
  )
  assert.ok(
    animations(fastUnfold) <= plainUnfold.quietAt.animations / 2,
    `展开左栏的动画 ${animations(fastUnfold)}ms，常速 ${plainUnfold.quietAt.animations}ms`
  )
  assert.ok(
    animations(fastFold) <= plainFold.quietAt.animations / 2,
    `收起左栏的动画 ${animations(fastFold)}ms，常速 ${plainFold.quietAt.animations}ms`
  )
  // The fold's floor is a JS timer, which the rate must not shorten: 120 ms of
  // the ~130 ms it saves is motion, the rest stays.
  assert.ok(
    fastFold.waitedMs <= plainFold.waitedMs - 60,
    `收起左栏 ${fastFold.waitedMs}ms，常速 ${plainFold.waitedMs}ms，动的那部分没有变快`
  )
  // The rail is where it belongs after the accelerated exit: fully in, not
  // stopped halfway by a settle that answered too early.
  near(await box('.rail'), { left: 0, width: 220 }, '展开后的左栏')

  // The column the CDP rate cannot reach: this is the bridge's half.
  const fastOpen = await openColumn()
  assert.equal(fastOpen.ok, true)
  assert.ok(
    fastOpen.waitedMs < plainOpen.waitedMs / 2,
    `打开右栏 ${fastOpen.waitedMs}ms，常速 ${plainOpen.waitedMs}ms：主线程那一半没接上`
  )
  near(await box('.margin'), plainColumnBox, '右栏终态（rate 10 对 rate 1）')
  near(await box('.page'), plainPageBox, '中栏终态（rate 10 对 rate 1）')
  // Nothing is still moving once settle returns: the next settle is free. This
  // is what a `layout` signal that lied would not give.
  const still = await settle(page)
  assert.ok(still.waitedMs < 100, `右栏停稳后紧接着再等一次用了 ${still.waitedMs}ms，说明它当时还在动`)
  const fastClose = await closeColumn()
  assert.equal(fastClose.ok, true)
  assert.ok(
    fastClose.waitedMs < plainClose.waitedMs / 2,
    `关掉右栏 ${fastClose.waitedMs}ms，常速 ${plainClose.waitedMs}ms`
  )

  // --- a reload is a new document -----------------------------------------
  // The CDP rate belongs to the session and survives. Motion's flag is on a
  // module-level object, so it comes back unset — the bridge puts it back in
  // `install()`, which is why waiting for `__asideDebug` here is waiting for
  // both halves, with no `load` handler racing the scenario.
  await page.reload()
  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
  await settle(page)
  const reloadedOpen = await openColumn()
  assert.ok(
    reloadedOpen.waitedMs < plainOpen.waitedMs / 2,
    `reload 之后打开右栏 ${reloadedOpen.waitedMs}ms，常速 ${plainOpen.waitedMs}ms：桥的开关没保住`
  )
  near(await box('.margin'), plainColumnBox, 'reload 之后的右栏终态')
  await closeColumn()
  await fold()
  const reloadedUnfold = await unfold()
  assert.ok(
    reloadedUnfold.waitedMs < plainUnfold.waitedMs / 2,
    `reload 之后展开左栏 ${reloadedUnfold.waitedMs}ms，常速 ${plainUnfold.waitedMs}ms：速率没保住`
  )

  // --- off again, and it is the reader's speed once more -------------------
  const restored = await speedMotion(page, 1)
  assert.equal(restored.cdp, 'ok')
  assert.equal(restored.motion, 'off', 'speedMotion(page, 1) 把开关关回去')
  const slowOpen = await openColumn()
  const slowClose = await closeColumn()
  within30(slowOpen.waitedMs, plainOpen.waitedMs, '恢复常速后打开右栏')
  within30(slowClose.waitedMs, plainClose.waitedMs, '恢复常速后关掉右栏')
})
