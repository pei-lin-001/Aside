import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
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
import { ask, frames, launchApp, railRow, waitForReply } from './harness.mjs'

/**
 * The rail as a macOS sidebar: one line per conversation, one trailing slot,
 * a search button, and the motion that keeps all of it from jumping.
 *
 * Every check drives the real window with a real mouse. Geometry is measured
 * from `getBoundingClientRect`, opacity is read from `getComputedStyle` on
 * successive animation frames, and the build is this worker's own
 * (`ASIDE_E2E_OUT`).
 */

const SHOTS = '/tmp/aside-e2e/shots/rail'
const CJK =
  '关于二次型与特征值判定的一份很长很长的讨论记录，长到必须在左栏里被截断而不能折行'
const LATIN =
  'Averyverylongunbrokenlatinidentifierwithoutanyspaces__that_has_to_be_ellipsised_in_the_rail'
const FORMULA = '为什么除以 $\\sqrt{d_k}$：注意力缩放的一个很长很长很长的解释'
const EMPTY = ''

const ago = (seconds) => Date.now() - seconds * 1000

async function seed({ userData, fake, folder }, count = 18) {
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.activeSessionId = 'row-0'
  settings.preferences = { theme: 'system' }
  await writeSettings(userData, settings)
  await writeProject(userData, projectRow({ id: 'p1', name: '项目甲', root: folder }))
  const titles = [CJK, LATIN, FORMULA, EMPTY]
  for (let i = 0; i < count; i += 1) {
    const at = ago(60 * (count - i))
    await writeSession(
      userData,
      makeSession({
        id: `row-${i}`,
        title: titles[i] ?? `第 ${i + 1} 条对话`,
        createdAt: at,
        updatedAt: at
      })
    )
  }
  // One pinned loose row and one pinned nested row: both keep their pin mark
  // in the slot at rest.
  await writeSession(
    userData,
    {
      ...makeSession({ id: 'pinned', title: '置顶的对话', createdAt: ago(5000), updatedAt: ago(5000) }),
      pinnedAt: 1
    }
  )
  await writeSession(
    userData,
    makeSession({
      id: 'nested-a',
      title: '项目里的长对话标题也要在一行里被截断',
      projectId: 'p1',
      createdAt: ago(40),
      updatedAt: ago(40)
    })
  )
  await writeSession(
    userData,
    makeSession({ id: 'nested-b', title: '项目里的另一条', projectId: 'p1', createdAt: ago(30), updatedAt: ago(30) })
  )
}

async function boot(t, { label = 'rail-rows', count = 18 } = {}) {
  const app = await launchApp({
    label,
    seed: (context) => seed(context, count)
  })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  await app.page.waitForFunction((n) => document.querySelectorAll('.rail-item').length >= n, count, {
    timeout: 10000
  })
  await frames(app.page, 2)
  return app
}

/** Move the pointer off every row, so the next hover starts from rest. */
async function away(page) {
  await page.mouse.move(900, 500)
  await page.waitForTimeout(220)
}

/**
 * Records one animation frame's worth of geometry and opacity per rAF. The
 * action runs while the sampling promise is already alive in the page, so the
 * first frames before the state change are part of the record too.
 */
async function sample(page, selector, ms, action) {
  const pending = page.evaluate(
    async ({ selector, ms }) => {
      const out = []
      const start = performance.now()
      await new Promise((resolve) => {
        const tick = () => {
          const node = document.querySelector(selector)
          const row = node?.closest('.rail-item')
          const slot = row?.querySelector('.rail-slot')
          out.push({
            t: performance.now() - start,
            row: row ? row.getBoundingClientRect().y : null,
            slot: slot ? slot.getBoundingClientRect().width : null,
            mark: node ? Number(getComputedStyle(node).opacity) : null
          })
          if (performance.now() - start < ms) requestAnimationFrame(tick)
          else resolve()
        }
        requestAnimationFrame(tick)
      })
      return out
    },
    { selector, ms }
  )
  await action()
  return pending
}

test('每一行都是一行高，嵌套行保持缩进且同样高', async (t) => {
  const app = await boot(t)
  const page = app.page
  const geometry = await page.evaluate(() => {
    const token = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ctl'))
    const rows = [...document.querySelectorAll('.rail-item')]
    return {
      token,
      heights: rows.map((row) => row.getBoundingClientRect().height),
      nested: document
        .querySelector('.rail-item-nested')
        ?.getBoundingClientRect()
        .height,
      indents: rows.map((row) =>
        row.classList.contains('rail-item-nested')
          ? row.getBoundingClientRect().left - row.parentElement.getBoundingClientRect().left
          : 0
      ),
      lines: [...document.querySelectorAll('.rail-title')].map((title) => {
        const style = getComputedStyle(title)
        return { height: title.getBoundingClientRect().height, whiteSpace: style.whiteSpace }
      })
    }
  })
  assert.equal(geometry.token, 30, 'the control-height token')
  for (const height of geometry.heights) assert.equal(height, geometry.token)
  assert.equal(geometry.nested, geometry.token, 'a nested row is the same height')
  assert.ok(geometry.indents.some((indent) => indent > 10), 'nested rows keep their indent')
  assert.equal(new Set(geometry.lines.map((line) => line.whiteSpace)).size, 1)
  assert.equal(geometry.lines[0].whiteSpace, 'nowrap')
  for (const line of geometry.lines) assert.ok(line.height < 24, 'one line of text')
})

test('长标题在一行里省略，标题盒不与尾部槽重叠', async (t) => {
  const app = await boot(t)
  const page = app.page
  const measured = await page.evaluate(() => {
    const ids = ['row-0', 'row-1', 'row-2', 'row-3']
    return ids.map((id) => {
      const row = document.querySelector(`.rail-item[data-session-id="${id}"]`)
      const title = row.querySelector('.rail-title')
      const right = title.getBoundingClientRect().right
      return {
        id,
        text: title.textContent,
        cut: title.classList.contains('is-cut'),
        last: (title.textContent ?? '').trimEnd().slice(-1),
        mathInside: [...title.querySelectorAll('.inline-math')].every(
          (math) => math.getBoundingClientRect().right <= right + 0.5
        ),
        titleRight: right,
        slotLeft: row.querySelector('.rail-slot').getBoundingClientRect().left,
        lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight))
      }
    })
  })
  for (const item of measured) {
    assert.ok(item.text.length > 0, `${item.id} has a title`)
    assert.ok(item.lines <= 1, `${item.id} is one line`)
    assert.ok(item.titleRight <= item.slotLeft + 0.5, `${item.id} does not paint under the slot`)
  }
  for (const id of [0, 1, 2]) {
    assert.ok(measured[id].cut, `${measured[id].id} is cut at its measured width`)
    assert.equal(measured[id].last, '…', `${measured[id].id} ends in one ellipsis`)
  }
  // A formula is atomic: the cut never leaves half of it, or a `\` from the
  // source, at the edge of the line.
  assert.ok(
    !measured[2].text.trimEnd().endsWith('\\'),
    'a formula title keeps no dangling backslash'
  )
  assert.ok(measured[2].mathInside, 'every painted formula stays inside the title box')
  assert.equal(measured[3].text, '未命名的钻研', 'an untitled conversation shows the fallback, not a blank')
  assert.equal(measured[3].lines, 1, 'an untitled conversation still occupies one line')
})

test('悬停不移动标题，也不改变尾部槽的盒子', async (t) => {
  const app = await boot(t)
  const page = app.page
  await away(page)
  const before = await page.evaluate(() => {
    const title = document.querySelector('.rail-item[data-session-id="row-1"] .rail-title')
    const slot = document.querySelector('.rail-item[data-session-id="row-1"] .rail-slot')
    const rect = title.getBoundingClientRect()
    return { x: rect.x, width: rect.width, slot: slot.getBoundingClientRect().width }
  })
  await railRow(page, 'row-1').hover()
  await page.waitForTimeout(250)
  const after = await page.evaluate(() => {
    const title = document.querySelector('.rail-item[data-session-id="row-1"] .rail-title')
    const slot = document.querySelector('.rail-item[data-session-id="row-1"] .rail-slot')
    const rect = title.getBoundingClientRect()
    return { x: rect.x, width: rect.width, slot: slot.getBoundingClientRect().width }
  })
  assert.ok(Math.abs(after.x - before.x) <= 0.5, `title x ${before.x} -> ${after.x}`)
  assert.ok(Math.abs(after.width - before.width) <= 0.5, 'title width is fixed')
  assert.equal(after.slot, before.slot, 'the slot always reserves its width')

  // A project row follows the same rule: its name does not move when the + /
  // 更多 actions fade in, and the fixed slot holds them.
  const projectBefore = await page.evaluate(() => {
    const name = document.querySelector('.rail-project-row .rail-project-name')
    const rect = name.getBoundingClientRect()
    return { x: rect.x, width: rect.width }
  })
  await page.locator('.rail-project-row').first().hover()
  await page.waitForTimeout(250)
  const projectAfter = await page.evaluate(() => {
    const name = document.querySelector('.rail-project-row .rail-project-name')
    const rect = name.getBoundingClientRect()
    const actions = document.querySelector('.rail-project-slot .rail-project-actions')
    return { x: rect.x, width: rect.width, actions: Number(getComputedStyle(actions).opacity) }
  })
  assert.ok(Math.abs(projectAfter.x - projectBefore.x) <= 0.5, 'project name x is fixed')
  assert.ok(Math.abs(projectAfter.width - projectBefore.width) <= 0.5, 'project name width is fixed')
  assert.equal(projectAfter.actions, 1, 'project actions fade in on hover')
})

test('悬停时图钉交叉淡入 更多，槽的尺寸不变', async (t) => {
  const app = await boot(t)
  const page = app.page
  await away(page)
  const before = await page.evaluate(
    () => document.querySelector('.rail-item[data-session-id="pinned"] .rail-slot').getBoundingClientRect().width
  )
  const samples = await sample(
    page,
    '.rail-item[data-session-id="pinned"] .rail-slot-mark',
    260,
    () => railRow(page, 'pinned').hover()
  )
  const mark = samples.map((entry) => entry.mark).filter((value) => value !== null)
  const mid = mark.filter((value) => value > 0.05 && value < 0.95)
  assert.ok(mid.length >= 1, `the mark passes through intermediate opacity: ${mark.join(',')}`)
  assert.ok(mark[0] > mark[mark.length - 1], 'the pin fades out, it does not pop')
  for (const entry of samples) assert.equal(entry.slot, before, 'the slot never changes size')
  const more = await page.evaluate(
    () => Number(getComputedStyle(document.querySelector('.rail-item[data-session-id="pinned"] .rail-slot-more')).opacity)
  )
  assert.equal(more, 1, '更多 is in the slot while hovered')

  // Leaving reverses from the current value rather than restarting at zero.
  const back = await sample(page, '.rail-item[data-session-id="pinned"] .rail-slot-mark', 260, () =>
    page.mouse.move(900, 500)
  )
  const rising = back.map((entry) => entry.mark).filter((value) => value !== null)
  assert.ok(rising.some((value) => value > 0.05 && value < 0.95), 'leaving fades back in place')
  assert.ok(rising[0] < rising[rising.length - 1], 'the pin returns')

  // Interrupting the fade must reverse from wherever it is, not restart at 0.
  // The two transitions are stretched so the interruption lands mid-fade.
  await page.addStyleTag({
    content:
      '.rail-item[data-session-id="pinned"] .rail-slot-mark, .rail-item[data-session-id="pinned"] .rail-slot-item { transition-duration: 400ms !important; }'
  })
  const broken = await sample(page, '.rail-item[data-session-id="pinned"] .rail-slot-mark', 700, async () => {
    await railRow(page, 'pinned').hover()
    await page.waitForTimeout(120)
    await page.mouse.move(900, 500)
  })
  const brokenValues = broken.map((entry) => entry.mark).filter((value) => value !== null)
  assert.ok(
    Math.min(...brokenValues) > 0.05,
    `an interrupted fade never restarts from 0: ${brokenValues.map((value) => value.toFixed(2)).join(',')}`
  )
})

test('生成时槽里是转圈，悬停换成 更多，离开换回转圈', async (t) => {
  const app = await boot(t)
  const page = app.page
  app.fake.plan({ text: '一段慢慢到达的回答。'.repeat(8), chunks: 40, delay: 120 })
  await ask(page, '慢慢回答')
  await waitForReply(page)
  const row = railRow(page, 'row-0')
  await row.locator('.spinner').waitFor({ timeout: 5000 })
  const generating = await page.evaluate(() => {
    const el = document.querySelector('.rail-item[data-session-id="row-0"]')
    return {
      spinner: Number(getComputedStyle(el.querySelector('.spinner')).opacity),
      more: Number(getComputedStyle(el.querySelector('.rail-slot-more')).opacity)
    }
  })
  assert.equal(generating.spinner, 1, 'the spinner is in the slot')
  assert.equal(generating.more, 0, '更多 is resting while the pointer is away')

  await row.hover()
  await page.waitForTimeout(250)
  const hovered = await page.evaluate(() => {
    const el = document.querySelector('.rail-item[data-session-id="row-0"]')
    return {
      mark: Number(getComputedStyle(el.querySelector('.rail-slot-mark')).opacity),
      more: Number(getComputedStyle(el.querySelector('.rail-slot-more')).opacity)
    }
  })
  assert.ok(hovered.mark < 0.05, 'the spinner is hidden under the button')
  assert.equal(hovered.more, 1, '更多 takes the slot on hover')

  await page.mouse.move(900, 500)
  await page.waitForTimeout(250)
  const left = await page.evaluate(() => {
    const el = document.querySelector('.rail-item[data-session-id="row-0"]')
    return {
      mark: Number(getComputedStyle(el.querySelector('.rail-slot-mark')).opacity),
      more: Number(getComputedStyle(el.querySelector('.rail-slot-more')).opacity)
    }
  })
  assert.equal(left.mark, 1, 'the spinner is back')
  assert.equal(left.more, 0, '更多 leaves with the pointer')
  await page.waitForTimeout(3000)
})

test('置顶、取消置顶时行经过中间位置；减少动态时直接到位', async (t) => {
  const app = await boot(t)
  const page = app.page
  const row = railRow(page, 'row-2')
  await away(page)

  // Pin through the reader's own path: hover, 更多, 置顶.
  await row.hover()
  await row.locator('.rail-slot-more').click()
  await page.getByRole('menuitem', { name: '置顶' }).waitFor({ timeout: 3000 })
  const pin = await sample(page, '.rail-item[data-session-id="row-2"]', 700, async () => {
    await page.getByRole('menuitem', { name: '置顶' }).click()
  })
  const pinY = pin.map((entry) => entry.row).filter((value) => value !== null)
  const pinMid = pinY.filter(
    (value) => value > Math.min(...pinY) + 1 && value < Math.max(...pinY) - 1
  )
  assert.ok(pinMid.length >= 1, `the pinned row passes through intermediate y: ${pinY.join(',')}`)

  const pinnedY = pinY[pinY.length - 1]
  assert.ok(pinnedY < pinY[0], 'the pinned row moved to the top')

  // Unpin it again, and sample the glide back down.
  await railRow(page, 'row-2').hover()
  await railRow(page, 'row-2')
    .locator('.rail-slot-more')
    .click()
  await page.getByRole('menuitem', { name: '取消置顶' }).waitFor({ timeout: 3000 })
  const unpin = await sample(page, '.rail-item[data-session-id="row-2"]', 700, async () => {
    await page.getByRole('menuitem', { name: '取消置顶' }).click()
  })
  const unpinY = unpin.map((entry) => entry.row).filter((value) => value !== null)
  const unpinMid = unpinY.filter(
    (value) => value > Math.min(...unpinY) + 1 && value < Math.max(...unpinY) - 1
  )
  assert.ok(unpinMid.length >= 1, `unpinning glides too: ${unpinY.join(',')}`)

  // Reduced motion: the same action is a jump, not a slide.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await away(page)
  await railRow(page, 'row-3').hover()
  await railRow(page, 'row-3')
    .locator('.rail-slot-more')
    .click()
  await page.getByRole('menuitem', { name: '置顶' }).waitFor({ timeout: 3000 })
  const reduced = await sample(page, '.rail-item[data-session-id="row-3"]', 700, async () => {
    await page.getByRole('menuitem', { name: '置顶' }).click()
  })
  const reducedY = reduced.map((entry) => entry.row).filter((value) => value !== null)
  const distinct = [...new Set(reducedY.map((value) => Math.round(value)))]
  assert.ok(distinct.length <= 2, `reduced motion jumps: ${distinct.join(',')}`)
})

test('搜索钮打开 ⌘K 面板，Esc 关闭并把焦点交回按钮', async (t) => {
  const app = await boot(t)
  const page = app.page
  const search = page.locator('.rail-head .rail-search')
  assert.equal(await search.getAttribute('data-name'), '搜索对话')
  await search.click()
  await page.waitForSelector('.quick', { timeout: 5000 })
  const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('.quick')))
  assert.ok(inside, 'the overlay takes the keyboard')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.quick', { state: 'detached', timeout: 5000 })
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-name'))
  assert.equal(focused, '搜索对话', 'focus returns to the search button')
})

test('原地重命名仍然是一行高，标题与输入框在同一位置', async (t) => {
  const app = await boot(t)
  const page = app.page
  const row = railRow(page, 'row-4')
  const box = await row.locator('.rail-title').boundingBox()
  await row.locator('.rail-title-wrap').dblclick()
  const input = row.locator('.rail-title-input')
  await input.waitFor({ timeout: 3000 })
  const editing = await input.boundingBox()
  assert.ok(editing, 'the field is on screen')
  assert.ok(Math.abs(editing.x - box.x) <= 1, 'the field starts where the title starts')
  assert.ok(Math.abs(editing.y + editing.height / 2 - (box.y + box.height / 2)) <= 1, 'the same baseline')
  assert.equal(await row.evaluate((node) => node.getBoundingClientRect().height), 30)
  await input.fill('改名之后的对话')
  await input.press('Enter')
  await page.waitForFunction(
    () =>
      document.querySelector('.rail-item[data-session-id="row-4"] .rail-title')?.textContent ===
      '改名之后的对话',
    undefined,
    { timeout: 5000 }
  )
  assert.equal(await row.evaluate((node) => node.getBoundingClientRect().height), 30)
})

test('两百行仍是一行高，列表可以滚动', async (t) => {
  const app = await boot(t, { label: 'rail-rows-200', count: 200 })
  const page = app.page
  const measured = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.rail-item')]
    const list = document.querySelector('.rail-list')
    return {
      count: rows.length,
      heights: [...new Set(rows.map((row) => row.getBoundingClientRect().height))],
      scrollable: list.scrollHeight > list.clientHeight
    }
  })
  assert.ok(measured.count >= 200)
  assert.deepEqual(measured.heights, [30], 'every row stays one line high')
  assert.ok(measured.scrollable, 'the list scrolls instead of overflowing')
})

test('截图：浅色、深色、悬停、重命名、窄窗与交叉淡化帧', async (t) => {
  const app = await boot(t, { label: 'rail-rows-shots' })
  const page = app.page
  await mkdir(SHOTS, { recursive: true })
  app.fake.plan({ text: '一段慢慢到达的回答。'.repeat(10), chunks: 60, delay: 150 })

  const shot = async (name) => {
    await frames(page, 2)
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${SHOTS}/${name}.png` })
  }

  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme })
    await page.waitForFunction((want) => document.documentElement.dataset.theme === want, theme, {
      timeout: 5000
    })
    await page.waitForTimeout(300)
    await away(page)
    await shot(`rail-${theme}`)
  }

  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForTimeout(300)
  await railRow(page, 'row-1').hover()
  await shot('rail-hover')
  await railRow(page, 'row-4').locator('.rail-title-wrap').dblclick()
  await railRow(page, 'row-4').locator('.rail-title-input').waitFor()
  await shot('rail-rename')
  await page.keyboard.press('Escape')

  await app.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(560, 760)
  })
  await page.waitForTimeout(600)
  await away(page)
  await shot('rail-narrow')

  // Tall enough that one shot holds all three states: a pinned row, a row
  // generating in its slot, and the nested project rows.
  await app.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1100, 1000)
  })
  await page.waitForTimeout(600)

  // The rename double-click also opened that row, so come back to row-0 first.
  await railRow(page, 'row-0').locator('.rail-open').click()
  await page.waitForTimeout(400)
  await ask(page, '慢慢回答')
  await waitForReply(page)
  await railRow(page, 'row-0').locator('.spinner').waitFor({ timeout: 5000 })
  await away(page)
  await shot('rail-generating')
  await page.locator('.rail-project-row').first().hover()
  await shot('rail-project-hover')
  await page.waitForTimeout(7000)

  // A real crop strip of the hover crossfade. The strip slows the two opacity
  // transitions only (the same curve and token, stretched so frames can be
  // caught); the pixels are the app's own.
  await page.addStyleTag({
    content: '.rail-slot-mark, .rail-slot-more { transition-duration: 1.2s !important; }'
  })
  await away(page)
  const slot = page.locator('.rail-item[data-session-id="pinned"] .rail-slot')
  await railRow(page, 'pinned').hover()
  for (let i = 0; i < 6; i += 1) {
    await page.waitForTimeout(180)
    await slot.screenshot({ path: `${SHOTS}/crossfade-${i}.png` })
  }
  console.log(`crossfade frames: ${SHOTS}/crossfade-0.png … crossfade-5.png`)
})
