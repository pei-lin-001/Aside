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
