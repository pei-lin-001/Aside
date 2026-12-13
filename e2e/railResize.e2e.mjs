import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { frames, launchApp } from './harness.mjs'

/**
 * The rail's edge as a macOS sidebar edge: a real drag on the 11px handle,
 * measured with wall-clock samples rather than animation frames (the window is
 * hidden), a fold past the minimum, a reload, and the one animated restore.
 *
 * The chrome checks are copied from uiLayout.e2e.mjs deliberately: their
 * helpers are local to that scenario, and the rule they protect — no control
 * under the traffic lights, no control over another — has to hold at 200px too.
 */

const SHOTS = '/tmp/aside-rail-shots'
const LONG =
  '关于二次型与特征值判定的一份很长很长的讨论记录，长到必须在左栏里被截断而不能折行'

const NODES = {
  u1: {
    id: 'u1',
    role: 'user',
    content: '请解释二次型与特征值判定，尽量详细一些。',
    createdAt: 1
  },
  a1: {
    id: 'a1',
    role: 'assistant',
    content: '把二次型写成矩阵形式，再考察它的对称部分。\n\n'.repeat(30),
    createdAt: 2
  }
}

async function seed({ userData, fake }) {
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.activeSessionId = 'a'
  settings.preferences = { theme: 'system' }
  await writeSettings(userData, settings)
  await writeSession(
    userData,
    makeSession({ id: 'a', title: LONG, nodes: NODES, nodeIds: ['u1', 'a1'] })
  )
}

async function boot(t, label = 'rail-resize') {
  const app = await launchApp({ label, seed })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  await app.page.waitForFunction(() => document.querySelector('.rail-grip'), undefined, {
    timeout: 5000
  })
  await app.page.waitForTimeout(300)
  return app
}

const width = (page) => page.$eval('.rail', (node) => node.getBoundingClientRect().width)

/** Press on the handle's centre, move to `toX`, hold a beat, release. */
async function dragRail(page, toX, { release = true } = {}) {
  const box = await page.locator('.rail-grip').boundingBox()
  const y = box.y + Math.min(box.height / 2, 300)
  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(toX, y, { steps: 8 })
  await page.waitForTimeout(80)
  if (release) await page.mouse.up()
  await page.waitForTimeout(200)
}

test('拖到 300：左栏宽度 300，页面左沿跟着走', async (t) => {
  const { page } = await boot(t)
  assert.equal(await width(page), 220, 'starts at the default')
  await dragRail(page, 300)
  assert.ok(Math.abs((await width(page)) - 300) <= 1, `rail is 300, got ${await width(page)}`)
  const left = await page.$eval('.page', (node) => node.getBoundingClientRect().left)
  assert.ok(Math.abs(left - 300) <= 1.5, `page starts at 300, got ${left}`)
})

test('拖到 600 停在 400；拖到 160 停在 200', async (t) => {
  const { page } = await boot(t)
  await dragRail(page, 600)
  assert.ok(Math.abs((await width(page)) - 400) <= 1, `max is 400, got ${await width(page)}`)
  await dragRail(page, 160)
  assert.ok(Math.abs((await width(page)) - 200) <= 1, `min is 200, got ${await width(page)}`)
})

test('窗口变窄时已设的宽度跟着收', async (t) => {
  const app = await boot(t, 'rail-resize-window')
  const { page } = app
  await app.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1440, 800)
  })
  await page.waitForTimeout(400)
  await dragRail(page, 400)
  assert.ok(Math.abs((await width(page)) - 400) <= 1)
  await app.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(900, 700)
  })
  await page.waitForTimeout(400)
  const rail = await width(page)
  assert.ok(Math.abs(rail - 380) <= 1, `900 leaves 380 for the rail, got ${rail}`)
})

test('拖到 100 松手折叠，再展开回到拖动前的宽度', async (t) => {
  const { page } = await boot(t)
  await dragRail(page, 100)
  assert.equal(await page.locator('.shell.rail-folded').count(), 1, 'the release folded the rail')
  assert.ok(Math.abs((await width(page)) - 220) <= 1, 'the pre-drag width is kept')
  await page.locator('.rail-unfold').first().click()
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.shell.rail-folded').count(), 0, 'it unfolds again')
  assert.ok(Math.abs((await width(page)) - 220) <= 1, 'and comes back at the kept width')
})

test('宽度在 reload 后还在', async (t) => {
  const { page } = await boot(t)
  await dragRail(page, 300)
  await page.reload()
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.waitForTimeout(300)
  assert.ok(Math.abs((await width(page)) - 300) <= 1, `stored width, got ${await width(page)}`)
})

test('双击手柄回 220，中间宽度被画出来', async (t) => {
  const { page } = await boot(t, 'rail-resize-dbl')
  await dragRail(page, 300)
  const grip = page.locator('.rail-grip')
  const box = await grip.boundingBox()
  // A real double click on the handle, not a programmatic state change.
  await page.mouse.dblclick(box.x + box.width / 2, box.y + Math.min(box.height / 2, 300))
  const samples = []
  const started = Date.now()
  while (Date.now() - started < 700) {
    samples.push(await width(page))
    await page.waitForTimeout(20)
  }
  assert.ok(samples.some((w) => w > 221 && w < 299), `saw a width in between: ${samples.join(',')}`)
  assert.ok(Math.abs(samples.at(-1) - 220) <= 1, `ends at 220, got ${samples.at(-1)}`)
  const stored = await page.evaluate(() => localStorage.getItem('railWidth'))
  assert.equal(stored, '220', 'the restore is remembered')

  // Reduced motion takes the jump, with no intermediate width to see.
  await dragRail(page, 300)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const box2 = await page.locator('.rail-grip').boundingBox()
  await page.mouse.dblclick(box2.x + box2.width / 2, box2.y + Math.min(box2.height / 2, 300))
  await page.waitForTimeout(80)
  assert.ok(Math.abs((await width(page)) - 220) <= 1, 'reduced motion restores at once')
})

test('拖动期间正文没有文字选区', async (t) => {
  const { page } = await boot(t, 'rail-resize-select')
  await dragRail(page, 450, { release: false })
  const during = await page.evaluate(() => ({
    selection: window.getSelection()?.toString() ?? '',
    cursor: getComputedStyle(document.body).cursor,
    select: getComputedStyle(document.body).userSelect
  }))
  await page.mouse.up()
  await page.waitForTimeout(100)
  const after = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  assert.equal(during.selection, '', 'the drag did not select prose')
  assert.equal(during.cursor, 'col-resize', 'the whole window shows the resize cursor')
  assert.equal(during.select, 'none', 'text selection is off while dragging')
  assert.equal(after, '', 'releasing does not leave a selection either')
})

const LIGHTS_ROW = { width: 54, height: 16 }

async function lightsRect(app) {
  const at = await app.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getWindowButtonPosition?.() ?? null
  )
  if (!at || process.platform !== 'darwin') return null
  return { left: at.x, top: at.y, right: at.x + LIGHTS_ROW.width, bottom: at.y + LIGHTS_ROW.height }
}

const controls = (page) =>
  page.$$eval(
    'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])',
    (nodes) =>
      nodes
        .map((node) => {
          const r = node.getBoundingClientRect()
          if (r.width < 2 || r.height < 2) return null
          if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return null
          for (let el = node; el; el = el.parentElement) {
            const style = getComputedStyle(el)
            if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0)
              return null
          }
          const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1)
          const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1)
          const hit = document.elementFromPoint(x, y)
          const name =
            node.getAttribute('aria-label') ||
            node.textContent?.trim().slice(0, 20) ||
            node.className?.toString().split(' ')[0] ||
            node.tagName
          return {
            name,
            box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
            coveredByControl:
              !!hit &&
              !node.contains(hit) &&
              !hit.contains(node) &&
              !!hit.closest('button, a[href], input, select, textarea, [role="button"], [role="tab"]')
          }
        })
        .filter(Boolean)
  )

const overlaps = (a, b) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

test('右栏开着时，左栏在页面掉到 520 之前停住', async (t) => {
  const app = await boot(t, 'rail-resize-margin')
  const { page } = app
  await app.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1200, 800)
  })
  await page.waitForTimeout(500)

  // Open a real branch, the same reader gesture uiLayout uses.
  const paragraph = page.locator('.msg-reply .prose p').last()
  await paragraph.scrollIntoViewIfNeeded()
  const b = await paragraph.boundingBox()
  const y = b.y + b.height / 2
  await page.mouse.move(b.x + 3, y)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.7, y, { steps: 8 })
  await page.mouse.up()
  await page.locator('.fork-pick').click()
  await page.waitForSelector('.margin .composer-margin', { timeout: 8000 })
  await page.waitForTimeout(700)

  const margin = await page.$eval('.margin', (node) => node.getBoundingClientRect().width)
  await dragRail(page, 600)
  const rail = await width(page)
  const pageWidth = await page.$eval('.page', (node) => node.getBoundingClientRect().width)
  assert.ok(rail <= 1200 - margin - 520 + 1, `rail stops for the page: ${rail}`)
  assert.ok(pageWidth >= 519, `the page keeps its floor: ${pageWidth}`)
  assert.equal(await page.locator('.shell.rail-folded').count(), 0, 'the drag did not fold the rail')
})

test('200px 时红绿灯下没有控件，头部控件互不遮挡，标题仍单行省略', async (t) => {
  const app = await boot(t, 'rail-resize-chrome')
  const { page } = app
  await dragRail(page, 200)
  const lights = await lightsRect(app)
  const found = await controls(page)
  const head = found.filter((c) => c.box.left < 200 && c.box.top < 50)
  assert.ok(head.length >= 3, `the rail head has its controls: ${head.map((c) => c.name).join(', ')}`)
  const acts = await page.$eval('.rail-acts', (node) => {
    const r = node.getBoundingClientRect()
    return { left: r.left, right: r.right }
  })
  assert.ok(acts.right <= 200, `the head actions stay inside the 200px rail: ${acts.right}`)
  for (let i = 0; i < head.length; i += 1)
    for (let j = i + 1; j < head.length; j += 1)
      assert.ok(!overlaps(head[i].box, head[j].box), `${head[i].name} overlaps ${head[j].name}`)
  if (lights) {
    assert.deepEqual(
      found.filter((c) => overlaps(c.box, lights)).map((c) => c.name),
      [],
      'nothing under the traffic lights at 200px'
    )
  }
  assert.deepEqual(
    found.filter((c) => c.coveredByControl).map((c) => c.name),
    [],
    'no control covers another'
  )
  const title = await page.$eval('.rail-title', (node) => {
    const style = getComputedStyle(node)
    return {
      lines: Math.round(node.getBoundingClientRect().height / parseFloat(style.lineHeight)),
      whiteSpace: style.whiteSpace,
      cut: node.classList.contains('is-cut'),
      last: (node.textContent ?? '').trimEnd().slice(-1)
    }
  })
  assert.equal(title.lines, 1, 'the conversation title stays on one line')
  assert.equal(title.whiteSpace, 'nowrap')
  assert.ok(title.cut, 'a long title is cut at its measured width, not overflowed')
  assert.equal(title.last, '…', 'the cut ends in one ellipsis')
})

test('截图：200、400 与悬停手柄', async (t) => {
  const { page } = await boot(t, 'rail-resize-shots')
  await mkdir(SHOTS, { recursive: true })
  await dragRail(page, 200)
  await frames(page, 2)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${SHOTS}/rail-200.png` })
  await dragRail(page, 400)
  await frames(page, 2)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${SHOTS}/rail-400.png` })
  const box = await page.locator('.rail-grip').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 300))
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${SHOTS}/rail-grip-hover.png` })
  console.log(`shots: ${SHOTS}/rail-200.png, rail-400.png, rail-grip-hover.png`)
})

test('改宽度时左栏里的行只重排，不被缩放拉伸', async (t) => {
  const { page } = await boot(t, 'rail-resize-stretch')
  // Any element in the rail drawn with a scale: Motion's size layout animation
  // does this to a row whose width changed, and the text inside it stretches.
  const scaled = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.rail *')]
        .map((node) => getComputedStyle(node).transform)
        .filter((value) => {
          if (!value || value === 'none') return false
          const m = value.match(/matrix\(([^)]+)\)/)
          if (!m) return true
          const [a, b, c, d] = m[1].split(',').map(Number)
          return Math.abs(a - 1) > 0.001 || Math.abs(d - 1) > 0.001 || Math.abs(b) > 0.001 || Math.abs(c) > 0.001
        })
    )
  const seen = []
  const box = await page.locator('.rail-grip').boundingBox()
  const y = box.y + Math.min(box.height / 2, 300)
  await page.mouse.move(box.x + box.width / 2, y)
  await page.mouse.down()
  for (const x of [240, 280, 330, 380]) {
    await page.mouse.move(x, y)
    for (let i = 0; i < 4; i++) {
      seen.push(...(await scaled()))
      await page.waitForTimeout(30)
    }
  }
  await page.mouse.up()
  // The animated restore changes the width too.
  await page.mouse.dblclick(box.x + box.width / 2 + 160, y)
  const started = Date.now()
  while (Date.now() - started < 600) {
    seen.push(...(await scaled()))
    await page.waitForTimeout(20)
  }
  assert.deepEqual(seen, [], 'no element in the rail is scaled while its width changes')
})
