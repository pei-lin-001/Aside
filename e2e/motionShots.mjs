/**
 * Screenshots for the motion foundation layer.
 *
 * Not a pass/fail scenario: it drives the three surfaces the foundation
 * touches — an overlay, the right column's branch panel, and the Notice line —
 * and captures each one mid-entrance and settled, then repeats the trio with
 * reduced motion emulated. The images are read by a person, not asserted on.
 *
 *   ASIDE_E2E_OUT=out-e2e-main node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     e2e/motionShots.mjs
 */
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, settle, waitForIdle } from './harness.mjs'

const SHOTS = '/tmp/aside-e2e/shots'
const ANSWER = '一段回答，用来让右栏与跳转有东西可显示。第二句稍长一些，好让页面里有可以点的位置。'

async function boot(label, reducedMotion) {
  const app = await launchApp({
    label,
    // Mid-transition frames are what this file captures, so the app's own
    // motion must run at its real length; the harness's fast default would
    // compress every entrance to a frame this script cannot catch.
    motion: 'real',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-m', title: '动效截图' }))
    }
  })
  const { page } = app
  if (reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' })
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  return app
}

/** Click, then grab a frame while the transition is still running. */
async function midAndSettled(app, name, click, settleSelector) {
  const { page } = app
  await click()
  // One animation frame after the click: the first painted frame of the
  // entrance, before the spring has covered half its distance.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))))
  const mid = await app.screenshot(`${name}-mid`)
  await page.waitForSelector(settleSelector, { timeout: 5000 })
  await settle(page)
  const settled = await app.screenshot(`${name}-settled`)
  return [mid, settled]
}

async function overlayShots(app, suffix) {
  const { page } = app
  const MODEL = '.composer-page .select-button[aria-label="这次回答使用哪个模型"]'
  const POP = '.composer-page .select-pop'
  const shots = await midAndSettled(app, `overlay-${suffix}`, () => page.locator(MODEL).click(), POP)
  // Close it again so the next surface starts from nothing.
  await page.keyboard.press('Escape')
  await page.waitForSelector(POP, { state: 'detached', timeout: 5000 })
  return shots
}

async function panelShots(app, suffix) {
  const { page } = app
  // The branch pane only exists beside a file or an aside; a fork is the
  // shortest road there, the same one toggles.e2e.mjs takes.
  const paragraph = page.locator('.msg-reply .prose p').first()
  const box = await paragraph.boundingBox()
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  const shots = await midAndSettled(
    app,
    `panel-${suffix}`,
    () => page.locator('.fork-pick').click(),
    '.margin'
  )
  return shots
}

async function noticeShots(app, suffix) {
  const { page } = app
  await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
  await page.waitForSelector('.notice', { timeout: 5000 })
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))))
  const mid = await app.screenshot(`notice-${suffix}-mid`)
  // The line's own lifetime (2.5 s) is longer than the tracked timers `settle`
  // waits for, so it is still on screen when the settled shot is taken.
  await settle(page)
  const settled = await app.screenshot(`notice-${suffix}-settled`)
  return [mid, settled]
}

/**
 * The three surfaces for one setting, in order. Each returns its mid and
 * settled paths; the app is closed here, not by the caller.
 */
async function shoot(reducedMotion, suffix) {
  const app = await boot(`motion-${suffix}`, reducedMotion)
  const paths = []
  try {
    paths.push(...(await overlayShots(app, suffix)))
    paths.push(...(await panelShots(app, suffix)))
    paths.push(...(await noticeShots(app, suffix)))
  } finally {
    await app.close()
  }
  return paths
}

await mkdir(SHOTS, { recursive: true })
const all = [...(await shoot(false, 'motion')), ...(await shoot(true, 'reduce'))]
// A stable copy beside the run folder, so the paths in the report outlive the
// folder the app ran in: `pruneStale` takes those away by age (three hours),
// and `shots` is the one folder it never removes wholesale.
const keep = join(SHOTS, 'foundation')
await mkdir(keep, { recursive: true })
for (const path of all) await copyFile(path, join(keep, path.split('/').pop())).catch(() => undefined)
console.log(all.join('\n'))
