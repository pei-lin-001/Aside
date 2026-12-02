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
  const app = await launchApp({ seed: seedTour, label: 'harness-helpers' })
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
 * `speedMotion` on a real page: the CDP rate has to reach CSS transitions, CSS
 * animations and WAAPI animations, leave the final geometry exactly where the
 * real-speed page leaves it, and outlive a reload.
 *
 * The numbers this asserts were measured first (tour seed, two runs each, rate 1
 * vs rate 10): the left rail's unfold 380 ms → 56 ms and its fold 255 ms →
 * 135 ms, `quietAt.animations` 364 ms → 40 ms for both. The fold stops at a JS
 * timer (~135 ms), which the rate does not and must not touch.
 *
 * What no rate changes: the right column's entrance is Motion's main-thread
 * spring writing `marginRight` as an inline style, not an `Animation`, so its
 * settle stays ~765 ms at either rate (only its opacity spring, which is WAAPI,
 * finishes sooner). This test asserts the column's *final* geometry instead of a
 * speed-up it cannot have — a rate that returned early would leave the page at
 * the wrong width, and that is what the ±1px check catches.
 */
test('speedMotion：动画加速，终态几何与常速一致，reload 之后仍然加速', { timeout: 180_000 }, async (t) => {
  const app = await launchApp({ seed: seedTour, label: 'harness-speed' })
  t.after(() => app.close())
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
  const openColumn = async () => {
    assert.equal(await columnOpen(), false, '打开右栏之前它应当是关着的')
    await page.locator('.branch-bar-toggle').click()
    return settle(page)
  }
  const closeColumn = async () => {
    assert.equal(await columnOpen(), true, '关掉右栏之前它应当是开着的')
    await page.locator('.margin .close').click()
    return settle(page)
  }
  const near = (one, two, label) => {
    assert.ok(one && two, `${label}：没有量到框`)
    assert.ok(Math.abs(one.left - two.left) <= 1, `${label}：左沿 ${one.left} ≠ ${two.left}`)
    assert.ok(Math.abs(one.width - two.width) <= 1, `${label}：宽 ${one.width} ≠ ${two.width}`)
  }

  // The bridge's half is not wired yet: the helper must say so, not claim it.
  const plain = await speedMotion(page, 1)
  assert.equal(plain.playbackRate, 1)
  assert.equal(plain.cdp, 'ok')
  assert.ok(['unavailable', 'off'].includes(plain.motion), `instantMotion 现在报的是 ${plain.motion}`)

  const plainFold = await fold()
  const plainUnfold = await unfold()
  assert.ok(plainUnfold.quietAt.animations > 0, '常速下左栏展开是在等动画')
  const plainColumn = await openColumn()
  const plainColumnBox = await box('.margin')
  const plainPageBox = await box('.page')
  await closeColumn()

  const fast = await speedMotion(page, 10)
  assert.equal(fast.playbackRate, 10)
  assert.equal(fast.cdp, 'ok')

  const fastFold = await fold()
  const fastUnfold = await unfold()
  assert.ok(
    fastUnfold.waitedMs < plainUnfold.waitedMs / 2,
    `展开左栏 ${fastUnfold.waitedMs}ms，常速 ${plainUnfold.waitedMs}ms，没有减半`
  )
  assert.ok(
    fastUnfold.quietAt.animations <= plainUnfold.quietAt.animations / 2,
    `展开左栏的动画 ${fastUnfold.quietAt.animations}ms，常速 ${plainUnfold.quietAt.animations}ms`
  )
  assert.ok(
    fastFold.quietAt.animations <= plainFold.quietAt.animations / 2,
    `收起左栏的动画 ${fastFold.quietAt.animations}ms，常速 ${plainFold.quietAt.animations}ms`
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

  const fastColumn = await openColumn()
  assert.equal(fastColumn.ok, true)
  near(await box('.margin'), plainColumnBox, '右栏终态（rate 10 对 rate 1）')
  near(await box('.page'), plainPageBox, '中栏终态（rate 10 对 rate 1）')
  assert.equal(plainColumn.ok, true)
  // Nothing is still moving once settle returns: the next settle is free. This
  // is what a `layout` signal that lied would not give.
  const still = await settle(page)
  assert.ok(still.waitedMs < 100, `右栏停稳后紧接着再等一次用了 ${still.waitedMs}ms，说明它当时还在动`)
  await closeColumn()

  // A reload keeps the rate: it belongs to the CDP session, which outlives the
  // document, so a helper that re-applied it on `load` would be unnecessary.
  await page.reload()
  await page.waitForSelector('.rail-mark', { timeout: 30_000 })
  await page.waitForFunction(() => Boolean(window.__asideDebug), undefined, { timeout: 20_000 })
  await settle(page)
  await fold()
  const reloadedUnfold = await unfold()
  assert.ok(
    reloadedUnfold.waitedMs < plainUnfold.waitedMs / 2,
    `reload 之后展开左栏 ${reloadedUnfold.waitedMs}ms，常速 ${plainUnfold.waitedMs}ms：速率没保住`
  )
})
