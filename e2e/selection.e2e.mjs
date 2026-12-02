import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, gone, launchApp, pressElsewhere, waitForIdle } from './harness.mjs'

/**
 * The chip that offers 分支 over a selected passage. The user saw it linger
 * depending on how fast the next press came: a press that does not collapse a
 * selection (a button, a `user-select: none` row) used to leave the chip up,
 * because the old code decided on mouseup and a live selection was all it
 * looked for. The scenarios below pin down both timings.
 */

const ANSWER = [
  '矩阵的迹等于特征值之和。',
  '',
  '把 $A$ 对角化之后，$\\operatorname{tr}(A) = \\sum_i \\lambda_i$ 就一目了然了。',
  '',
  '第二段用来保证选中的是一段完整的正文。'
].join('\n')

async function seedAnswer(userData, fake) {
  await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
  await writeSession(userData, makeSession({ id: 'conv-sel', title: '选择测试' }))
}

/** Drags across the first paragraph of the newest reply. */
async function selectInReply(page) {
  const paragraph = page.locator('.msg-reply .prose p').first()
  const box = await paragraph.boundingBox()
  assert.ok(box, '回复的第一段有盒子')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 4, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 10 })
  await page.mouse.up()
}

test('选择后立刻在别处按下：chip 几个帧内消失', async (t) => {
  const app = await launchApp({ label: 'chip-fast', seed: ({ userData, fake }) => seedAnswer(userData, fake) })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '看看这段')
    await waitForIdle(page)

    await selectInReply(page)
    // The chip is there for a selection; that part is not in question.
    await page.waitForSelector('.fork-pick', { timeout: 3000 })
    // Press elsewhere with no pause at all.
    await pressElsewhere(page)
    // The chip leaves into the passage instead of vanishing between two frames:
    // what the press promises is that it is on its way out at once, and gone
    // shortly after — not that the node disappears in the same tick.
    await gone(page, '.fork-pick')
    assert.equal(await page.locator('.fork-pick').count(), 0, '按下之后 chip 退场')
    await page.waitForTimeout(600) // time-is-the-subject: 断言的是「过一会儿也不会回来」，等多久就是被测的事
    assert.equal(await page.locator('.fork-pick').count(), 0, '等一会儿也不会回来')
  } catch (error) {
    console.log(await app.screenshot('chip-fast-fail'))
    throw error
  }
})

test('选择后停 500ms 再在别处按下：chip 同样消失', async (t) => {
  const app = await launchApp({ label: 'chip-slow', seed: ({ userData, fake }) => seedAnswer(userData, fake) })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '看看这段')
    await waitForIdle(page)

    await selectInReply(page)
    await page.waitForSelector('.fork-pick', { timeout: 3000 })
    await page.waitForTimeout(500) // time-is-the-subject: 场景就是「选中后停一会儿再按下」，这段间隔本身是被测的
    assert.equal(await page.locator('.fork-pick').count(), 1, '停住时 chip 仍在')
    await pressElsewhere(page)
    await gone(page, '.fork-pick')
    assert.equal(await page.locator('.fork-pick').count(), 0, '按下之后 chip 退场')
    await page.waitForTimeout(600) // time-is-the-subject: 同上，等一会儿确认它不回来
    assert.equal(await page.locator('.fork-pick').count(), 0)
  } catch (error) {
    console.log(await app.screenshot('chip-slow-fail'))
    throw error
  }
})

test('点击 chip：右侧打开一条分支', async (t) => {
  const app = await launchApp({ label: 'chip-click', seed: ({ userData, fake }) => seedAnswer(userData, fake) })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '看看这段')
    await waitForIdle(page)

    await selectInReply(page)
    const chip = page.locator('.fork-pick')
    await chip.waitFor({ timeout: 3000 })
    await chip.click()

    // An aside opened: the right column is on screen and carries the quote.
    await page.waitForSelector('.margin .branch-quote', { timeout: 5000 })
    const quote = await page.locator('.margin .branch-quote').innerText()
    assert.match(quote, /矩阵的迹/, '分支带着选中的那段话')
    // Used, so it leaves: the node outlives the click by one exit.
    await gone(page, '.fork-pick')
    assert.equal(await page.locator('.fork-pick').count(), 0, 'chip 用过就没了')
    // The aside has a composer of its own to continue the question in.
    assert.equal(await page.locator('.margin .composer-margin textarea.composer-input').count(), 1)
  } catch (error) {
    console.log(await app.screenshot('chip-click-fail'))
    throw error
  }
})
