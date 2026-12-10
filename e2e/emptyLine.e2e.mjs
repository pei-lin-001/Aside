/**
 * The line above an empty composer, and the first question leaving the box.
 *
 *   ASIDE_E2E_OUT=out-e2e-empty node --test e2e/emptyLine.e2e.mjs
 *
 * What is checked, and against what: the sentence is a real timer in a real
 * renderer (sampled by the wall clock, not by frame count), the geometry is
 * measured against the composer's own frame, and the flight of the first
 * question is read off the bubble's computed transform while it runs.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { launchApp, settled } from './harness.mjs'

const LINES = ['今天想弄懂什么？', '卡在哪一行了？', '从哪个问题开始？', '读到哪儿了？', '有什么还没想通？']
const COMPOSER = '.composer-page textarea.composer-input'

/** Lengths of `.empty-line-text` sampled by the wall clock. */
function sampleLengths(page, ms, step = 80) {
  return page.evaluate(
    async ([duration, gap]) => {
      const out = []
      const end = performance.now() + duration
      while (performance.now() < end) {
        const el = document.querySelector('.empty-line-text')
        out.push(el ? el.textContent.length : -1)
        await new Promise((resolve) => setTimeout(resolve, gap))
      }
      return out
    },
    [ms, step]
  )
}

async function boot(label, extra) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'empty-a', title: '甲' }))
      if (extra) await extra({ userData, fake })
    }
  })
  const page = app.page
  await page.waitForSelector('.composer-page', { timeout: 20000 })
  await settled(page)
  return app
}

test('空对话里的句子自己打字，输入框里打字也不打断它', { timeout: 90_000 }, async (t) => {
  const app = await boot('empty-line')
  t.after(() => app.close())
  const page = app.page
  try {
    app.fake.default({ text: '收到。', chunks: 2, delay: 0 })
    await page.waitForSelector('.empty-line', { timeout: 10000 })

    // a. It appears and grows, one character at a time.
    const typed = await sampleLengths(page, 1400)
    assert.ok(typed.includes(-1) === false, '句子在采样期间一直在')
    assert.ok(Math.max(...typed) >= 3, `句子应该打出来：${typed.join(',')}`)
    assert.ok(new Set(typed).size >= 3, `文字长度应该增长：${typed.join(',')}`)

    // b. Typing in the box neither pauses nor restarts it. The sentence is
    // sampled across a whole cycle (typing, hold, erase, gap), so a paused line
    // would sit on one length for the whole window.
    const box = page.locator(COMPOSER)
    await box.click()
    await page.keyboard.type('我的问题')
    assert.equal(await box.inputValue(), '我的问题')
    const during = await page.evaluate(async () => {
      const out = []
      const end = performance.now() + 5200
      while (performance.now() < end) {
        const el = document.querySelector('.empty-line-text')
        out.push(el ? el.textContent : null)
        await new Promise((resolve) => setTimeout(resolve, 80))
      }
      return out
    })
    assert.ok(during.every((text) => text !== null), '输入文字时句子不应该消失')
    assert.ok(
      new Set(during).size >= 3,
      `输入框中打字后句子应该继续变化：${during.slice(0, 40).map((s) => s.length).join(',')}`
    )

    // c. Geometry against the composer's own frame: 4px in, 20px above.
    const geometry = await page.evaluate(() => {
      const line = document.querySelector('.empty-line').getBoundingClientRect()
      const box = document.querySelector('.composer-box').getBoundingClientRect()
      return { left: line.left - box.left, above: box.top - line.bottom, box: [box.left, box.top] }
    })
    assert.ok(Math.abs(geometry.left - 4) <= 1, `左边缘内缩 ${geometry.left}px`)
    assert.ok(Math.abs(geometry.above - 20) <= 2, `底边在输入框上方 ${geometry.above}px`)

    // f. The foot of the window is the page's own paper, not a band of chrome.
    const foot = await page.evaluate(() => {
      const painted = (el) => {
        for (let node = el; node; node = node.parentElement) {
          const bg = getComputedStyle(node).backgroundColor
          if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg
        }
        return null
      }
      const area = document.querySelector('.page').getBoundingClientRect()
      const rows = []
      for (const offset of [1, 2, 3, 4]) {
        for (const share of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const x = area.left + area.width * share
          const y = window.innerHeight - offset
          const el = document.elementFromPoint(x, y)
          rows.push({
            y,
            x: Math.round(x),
            hit: el?.className?.toString() ?? null,
            inside: Boolean(el && el.closest('.page')),
            bg: el ? painted(el) : null
          })
        }
      }
      return { rows, page: getComputedStyle(document.body).backgroundColor }
    })
    for (const row of foot.rows) {
      assert.ok(row.inside, `窗口底部 (${row.x}, ${row.y}) 不该命中栏外的东西：${row.hit}`)
      assert.equal(row.bg, foot.page, `窗口底部 (${row.x}, ${row.y}) 应是页面底色：${row.hit}`)
    }

    // d. Send: the line leaves as a ghost, and the question flies from the
    // words' place to its bubble.
    await page.evaluate(() => {
      window.__flight = []
      window.__flightDone = false
      const start = performance.now()
      const tick = () => {
        const bubble = document.querySelector('.msg-ask .ask-text')
        if (bubble)
          window.__flight.push([Math.round(performance.now() - start), getComputedStyle(bubble).transform])
        if (performance.now() - start < 700) setTimeout(tick, 16)
        else window.__flightDone = true
      }
      tick()
    })
    // The words are already in the box from (b).
    await box.press('Enter')
    await page.waitForFunction(() => window.__flightDone === true, undefined, { timeout: 5000 })
    const flight = await page.evaluate(() => window.__flight)
    assert.ok(flight.length > 0, '问题气泡应该挂上')
    const moving = flight.filter(([, transform]) => transform !== 'none')
    assert.ok(moving.length > 0, `气泡应该从输入框飞过去：${JSON.stringify(flight.slice(0, 6))}`)
    assert.match(moving[0][1], /matrix\(1, 0, 0, 1, -?\d/)
    const last = flight.at(-1)[1]
    assert.ok(
      last === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(last),
      `飞行结束后气泡应落在原位：${last}`
    )

    // The ghost of the line goes in one breath, and its node is gone after it.
    await page.waitForFunction(
      () => {
        const line = document.querySelector('.empty-line')
        return !line || getComputedStyle(line).opacity !== '1'
      },
      undefined,
      { timeout: 400 }
    )
    await page.waitForSelector('.empty-line', { state: 'detached', timeout: 400 })

    // The bubble is where a message belongs: in the column, above the composer.
    const placed = await page.evaluate(() => {
      const bubble = document.querySelector('.msg-ask .ask-text').getBoundingClientRect()
      const area = document.querySelector('.page').getBoundingClientRect()
      return { top: bubble.top, bottom: bubble.bottom, left: bubble.left, right: bubble.right, area: [area.left, area.right, area.top, area.bottom] }
    })
    assert.ok(placed.top > placed.area[2] && placed.top < placed.area[3], '气泡在页面里')
    assert.ok(placed.right <= placed.area[1] && placed.left >= placed.area[0], '气泡在列里')
  } catch (error) {
    console.log(await app.screenshot('empty-line-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('减少动态效果下整句出现，没有光标', { timeout: 60_000 }, async (t) => {
  const app = await boot('empty-line-reduced')
  t.after(() => app.close())
  const page = app.page
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForSelector('.empty-line', { timeout: 10000 })
    // The preference is live: the line becomes a whole sentence the moment it
    // lands, and this waits for that, not for a fixed sleep.
    await page.waitForFunction(
      (lines) => {
        const text = document.querySelector('.empty-line-text')?.textContent ?? ''
        return lines.includes(text) && !document.querySelector('.empty-line-caret')
      },
      LINES,
      { timeout: 5000 }
    )
    const samples = await page.evaluate(async () => {
      const out = []
      for (let i = 0; i < 5; i++) {
        const text = document.querySelector('.empty-line-text')?.textContent ?? null
        const caret = Boolean(document.querySelector('.empty-line-caret'))
        out.push({ text, caret })
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      return out
    })
    for (const sample of samples) {
      assert.ok(LINES.includes(sample.text), `任何时刻都应是整句：${JSON.stringify(sample)}`)
      assert.equal(sample.caret, false)
    }
  } catch (error) {
    console.log(await app.screenshot('empty-line-reduced-fail'))
    throw error
  }
})
