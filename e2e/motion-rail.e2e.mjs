import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { makeProjectFolder, makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { ask, frames, gone, launchApp, railRow, settled, switchTo, waitForIdle } from './harness.mjs'

/**
 * The left rail, the notebook and the settings sheet — the surfaces this layer
 * of work is responsible for.
 *
 * The promises, each one something a wrong implementation breaks visibly:
 *
 *   - a sheet opened and closed five times in a row ends closed, and the page
 *     under it takes the pointer again;
 *   - a removed conversation leaves by collapsing, so a neighbour moves up
 *     rather than jumping;
 *   - a project fold pressed five times ends in the state it was pressed into,
 *     with the rows back at their own height, not half a row;
 *   - the notebook's list and its note are one sheet changing page, so neither
 *     the sheet nor its header takes part in the fade;
 *   - under reduced motion these areas only change opacity.
 */

const ANSWER = '一段回答，用来让笔记与对话列表有东西可显示。第二句稍长一些，好让页面里有可以点的位置。'

/**
 * Seeded conversations written straight to disk. `used` gives the first one a
 * message: 新建 only adds a row when no conversation in the same scope is blank
 * (docs/interaction.md §4.4), so a scenario that needs the button to create
 * something must start from one that is not empty.
 */
async function boot(
  t,
  { label = 'motion-rail', sessions = 4, project = false, used = false } = {}
) {
  const folder = project ? await makeProjectFolder(label) : null
  if (folder) {
    await writeFile(join(folder, 'notes.md'), '# 笔记\n\n一段正文，用来打开一个文件。\n')
  }
  // Real motion: the subject of this file *is* the animation (its frames, its
  // length), so the page keeps the reader's speed.
  const app = await launchApp({
    label,
    motion: 'real',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      if (folder) {
        await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      }
      for (let i = 0; i < sessions; i += 1) {
        await writeSession(
          userData,
          makeSession({
            id: `conv-${i}`,
            title: `对话 ${i}`,
            ...(used && i === 0
              ? { nodes: { u1: { id: 'u1', role: 'user', content: '已经问过的一句。' } } }
              : {}),
            ...(folder && i === 0 ? { projectId: 'p1' } : {})
          })
        )
      }
    }
  })
  t.after(() => app.close())
  const { page } = app
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page, folder }
}

/** The height a project's conversation fold currently occupies. */
const discloseHeight = (page, index) =>
  page.$$eval('.rail-project .disclose', (nodes, i) => nodes[i]?.getBoundingClientRect().height ?? -1, index)

const box = (page, selector) =>
  page.$eval(selector, (node) => {
    const rect = node.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })

test('设置面板连开连关五次，结束时关着且底下能按', async (t) => {
  const { page } = await boot(t, { label: 'motion-settings' })
  const settings = '.rail-foot .ghost'
  const sheet = '.sheet'
  const scrim = '.scrim'

  await page.locator(settings).click()
  await page.waitForSelector(sheet, { timeout: 5000 })
  // Opening is a real entrance, not a mount: the sheet plays the panel variant's
  // own arrival behind the veil that is fading in at the same time.
  assert.equal(
    await page.$eval(sheet, (n) => getComputedStyle(n).animationName),
    'panel-arrive',
    '设置面板是滑进来的'
  )

  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press('Escape')
    // The next press has to land while the departure is still playing, so the
    // interval between the two is the thing being chosen here.
    await page.waitForTimeout(40) // time-is-the-subject: 遮罩的退场只有 0.16s，40ms 落在它途中
    await page.locator(settings).click()
    // And the sheet is closed again while it is still arriving.
    await page.waitForTimeout(40) // time-is-the-subject: 入场 0.36s 途中就再按 Esc，这才是连点要覆盖的情形
  }
  await page.keyboard.press('Escape')
  // One node, fully gone, and the veil took the pointer with it: a press on the
  // page underneath lands there rather than on a leaving scrim.
  await gone(page, sheet)
  assert.equal(await page.locator(sheet).count(), 0, '结束了就一个都不剩')
  assert.equal(await page.locator(scrim).count(), 0, '遮罩也走完')
  assert.equal(await page.$eval('.page', (n) => getComputedStyle(n).pointerEvents), 'auto')
})

test('删除对话：那一行先塌下去，再没有了', async (t) => {
  const { page } = await boot(t, { label: 'motion-delete' })
  const row = railRow(page, 'conv-0')

  // The list is sorted by recency, so which conversations sit above and below
  // this one is the store's business; the neighbour has to close the gap
  // whichever side it is on.
  const around = await page.evaluate(() => {
    const mine = document.querySelector('.rail-item[data-session-id="conv-0"]')
    const rect = mine?.getBoundingClientRect()
    const sibling = (node) =>
      node instanceof HTMLElement
        ? { id: node.getAttribute('data-session-id'), y: node.getBoundingClientRect().y }
        : null
    return rect
      ? {
          height: rect.height,
          y: rect.y,
          next: sibling(mine.nextElementSibling),
          previous: sibling(mine.previousElementSibling)
        }
      : null
  })
  assert.ok(around, '被删的对话在列表里')

  // Sample the row every frame while it leaves, from inside the page. Asking
  // "is it half collapsed" after a fixed number of frames is a bet on the
  // machine's speed: on a loaded one the exit is over before the assertion
  // runs. Watching the whole departure is not.
  // The row's own box is the wrapper `<Row>` renders; `.rail-item` is what the
  // wrapper holds, and it keeps its height while the wrapper closes.
  await page.evaluate((id) => {
    const selector = `.rail-item[data-session-id="${id}"]`
    const box = () => document.querySelector(selector)?.parentElement ?? null
    const samples = []
    window.__rowExit = samples
    const tick = () => {
      const node = box()
      samples.push(node ? node.getBoundingClientRect().height : null)
      if (node) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, 'conv-0')

  // Hovered first: the disc is not drawn, and takes no click, until then.
  await row.hover()
  await row.locator('.rail-del').click()
  await gone(page, '.rail-item[data-session-id="conv-0"]')

  const samples = await page.evaluate(() => window.__rowExit)
  const heights = samples.filter((height) => height !== null)
  assert.ok(heights.length >= 3, '退场有过程，不是一帧就消失')
  assert.equal(samples.at(-1), null, '最后确实走了')
  // It starts at the height it had, passes through every height in between, and
  // ends at nothing: shrinking, never growing, and never skipping the middle.
  assert.ok(Math.abs(heights[0] - around.height) < 0.5, '第一帧还是原来的高度')
  assert.equal(heights.at(-1), 0, '塌到底')
  const between = heights.filter((height) => height > 0.5 && height < around.height - 0.5)
  assert.ok(between.length >= 2, '中间高度真的被画出来了')
  for (let i = 1; i < heights.length; i += 1) {
    assert.ok(heights[i] <= heights[i - 1] + 0.5, '每次采样都不比上一次高')
  }

  // The neighbour moves into the gap. Its move is a layout animation, so it is
  // still drawn at its old place for the first frames; the assertion waits for
  // the movement rather than reading it at a chosen moment.
  if (around.next) {
    await page.waitForFunction(
      ({ id, y }) => {
        const node = document.querySelector(`.rail-item[data-session-id="${id}"]`)
        return node instanceof HTMLElement && node.getBoundingClientRect().y < y - 0.5
      },
      { id: around.next.id, y: around.next.y },
      { timeout: 3000 }
    )
  } else if (around.previous) {
    // Nothing below it: the space it took came back, so the row above is not
    // pushed anywhere.
    const after = await page.evaluate((id) => {
      const node = document.querySelector(`.rail-item[data-session-id="${id}"]`)
      return node instanceof HTMLElement ? node.getBoundingClientRect().y : null
    }, around.previous.id)
    assert.equal(after, around.previous.y, '上面的对话没有被推走')
  }
})

test('项目树连折五次，最后是折上的样子，高度不多不少', async (t) => {
  const { page } = await boot(t, { label: 'motion-fold', project: true })
  const group = page.locator('.rail-chevron-end').first()
  const chat = page.locator('.rail-item[data-session-id="conv-0"]')

  const openHeight = await discloseHeight(page, 0)
  assert.ok(openHeight > 0, '项目里的对话本来就在')

  for (let i = 0; i < 5; i += 1) {
    await group.evaluate((node) => node.click())
    // A frame between presses: five clicks in one task is one click with a
    // render at the end, not five toggles.
    await frames(page, 1)
  }
  // Five presses is closed: the chevron reports it at once, and the fold then
  // finishes closing. Waiting for the height to reach zero is waiting for the
  // transition itself, not for a guessed duration.
  await page.waitForFunction(
    () => document.querySelector('.rail-chevron-end')?.getAttribute('aria-expanded') === 'false',
    undefined,
    { timeout: 3000 }
  )
  await page.waitForFunction(
    () => {
      const fold = document.querySelectorAll('.rail-project .disclose')[0]
      return Boolean(fold) && fold.getBoundingClientRect().height < 0.5
    },
    undefined,
    { timeout: 3000 }
  )
  // The rows keep their own height inside the fold; what closes is the wrapper
  // that clips them, which is why the measured thing is the disclose box.
  // A spring settles onto its target rather than hitting it exactly, so "closed"
  // is a sub-pixel height: nothing is left visible, nothing takes a click.
  assert.ok((await discloseHeight(page, 0)) < 0.5, '收起之后一格都不占')

  // And back open, one press, full height: no half-collapsed leftover.
  await group.evaluate((node) => node.click())
  await page.waitForFunction(
    (full) => {
      const fold = document.querySelectorAll('.rail-project .disclose')[0]
      return Boolean(fold) && Math.abs(fold.getBoundingClientRect().height - full) < 0.5
    },
    openHeight,
    { timeout: 3000 }
  )
  assert.ok(
    Math.abs((await discloseHeight(page, 0)) - openHeight) < 0.5,
    '展开回来是原来的高度'
  )
})

test('笔记：列表与正文是同一张纸换页，纸本身不动', async (t) => {
  const { app, page } = await boot(t, { label: 'motion-note' })
  // A note needs a reply to come from; keep it and open the sheet.
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await page.locator('.rail-item[data-session-id="conv-1"] .rail-open').click()
  await switchTo(page, 'conv-1')
  await ask(page, '你好')
  await waitForIdle(page)
  await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
  // 存入笔记 keeps a copy without opening the sheet; the pen opens it.
  await page.locator('.note-launch').click()
  await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
  // The sheet's arrival has to be over before its box is measured: a box read
  // while it is still moving would make the "the sheet did not move" assertion
  // fail for the wrong reason.
  await page.waitForFunction(
    () => {
      const panel = document.querySelector('.note-panel')
      if (!panel) return false
      const style = getComputedStyle(panel)
      return style.opacity === '1' && style.transform === 'none'
    },
    undefined,
    { timeout: 5000 }
  )

  // The sheet's own box must not take part in the page change: only what is
  // inside it fades. A shrinking panel would show as a changing width.
  const panelBefore = await box(page, '.note-panel')
  await page.locator('.note-row').first().click()
  await page.waitForSelector('.note-title', { timeout: 3000 })
  await frames(page, 2)
  const panelAfter = await box(page, '.note-panel')
  assert.equal(Math.round(panelAfter.width), Math.round(panelBefore.width), '换页时纸的宽度不变')
  assert.equal(Math.round(panelAfter.x), Math.round(panelBefore.x), '纸也没有移动')

  // A swap happened: the editor's wrapper plays the content fade.
  const animation = await page.$eval('.note-swap-in', (node) => {
    const style = getComputedStyle(node)
    return { name: style.animationName, duration: style.animationDuration }
  })
  assert.equal(animation.name, 'content-in', '正文是淡入的')
  assert.equal(await page.locator('.note-title').count(), 1, '正文已经在了')
})

test('文件：后退回上一个文件时，第一帧就在原来的位置', async (t) => {
  const folder = await makeProjectFolder('motion-file')
  const long = Array.from({ length: 300 }, (_, i) => `第 ${i} 行`).join('\n\n')
  await writeFile(join(folder, 'a.md'), `# A\n\n${long}\n`)
  await writeFile(join(folder, 'b.md'), '# B\n\n短的一篇。\n')

  const app = await launchApp({
    label: 'motion-file',
    motion: 'real',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(userData, makeSession({ id: 'proj-1', title: '项目', projectId: 'p1' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'proj-1')

    const open = async (name) => {
      await page.locator('[data-browser-anchor="p1"]').click()
      await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
      await page.locator('.browser .doc-row', { hasText: name }).first().click()
      await page.waitForSelector(`.file-head .file-name:text-is("${name}")`, { timeout: 5000 })
      await settled(page)
    }

    await open('a.md')
    await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')
      if (scroller) scroller.scrollTop = 1200
    })
    // The place is recorded on the scroller's own scroll event; leaving before
    // it fired would record 0 and the restore would be measuring nothing.
    await page.waitForFunction(
      () => (document.querySelector('.file-scroll')?.scrollTop ?? 0) === 1200,
      undefined,
      { timeout: 3000 }
    )
    await frames(page, 2)
    await open('b.md')

    // Back: the restored place and the fade must be the same frame. Reading the
    // very first frame after the click is the point — a fade over a jump would
    // show 0 here and 1200 after the animation.
    await page.locator('.file-trail-step[aria-label="上一个文件"]').click()
    await page.waitForSelector('.file-head .file-name:text-is("a.md")', { timeout: 5000 })
    const firstFrame = await page.evaluate(() => {
      const scroller = document.querySelector('.file-scroll')
      return {
        top: scroller?.scrollTop ?? -1,
        animation: scroller ? getComputedStyle(scroller).animationName : null
      }
    })
    assert.equal(firstFrame.top, 1200, '第一帧就已经在读者离开的位置')
    assert.equal(firstFrame.animation, 'content-in', '淡入和还原是同一帧开始的')
  } finally {
    await app.close()
  }
})

test('减少动态效果：左栏、设置、笔记都不位移，只有不透明度在变', async (t) => {
  const { app, page } = await boot(t, { label: 'motion-rail-calm' })
  await page.emulateMedia({ reducedMotion: 'reduce' })

  // Settings: the sheet arrives without growing.
  await page.locator('.rail-foot .ghost').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  await frames(page, 1)
  const sheet = await page.$eval('.sheet', (node) => {
    const style = getComputedStyle(node)
    return { transform: style.transform, scale: style.scale, name: style.animationName }
  })
  assert.equal(sheet.transform, 'none')
  assert.equal(sheet.scale, 'none')
  await page.keyboard.press('Escape')
  await gone(page, '.sheet')

  // The notebook sheet: same, its travel and scale are taken out.
  app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
  await switchTo(page, 'conv-1')
  await ask(page, '你好')
  await waitForIdle(page)
  await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
  await page.locator('.note-launch').click()
  await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
  await frames(page, 1)
  const panel = await page.$eval('.note-panel', (node) => getComputedStyle(node).transform)
  assert.equal(panel, 'none', '笔记不缩放不位移')
})

test('减少动态效果：新增的对话只是出现，不升起', async (t) => {
  // The seeded conversation has been used, so 新建 really creates a row instead
  // of switching back to it: an empty one would be reused (interaction.md §4.4).
  const { app, page } = await boot(t, {
    label: 'motion-rail-calm-2',
    sessions: 1,
    used: true
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const before = await page.locator('.rail-item').count()
  await page.locator('.rail-new').click()
  await page.waitForFunction((n) => document.querySelectorAll('.rail-item').length > n, before, {
    timeout: 3000
  })
  // Under calm the arriving row's fold is cut to nothing rather than given a
  // different shape: it occupies its place and holds still. The one frame it
  // needs to be laid out is not motion; what is asserted is that nothing is
  // left travelling.
  await page.waitForFunction(
    () => {
      const row = document.querySelector('.rail-item')
      return Boolean(row) && row.getBoundingClientRect().height > 0
    },
    undefined,
    { timeout: 2000 }
  )
  await frames(page, 2)
  const row = await page.$eval('.rail-item', (node) => {
    const style = getComputedStyle(node)
    return {
      duration: style.animationDuration,
      transform: style.transform,
      translate: style.translate,
      height: node.getBoundingClientRect().height
    }
  })
  assert.equal(row.transform, 'none')
  assert.equal(row.translate, 'none', '新行不升起也不滑入')
  assert.ok(parseFloat(row.duration) < 0.01, '新行不慢慢展开')
  assert.ok(row.height > 0, '新行已经在自己的位置')
})
