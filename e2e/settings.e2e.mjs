import assert from 'node:assert/strict'
import test from 'node:test'

import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp } from './harness.mjs'

/**
 * The settings sheet's frame and its form grammar, read from computed layout.
 *
 * The two separators that used to cut the dialog (under the title and beside
 * the navigation) are gone: the sheet is layered by surface colour now. Every
 * page then has to keep the same row shape, the same control edge and the same
 * dropdown width, and the segmented plate has to travel between options
 * without ever scaling.
 */

const PAGES = ['模型预设', '供应商', '指令', '阅读', '用量', '数据']

async function boot(t) {
  const app = await launchApp({
    label: 'settings-frame',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-s', title: '设置' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await page.locator('.rail-foot .ghost').click()
  await page.waitForSelector('.sheet', { timeout: 5000 })
  return { app, page }
}

/** The nav row for a page, and the settled frame around it. */
async function openPage(page, label) {
  await page.locator('.sheet-nav-item', { hasText: label }).click()
  await page.waitForFunction(
    (name) => document.querySelector('.sheet-head h2')?.textContent?.trim() === name,
    label,
    { timeout: 3000 }
  )
  // A page swap is a fade; wait one content beat before measuring.
  await page.waitForTimeout(220)
}

/** Open every folded editor so its rows are measurable too. */
async function openFolds(page) {
  const heads = page.locator('.sheet-page .fold-head')
  for (let i = 0, n = await heads.count(); i < n; i += 1) {
    const head = heads.nth(i)
    if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
  }
  await page.waitForTimeout(400)
}

test('设置：分层无分隔线、表单行对齐、分段控件滑动', { timeout: 90_000 }, async (t) => {
  const { page } = await boot(t)

  // a + b: no visible separator, nav is its own full-height surface.
  const frame = await page.evaluate(() => {
    const sheet = document.querySelector('.sheet')
    const nav = document.querySelector('.sheet-nav')
    const head = document.querySelector('.sheet-head')
    const close = document.querySelector('.sheet-head .close')
    const cs = (el, pseudo) => getComputedStyle(el, pseudo)
    const border = (el) => {
      const style = cs(el)
      return {
        top: parseFloat(style.borderTopWidth),
        right: parseFloat(style.borderRightWidth),
        bottom: parseFloat(style.borderBottomWidth),
        left: parseFloat(style.borderLeftWidth)
      }
    }
    const pseudo = (el) => ({
      before: { content: cs(el, '::before').content, display: cs(el, '::before').display },
      after: { content: cs(el, '::after').content, display: cs(el, '::after').display }
    })
    const box = sheet.getBoundingClientRect()
    const closeBox = close.getBoundingClientRect()
    return {
      sheetBorder: border(sheet),
      headBorder: border(head),
      navBorder: border(nav),
      headShadow: cs(head).boxShadow,
      navShadow: cs(nav).boxShadow,
      headPseudo: pseudo(head),
      navPseudo: pseudo(nav),
      sheetBg: cs(sheet).backgroundColor,
      navBg: cs(nav).backgroundColor,
      navHeight: nav.getBoundingClientRect().height,
      sheetInnerHeight: sheet.clientHeight,
      title: document.querySelector('.sheet-head h2')?.textContent?.trim(),
      current: document.querySelector('.sheet-nav-item.is-current')?.textContent?.trim(),
      dialogName: sheet.getAttribute('aria-label'),
      closeAtRight: box.right - closeBox.right,
      closeAtTop: closeBox.top - box.top
    }
  })

  for (const [edge, width] of Object.entries(frame.sheetBorder)) {
    assert.equal(width, 0, `对话框的 ${edge} 边没有描边`)
  }
  assert.equal(frame.headBorder.bottom, 0, '标题下没有横线')
  assert.equal(frame.headBorder.top + frame.headBorder.left + frame.headBorder.right, 0, '标题只在底边可能画线')
  assert.equal(frame.navBorder.right, 0, '导航和内容之间没有竖线')
  assert.equal(frame.headShadow, 'none', '标题没有用阴影冒充分隔线')
  assert.equal(frame.navShadow, 'none', '导航没有用阴影冒充分隔线')
  for (const part of ['before', 'after']) {
    assert.equal(frame.headPseudo[part].content, 'none', `标题的 ${part} 伪元素不画线`)
    assert.equal(frame.navPseudo[part].content, 'none', `导航的 ${part} 伪元素不画线`)
  }
  assert.notEqual(frame.navBg, frame.sheetBg, '导航底色和内容区分开')
  assert.ok(Math.abs(frame.navHeight - frame.sheetInnerHeight) <= 1, '导航列从对话框顶到底')
  assert.equal(frame.title, '模型预设', '内容标题是当前分页的名字')
  assert.equal(frame.current, '模型预设', '导航选中项和标题一致')
  assert.equal(frame.dialogName, '设置', '对话框无障碍名字仍是设置')
  assert.ok(frame.closeAtRight >= 12 && frame.closeAtRight <= 20, '关闭按钮在右上角')
  assert.ok(frame.closeAtTop >= 10 && frame.closeAtTop <= 22, '关闭按钮在右上角')

  // c: every page, every visible row ends on the same right edge.
  for (const label of PAGES) {
    await openPage(page, label)
    await openFolds(page)
    const measured = await page.evaluate(() => {
      const visible = (el) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 1 && rect.height > 1
      }
      const rows = [...document.querySelectorAll('.sheet-page .set-row')].filter(visible)
      const rowEdges = rows
        .map((row) => {
          const control = row.querySelector(':scope > .set-control')
          if (!control) return null
          return {
            right: row.getBoundingClientRect().right,
            controlRight: control.getBoundingClientRect().right,
            text: row.querySelector('.set-label')?.textContent?.trim() ?? ''
          }
        })
        .filter(Boolean)
      const selects = [...document.querySelectorAll('.sheet-page .set-row .select')]
        .filter(visible)
        .map((el) => el.getBoundingClientRect().width)
      return { rowEdges, selects }
    })
    assert.ok(measured.rowEdges.length > 0, `${label} 有可量的设置行`)
    for (const edge of measured.rowEdges) {
      assert.ok(
        Math.abs(edge.controlRight - edge.right) <= 1,
        `${label}「${edge.text}」的控件右沿对齐行尾 (${edge.controlRight} vs ${edge.right})`
      )
    }
    if (measured.selects.length > 1) {
      const min = Math.min(...measured.selects)
      const max = Math.max(...measured.selects)
      assert.ok(max - min <= 1, `${label} 的下拉框同宽 (${min}–${max})`)
    }
  }

  // E class: a page keeps its own place, restored before its first paint.
  await openPage(page, '指令')
  const scrolled = await page.evaluate(() => {
    const scroller = document.querySelector('.sheet-scroll')
    scroller.scrollTop = 180
    return scroller.scrollTop
  })
  assert.ok(scrolled > 100, '指令页可以滚动')
  await openPage(page, '数据')
  await openPage(page, '指令')
  const restored = await page.evaluate(() => document.querySelector('.sheet-scroll').scrollTop)
  assert.ok(Math.abs(restored - scrolled) <= 1, `分页回到自己的滚动位置 (${restored} vs ${scrolled})`)
  await openPage(page, '阅读')

  // d: the selected plate has intermediate transform frames, and never scales.
  const control = page.locator('.seg-picks[aria-label="正文字体"]')
  const thumb = control.locator('.seg-thumb')
  const before = await thumb.evaluate((el) => getComputedStyle(el).transform)
  const sampling = page.evaluate(
    () =>
      new Promise((resolve) => {
        const plate = document.querySelector('.seg-picks[aria-label="正文字体"] .seg-thumb')
        const frames = []
        const until = performance.now() + 350
        const tick = () => {
          frames.push(getComputedStyle(plate).transform)
          if (performance.now() < until) requestAnimationFrame(tick)
          else resolve(frames)
        }
        requestAnimationFrame(tick)
      })
  )
  await control.locator('.seg-pick[data-value="wenkai"]').click()
  const frames = await sampling
  const after = await thumb.evaluate((el) => getComputedStyle(el).transform)

  const matrix = (value) => {
    const match = value.match(/^matrix(3d)?\((.+)\)$/)
    assert.ok(match, `transform 是矩阵：${value}`)
    return match[2].split(',').map(Number)
  }
  const start = matrix(before)
  const end = matrix(after)
  assert.notEqual(before, after, '选中底移到了新的一项')
  assert.equal(start[0], 1, '起点没有 scaleX')
  assert.equal(end[0], 1, '终点没有 scaleX')
  assert.equal(start[3], 1, '起点没有 scaleY')
  assert.equal(end[3], 1, '终点没有 scaleY')
  const between = []
  for (const value of frames) {
    const m = matrix(value)
    assert.equal(m[0], 1, '滑动途中没有 scaleX')
    assert.equal(m[3], 1, '滑动途中没有 scaleY')
    if (m[4] > 0.5 && m[4] < end[4] - 0.5) between.push(m[4])
  }
  assert.ok(between.length > 0, '采样到了选中底的中间位置')

  // Reduced motion: the same choice jumps instead of sliding.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const calmSampling = page.evaluate(
    () =>
      new Promise((resolve) => {
        const plate = document.querySelector('.seg-picks[aria-label="正文字体"] .seg-thumb')
        const frames = []
        const until = performance.now() + 200
        const tick = () => {
          frames.push(getComputedStyle(plate).transform)
          if (performance.now() < until) requestAnimationFrame(tick)
          else resolve(frames)
        }
        requestAnimationFrame(tick)
      })
  )
  await control.locator('.seg-pick[data-value="serif"]').click()
  const calmFrames = await calmSampling
  assert.ok(new Set(calmFrames).size <= 2, '减少动态效果时选中底直接到位')

  const navTitle = await page.locator('.sheet-head h2').innerText()
  assert.equal(navTitle.trim(), '阅读', '分页标题跟着切换')
})
