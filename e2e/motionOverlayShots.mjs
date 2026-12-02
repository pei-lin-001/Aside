/**
 * Screenshots for the overlays: entrance mid-flight, settled, and departure
 * mid-flight, for every floating surface this area owns, then the same set with
 * reduced motion emulated.
 *
 * Not a pass/fail scenario — the images are read by a person:
 *
 *   ASIDE_E2E_OUT=out-e2e-core node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     e2e/motionOverlayShots.mjs
 */
import { copyFile, mkdir } from 'node:fs/promises'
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
import { ask, frames, launchApp, settle, waitForIdle } from './harness.mjs'

const SHOTS = '/tmp/aside-e2e/shots'
const KEEP = join(SHOTS, 'overlays')
const ANSWER = '一段回答，用来让选择浮层与右栏有东西可指。第二句稍长一些。'

/** The reply the chip is selected from: seeded, so the list has a long passage. */
const WITH_MESSAGE = {
  u1: { id: 'u1', role: 'user', content: '候选段落', createdAt: 1 },
  a1: {
    id: 'a1',
    role: 'assistant',
    content:
      '这是第一句，用来让选区有东西可选。第二句稍长一些，这样横向拖过去是一段话而不是一个词。第三句收尾。',
    createdAt: 2
  }
}

async function boot(label, reducedMotion) {
  const folder = await makeProjectFolder('overlay-shots')
  const app = await launchApp({
    label,
    // The overlay's entrance is captured mid-flight, so it runs at its real
    // length; the harness's fast default is for shots of a settled page.
    motion: 'real',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(
        userData,
        makeSession({
          id: 'conv-m',
          title: '浮层截图',
          nodes: WITH_MESSAGE,
          nodeIds: ['u1', 'a1']
        })
      )
      await writeSession(userData, makeSession({ id: 'proj-1', title: '项目', projectId: 'p1' }))
    }
  })
  const { page } = app
  await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' })
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await ask(page, '你好')
  await waitForIdle(page)
  return app
}

/** Clip a shot to the surface and its surroundings, so a person can see it. */
async function shot(app, page, name, selector, pad = 160) {
  const box = await page.locator(selector).first().boundingBox()
  const clip = box
    ? {
        x: Math.max(0, box.x - pad),
        y: Math.max(0, box.y - pad),
        width: Math.min(1400, box.width + pad * 2),
        height: Math.min(900, box.height + pad * 2)
      }
    : undefined
  const path = join(SHOTS, `${name}.png`)
  await page.screenshot({ path, ...(clip ? { clip } : {}) })
  return path
}

/**
 * Open, catch the entrance one frame in, let it settle, then press Escape and
 * catch the departure. Returns the three paths.
 */
async function three(app, page, name, selector, open) {
  await open()
  await page.waitForSelector(selector, { timeout: 5000 })
  await frames(page, 1)
  const entering = await shot(app, page, `${name}-enter`, selector)
  await settle(page)
  const settled = await shot(app, page, `${name}-settled`, selector)
  await page.keyboard.press('Escape')
  await frames(page, 1)
  const leaving = (await page.locator(selector).count())
    ? await shot(app, page, `${name}-exit`, selector)
    : null
  await page.waitForSelector(selector, { state: 'detached', timeout: 3000 }).catch(() => undefined)
  return [entering, settled, ...(leaving ? [leaving] : [])]
}

async function shoot(reducedMotion, suffix) {
  const app = await boot(`overlay-shots-${suffix}`, reducedMotion)
  const { page } = app
  const paths = []
  try {
    paths.push(
      ...(await three(app, page, `overlay-select-${suffix}`, '.composer-page .select-pop', () =>
        page.locator('.composer-page .select-button[aria-label="这次回答使用哪个模型"]').click()
      ))
    )

    // A file's page, so the rail's popover has a project row of its own to hang
    // from; the quick-open panel lives on the same conversation.
    await page.locator('.rail-item[data-session-id="proj-1"] .rail-open').click()
    await page.waitForSelector('.composer-page', { timeout: 5000 })
    const darwin = await page.evaluate(() => navigator.userAgent.includes('Mac'))
    paths.push(
      ...(await three(app, page, `overlay-quick-${suffix}`, '.quick', async () => {
        await page.keyboard.press(darwin ? 'Meta+P' : 'Control+P')
      }))
    )
    paths.push(
      ...(await three(app, page, `overlay-browser-${suffix}`, '.browser', () =>
        page.locator('[data-browser-anchor="p1"]').click()
      ))
    )

    // The selection chip: a passage of the answer, then the chip under it.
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
    await frames(page, 1)
    paths.push(await shot(app, page, `overlay-chip-${suffix}-enter`, '.fork-pick'))
    await settle(page)
    paths.push(await shot(app, page, `overlay-chip-${suffix}-settled`, '.fork-pick'))
    // A press elsewhere dismisses the chip: the departure is the fade-out.
    // The point is the page's own empty area, not (8, 300): the rail moved
    // under that coordinate, and what sits there now is the 对话 group header —
    // pressing it folds the group and takes the row the confirmation needs.
    const column = await page.locator('.pane-scroll.page-scroll').first().boundingBox()
    await page.mouse.click(column.x + column.width / 2, column.y + column.height - 24)
    await frames(page, 1)
    if (await page.locator('.fork-pick').count())
      paths.push(await shot(app, page, `overlay-chip-${suffix}-exit`, '.fork-pick'))

    // The confirmation, from the rail's delete on a conversation with content.
    await page.locator('.rail-item[data-session-id="conv-m"]').hover()
    await page.locator('.rail-item[data-session-id="conv-m"]').hover()
    await page.locator('.rail-item[data-session-id="conv-m"] .rail-del').click()
    await page.waitForSelector('.confirm', { timeout: 5000 })
    await frames(page, 1)
    paths.push(await shot(app, page, `overlay-confirm-${suffix}-enter`, '.confirm'))
    await settle(page)
    paths.push(await shot(app, page, `overlay-confirm-${suffix}-settled`, '.confirm'))
    await page.keyboard.press('Escape')
    await frames(page, 1)
    if (await page.locator('.confirm').count())
      paths.push(await shot(app, page, `overlay-confirm-${suffix}-exit`, '.confirm'))
  } finally {
    await app.close()
  }
  return paths
}

await mkdir(SHOTS, { recursive: true })
const all = [...(await shoot(false, 'motion')), ...(await shoot(true, 'reduce'))]
await mkdir(KEEP, { recursive: true })
for (const path of all) await copyFile(path, join(KEEP, path.split('/').pop())).catch(() => undefined)
console.log(all.join('\n'))
