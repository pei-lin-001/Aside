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
import { launchApp, settled, switchTo } from './harness.mjs'

/**
 * The component contract behind the UI-polish pass, measured rather than read:
 * where an inherited bar puts its two ends, what a branch chip is coloured with,
 * which ring a pointer press may leave, and how a departing scrim and a hover
 * name let go. Each assertion is a geometry, a computed colour, or a click that
 * had to land — not a class name.
 */

const ANSWER =
  '这是第一句，用来让选区有东西可选。第二句稍长一截，这样横向拖过去是一段话而不是一个词。第三句收尾。'
const NODES = {
  u1: { id: 'u1', role: 'user', content: '这段话是什么意思？', createdAt: 1 },
  a1: { id: 'a1', role: 'assistant', content: ANSWER, createdAt: 2 }
}

async function boot(t, { project = true, reduced = false } = {}) {
  const folder = project ? await makeProjectFolder('component-shots') : undefined
  const app = await launchApp({
    label: reduced ? 'ui-components-rm' : 'ui-components',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, {
        ...settingsFor({ baseURL: fake.baseURL }),
        activeSessionId: 'conv-c'
      })
      if (folder) await writeProject(userData, projectRow({ id: 'p1', name: '表征学习', root: folder }))
      await writeSession(
        userData,
        makeSession({
          id: 'conv-c',
          title: '组件检查',
          nodes: NODES,
          nodeIds: ['u1', 'a1'],
          ...(folder ? { projectId: 'p1' } : {})
        })
      )
    }
  })
  t.after(() => app.close())
  const page = app.page
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await switchTo(page, 'conv-c')
  await page.waitForSelector('.msg-reply .prose p', { timeout: 10000 })
  return { app, page }
}

/** Selects a passage of the answer and opens a branch from it. */
async function fork(page) {
  const paragraph = page.locator('.msg-reply .prose p').first()
  const box = await paragraph.boundingBox()
  // The first line's middle: the midpoint of a two-line reply can be the gap
  // between the lines, where a drag leaves a caret instead of a selection.
  const y = box.y + 6
  await page.mouse.move(box.x + 3, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, y, { steps: 10 })
  await page.mouse.up()
  await page.waitForSelector('.fork-pick', { timeout: 5000 })
  await page.locator('.fork-pick').click()
  await page.waitForSelector('.margin', { timeout: 5000 })
  await page.waitForSelector('.fork-chip', { timeout: 5000 })
  // The panel is still handing its width back to the columns; a bar measured
  // now is inside a layout that is moving.
  await settled(page)
  await page.waitForTimeout(300)
}

const style = (page, selector, properties) =>
  page.$eval(
    selector,
    (node, props) => {
      const computed = getComputedStyle(node)
      return Object.fromEntries(props.map((name) => [name, computed.getPropertyValue(name)]))
    },
    properties
  )

const rect = (page, selector) =>
  page.$eval(selector, (node) => {
    const box = node.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom }
  })

test('继承条：两端对齐，整行可点开合', async (t) => {
  const { page } = await boot(t)
  await fork(page)
  const bar = await rect(page, '.margin .inherit-bar')
  const label = await rect(page, '.margin .inherit-label')
  const chevron = await rect(page, '.margin .inherit-chevron')
  assert.ok(label.x - bar.x < 40, `标签应贴着左端（差 ${label.x - bar.x}px）`)
  assert.ok(label.x + label.width < chevron.x, '标签在箭头左边')
  assert.ok(bar.right - chevron.right < 14, `箭头应贴着右端（差 ${bar.right - chevron.right}px）`)
  assert.equal(
    await page.locator('.inherit-bar').innerText().then((text) => /展开|收起/.test(text)),
    false,
    '不再单独写展开/收起'
  )
  assert.equal(await page.locator('.inherit-list').count(), 0)

  // Anywhere on the row — here its middle, between label and chevron — toggles.
  await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2)
  await page.waitForSelector('.margin .inherit-list', { timeout: 3000 })
  const opened = await rect(page, '.margin .inherit-list')
  assert.ok(opened.height > 0)
  await page.mouse.click(bar.x + 6, bar.y + bar.height / 2)
  await page.waitForSelector('.margin .inherit-list', { state: 'detached', timeout: 3000 })
})

test('分支 chip 与中性 chip 同一套颜色，未读点仍是朱色', async (t) => {
  const { page } = await boot(t)
  // The message actions are at rest before a branch exists: every icon is the
  // same grey, including the fork.
  const actions = await page.$$eval('.msg-acts .msg-act', (nodes) =>
    nodes.map((node) => getComputedStyle(node).color)
  )
  assert.ok(actions.length >= 3, `动作栏至少有复制、笔记、重试、分支，读到 ${actions.length}`)
  assert.equal(new Set(actions).size, 1, `动作图标同一静止色，读到 ${actions.join(' / ')}`)

  await fork(page)
  const chip = await style(page, '.fork-chip', ['border-top-color', 'color', 'background-color', 'border-radius', 'height'])
  const chipBox = await rect(page, '.fork-chip')
  const dot = await style(page, '.fork-chip-dot', ['background-color'])
  const aside = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--aside)'
    document.body.append(probe)
    const value = getComputedStyle(probe).backgroundColor
    probe.remove()
    return value
  })
  assert.equal(dot['background-color'], aside, '未读点用 --aside')

  // A neutral chip of the same kind: a quoted passage in the composer.
  await page.locator('.margin [aria-label="关闭分支面板"]').click()
  await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 }).catch(() => undefined)
  await page.locator('[data-browser-anchor="p1"]').click()
  await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
  await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
  await page.waitForSelector('.file-head .file-name', { timeout: 8000 })
  await settled(page)
  await page.waitForTimeout(300)
  const paragraph = page.locator('.file-scroll .prose p').first()
  const box = await paragraph.boundingBox()
  // The first line's middle: the midpoint of a two-line reply can be the gap
  // between the lines, where a drag leaves a caret instead of a selection.
  const y = box.y + 6
  await page.mouse.move(box.x + 3, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 10 })
  await page.mouse.up()
  await page.waitForSelector('.quote-pick', { timeout: 5000 })
  await page.locator('.quote-pick').click()
  await page.waitForTimeout(400)
  await page.locator('.file-head .close').click()
  await page.waitForSelector('.file-head', { state: 'detached', timeout: 8000 })
  await page.waitForSelector('.composer-page .quote-chip', { timeout: 5000 })
  await settled(page)
  await page.waitForTimeout(300)
  const quote = await style(page, '.composer-page .quote-chip', [
    'border-top-color',
    'color',
    'background-color',
    'border-radius',
    'height'
  ])
  assert.equal(chip['border-top-color'], quote['border-top-color'], '边框色与中性 chip 相同')
  assert.equal(chip.color, quote.color, '文字色与中性 chip 相同')
  assert.equal(chip['background-color'], quote['background-color'], '底色与中性 chip 相同')
  assert.equal(chip['border-radius'], quote['border-radius'], '圆角与中性 chip 相同')
  assert.equal(chip.height, quote.height, `高度与分支 chip 相同（${chip.height} / ${quote.height}）`)
  assert.equal(Math.round(chipBox.height), Math.round(Number.parseFloat(quote.height)))
})

test('焦点环：鼠标不画，Tab 画同一几何', async (t) => {
  const { page } = await boot(t)
  const ghost = '.rail-foot .ghost'
  await page.locator(ghost).click()
  await page.waitForSelector('.sheet', { timeout: 10000 })
  // Close with the pointer: Escape would make the restored focus keyboard
  // modality, where a ring is correct.
  await page.locator('.sheet [aria-label="关闭设置"]').click()
  await page.waitForSelector('.sheet', { state: 'detached', timeout: 8000 }).catch(() => undefined)
  await page.waitForTimeout(250)
  const afterClick = await style(page, ghost, ['outline-style', 'outline-width'])
  assert.equal(afterClick['outline-style'], 'none', `点过设置后不应留环（${JSON.stringify(afterClick)}）`)

  // A rail toggle: click folds, click the unfold control, then check it.
  await page.locator('.rail-fold').click()
  await page.waitForSelector('.rail-unfold', { timeout: 5000 })
  await page.waitForTimeout(250)
  // The clicked fold button is inside the rail it just hid; its ring state is
  // still readable there, and it is the control the pointer pressed.
  const afterToggle = await style(page, '.rail-fold', ['outline-style', 'outline-width'])
  assert.equal(afterToggle['outline-style'], 'none', '鼠标点过的收起按钮不留环')
  await page.locator('.rail-unfold').click()
  await page.waitForSelector('.rail-unfold', { state: 'detached', timeout: 5000 })
  await page.waitForTimeout(400)

  // Keyboard: tab until each control is focused, then read the ring.
  const tabTo = async (selector) => {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    for (let i = 0; i < 90; i += 1) {
      await page.keyboard.press('Tab')
      if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector))
        return true
    }
    return false
  }
  assert.ok(await tabTo('.rail-fold'), 'Tab 能到达收起按钮')
  const railRing = await style(page, '.rail-fold', ['outline-style', 'outline-width', 'outline-offset'])
  assert.equal(railRing['outline-style'], 'solid', '键盘焦点画实线环')
  assert.equal(railRing['outline-width'], '2px', '环宽是同一个 token')
  assert.equal(railRing['outline-offset'], '2px', '环偏移是同一个 token')

  assert.ok(await tabTo(ghost), 'Tab 能到达设置按钮')
  const keyboard = await style(page, ghost, [
    'outline-style',
    'outline-width',
    'outline-offset',
    'outline-color'
  ])
  assert.equal(keyboard['outline-style'], 'solid', '键盘焦点画实线环')
  assert.equal(keyboard['outline-width'], '2px', '环宽是同一个 token')
  assert.equal(keyboard['outline-offset'], '2px', '环偏移是同一个 token')
})

test('退场中的遮罩 30ms 内让出点击', async (t) => {
  const { page } = await boot(t)
  // Any confirm proves the scrim: removing the project still asks, while
  // deleting a conversation no longer does.
  const project = page.locator('.rail-project-row').first()
  await project.hover()
  await project.locator('.rail-more').click()
  await page.getByRole('menuitem', { name: '移除项目' }).click()
  await page.waitForSelector('.confirm', { timeout: 5000 })
  await page.evaluate(() => {
    window.__clickProbe = { key: 0, click: 0, hit: false }
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') window.__clickProbe.key = performance.now()
      },
      true
    )
    document.addEventListener(
      'click',
      (event) => {
        window.__clickProbe.click = performance.now()
        if (event.target instanceof Element && event.target.closest('.page-scroll'))
          window.__clickProbe.hit = true
      },
      true
    )
  })
  await page.keyboard.press('Escape')
  // React commits the close on the next frame; the 30ms window is measured from
  // the first frame in which the scrim is allowed to start leaving.
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            window.__clickProbe.key = performance.now()
            done(null)
          })
        )
      })
  )
  // A real pointer press, immediately: the exit frame must already be inert.
  await page.mouse.click(620, 320)
  const probe = await page.evaluate(() => window.__clickProbe)
  assert.equal(probe.hit, true, '点击落在遮罩下的内容上')
  assert.ok(probe.click - probe.key < 30, `按下时遮罩退场还不到 30ms（读到 ${probe.click - probe.key}ms）`)
})

test('悬停名字：退场经过中间不透明度', async (t) => {
  const { page } = await boot(t)
  await page.locator('.rail-new').hover()
  await page.waitForSelector('.name-tip', { timeout: 3000 })
  await page.waitForTimeout(250)
  await page.mouse.move(8, 420)
  const samples = await page.evaluate(async () => {
    const out = []
    const until = performance.now() + 240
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
    `应读到 0 与 1 之间的不透明度，读到 ${samples.join(', ')}`
  )
  await page.waitForSelector('.name-tip', { state: 'detached', timeout: 3000 })
})

test('减少动态效果：左栏收起仍有不透明度过渡', async (t) => {
  const { page } = await boot(t, { project: false, reduced: true })
  await page.locator('.rail-fold').click()
  const samples = await page.evaluate(async () => {
    const out = []
    const until = performance.now() + 260
    while (performance.now() < until) {
      const node = document.querySelector('.rail')
      if (node) out.push(Number(getComputedStyle(node).opacity))
      await new Promise((done) => setTimeout(done, 8))
    }
    return out
  })
  assert.ok(
    samples.some((value) => value > 0.02 && value < 0.98),
    `减少动态效果下也应经过中间不透明度，读到 ${samples.join(', ')}`
  )
})
