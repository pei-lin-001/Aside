/**
 * Screenshots for the left rail, the notebook and the settings sheet.
 *
 * Not a pass/fail scenario: it drives each surface and captures it mid-entrance,
 * settled, and — where the surface has a departure — mid-exit, then repeats the
 * set with reduced motion emulated. The images are read by a person.
 *
 *   ASIDE_E2E_OUT=out-e2e-notes node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     e2e/motionAreaShots.mjs
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, frames, launchApp, settled, waitForIdle } from './harness.mjs'

const SHOTS = '/tmp/aside-e2e/shots'
const KEEP = join(SHOTS, 'areas')
const ANSWER =
  '一段回答，用来让笔记与对话列表有东西可显示。第二句稍长一些，好让页面里有可以点的位置，也够排到几行。'

async function boot(label, reducedMotion) {
  const folder = await makeProjectFolder('area-shots')
  await writeFile(join(folder, 'notes.md'), '# 线性代数\n\n矩阵的迹是特征值之和。\n')
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(userData, makeSession({ id: 'conv-p', title: '项目里的对话', projectId: 'p1' }))
      for (let i = 0; i < 4; i += 1) {
        await writeSession(userData, makeSession({ id: `conv-${i}`, title: `对话 ${i}` }))
      }
    }
  })
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' })
  return { app, page, folder }
}

/**
 * Freeze every animation the next interaction starts, at a chosen fraction.
 *
 * The interesting frames are the ones a wall clock misses: a 0.16 s content
 * fade is over before a screenshot has been taken, and a 0.36 s spring has
 * covered most of its distance. Slowing the compositor's clock helps with the
 * long ones but leaves the exact frame to chance, and a "pause everything now"
 * issued after the click is already too late for the short ones.
 *
 * So the page watches for animations instead: one that appears while the watch
 * is on is paused at once and its playhead put where the shot wants it. It
 * covers both halves of the motion this layer uses — CSS keyframes and Motion's
 * own animation objects, which go through the same Web Animations API.
 *
 * The watch is armed before the interaction, so an animation that starts with
 * it is caught on its first frame; `thaw` puts the page back in real time.
 */
async function freezeAt(page, fraction = 0.12) {
  await page.evaluate((at) => {
    const seen = new Set()
    const hold = () => {
      for (const animation of document.getAnimations()) {
        if (seen.has(animation)) continue
        const timing = animation.effect?.getTiming?.()
        const duration = typeof timing?.duration === 'number' ? timing.duration : null
        // A spring is driven frame by frame and has no duration here; those are
        // left running and caught by the settle wait instead.
        if (!duration) continue
        seen.add(animation)
        animation.pause()
        // A small fraction of the duration, not a half: the app's curves are
        // front-loaded (`--ease-out`), so by 20% of a fade the ink is already
        // nine tenths there and the frame would look like the settled state.
        // An eighth in, the change is unmistakably still happening.
        animation.currentTime = duration * at
      }
    }
    window.__thaw = () => {
      cancelAnimationFrame(window.__holdFrame)
      delete window.__thaw
      for (const animation of document.getAnimations()) animation.play()
    }
    const tick = () => {
      hold()
      window.__holdFrame = requestAnimationFrame(tick)
    }
    tick()
  }, fraction)
}

/** Let everything run on, and wait for the page to go quiet. */
async function thaw(page) {
  await page.evaluate(() => {
    if (window.__thaw) window.__thaw()
  })
  await page.waitForTimeout(600)
}

/**
 * An entrance caught mid-flight, then the settled state.
 *
 * The watch is armed before the click and disarmed by it, so the frame the
 * shutter gets is the entrance's own — not whatever happened to still be
 * running when the screenshot command arrived.
 */
async function midAndSettled(app, name, click, settleSelector, fraction) {
  const { page } = app
  await freezeAt(page, fraction)
  await click()
  if (settleSelector) await page.waitForSelector(settleSelector, { timeout: 5000 })
  const mid = await app.screenshot(`${name}-mid`)
  await thaw(page)
  await page.waitForTimeout(800)
  const settledShot = await app.screenshot(`${name}-settled`)
  return [mid, settledShot]
}

/** A departure caught mid-flight: the node is still there, half gone. */
async function midExit(app, name, selector, click, fraction) {
  const { page } = app
  await freezeAt(page, fraction)
  await click()
  // The departing node keeps its selector until it unmounts, so it is still
  // there to be caught at its own midpoint.
  await page.waitForFunction((sel) => Boolean(document.querySelector(sel)), selector, { timeout: 3000 }).catch(() => undefined)
  const shot = await app.screenshot(`${name}-exit`)
  await thaw(page)
  return shot
}

/**
 * A row leaving a list, caught while it is still collapsing.
 *
 * A row's exit is Motion's, not a CSS animation: it animates the box's height
 * frame by frame, so `document.getAnimations()` knows nothing about it and
 * there is nothing to pause. What the reader sees is a row that is still there
 * and shorter than a row, so that is what is waited for.
 */
async function midCollapse(app, name, row, click) {
  const { page } = app
  const before = await row.evaluate((node) => node.getBoundingClientRect().height)
  const id = await row.getAttribute('data-session-id')
  await click()
  await page
    .waitForFunction(
      ([sel, full]) => {
        const node = document.querySelector(sel)
        if (!node) return false
        const height = node.getBoundingClientRect().height
        return height > 0 && height < full * 0.75
      },
      [`.rail-item[data-session-id="${id}"]`, before],
      { timeout: 3000, polling: 10 }
    )
    .catch(() => undefined)
  return app.screenshot(`${name}-exit`)
}

async function settingsShots(app, suffix) {
  const { page } = app
  const settings = '.rail-foot .ghost'
  const sheet = '.sheet'
  // The sheet is a lazy chunk: its very first opening spends the chunk's load
  // before any frame of the entrance exists. Warm it, close it, then shoot the
  // entrance a reader actually sees from then on.
  await page.locator(settings).click()
  await page.waitForSelector(sheet, { timeout: 10000 })
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await page.waitForSelector(sheet, { state: 'detached', timeout: 5000 })
  await page.waitForTimeout(300)

  // The sheet's own arrival is the long spring (0.36 s), so the shot is taken
  // a third of the way in: at an eighth it would still be too faint to read.
  const shots = await midAndSettled(
    app,
    `settings-${suffix}`,
    () => page.locator(settings).click(),
    sheet,
    0.35
  )
  // A page switch inside the sheet: the nav stays, the page fades (0.16 s).
  await freezeAt(page, 0.3)
  await page.locator('.sheet-nav-item').nth(1).click()
  shots.push(await app.screenshot(`settings-${suffix}-page-mid`))
  await thaw(page)
  await page.waitForTimeout(400)
  // The veil is the layer that leaves — it takes the sheet with it — so the
  // departure is read on the veil, not on the panel inside it.
  shots.push(
    await midExit(app, `settings-${suffix}`, '.scrim', () => page.keyboard.press('Escape'), 0.4)
  )
  await page.waitForSelector(sheet, { state: 'detached', timeout: 8000 })
  return shots
}

async function railShots(app, suffix) {
  const { page } = app
  const shots = []
  // A group fold: the rows close by their own height.
  const group = page.locator('.rail-label-toggle').first()
  // Mid-fold is a height, held a third of the way through the 0.3 s it takes.
  await freezeAt(page, 0.35)
  await group.click()
  shots.push(await app.screenshot(`rail-${suffix}-fold-mid`))
  await thaw(page)
  await page.waitForTimeout(800)
  shots.push(await app.screenshot(`rail-${suffix}-fold-settled`))
  await group.click()
  await page.waitForTimeout(700)

  // A project opening its files, and a conversation leaving the list. Only the
  // current project's name opens its files, so the row is asked for after the
  // conversation inside it is the one on screen.
  await page.locator('.rail-item[data-session-id="conv-p"] .rail-open').click()
  await page.waitForTimeout(600)
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser', { timeout: 5000 })
  await page.waitForTimeout(700)
  shots.push(await app.screenshot(`rail-${suffix}-browser`))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)

  // A conversation leaves: the row collapses and its neighbour moves up.
  const row = page.locator('.rail-item[data-session-id="conv-3"]')
  await row.hover()
  shots.push(
    await midCollapse(app, `rail-${suffix}`, row, async () => {
      await row.locator('.rail-more').click()
      await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    })
  )
  await page.waitForTimeout(800)
  return shots
}

async function noteShots(app, suffix) {
  const { page } = app
  const shots = []
  await page.locator('.rail-item[data-session-id="conv-1"] .rail-open').click()
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
  await page.waitForTimeout(400)
  shots.push(...(await midAndSettled(app, `note-${suffix}`, () => page.locator('.note-launch').click(), '.note-panel.is-open')))
  // List → note: the sheet changes page, not shape.
  await freezeAt(page, 0.3)
  await page.locator('.note-row').first().click()
  await page.waitForSelector('.note-title', { timeout: 3000 })
  shots.push(await app.screenshot(`note-${suffix}-open-mid`))
  await thaw(page)
  await page.waitForTimeout(600)
  shots.push(await app.screenshot(`note-${suffix}-open-settled`))
  shots.push(
    await midExit(
      app,
      `note-${suffix}`,
      '.note-panel',
      () => page.locator('.note-act[aria-label="收起笔记"]').click(),
      0.4
    )
  )
  await page.waitForTimeout(700)
  return shots
}

async function fileShots(app, suffix) {
  const { page } = app
  const shots = []
  // The project's own row carries the browser anchor only while one of its
  // conversations is the one on screen.
  await page.locator('.rail-item[data-session-id="conv-p"] .rail-open').click()
  await page.waitForTimeout(600)
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head .file-name', { timeout: 5000 })
  await settled(page)
  shots.push(await app.screenshot(`file-${suffix}-settled`))
  return shots
}

async function shoot(reducedMotion, suffix) {
  const { app, page } = await boot(`area-${suffix}`, reducedMotion)
  const paths = []
  try {
    paths.push(...(await settingsShots(app, suffix)))
    paths.push(...(await railShots(app, suffix)))
    paths.push(...(await noteShots(app, suffix)))
    if (!reducedMotion) await fileShots(app, suffix)
    return paths
  } finally {
    await app.close()
  }
}

await mkdir(SHOTS, { recursive: true })
const all = [...(await shoot(false, 'motion')), ...(await shoot(true, 'reduce'))]
const keep = join(SHOTS, 'areas')
await mkdir(keep, { recursive: true })
for (const path of all) await copyFile(path, join(keep, path.split('/').pop())).catch(() => undefined)
console.log(all.join('\n'))
