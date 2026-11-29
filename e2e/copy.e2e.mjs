import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, copyWith, launchApp, waitForIdle } from './harness.mjs'

/**
 * Copying a rendered answer must give the TeX, not KaTeX's own DOM text.
 *
 * The read is done from the clipboard, not from the DOM: what a paste into
 * another editor gets is the only thing that matters, and `text/plain` is the
 * half every editor reads.
 */

const ANSWER = [
  '先看特征值：$\\lambda_i$ 与迹的关系是',
  '',
  '$$ \\operatorname{tr}(A) = \\sum_i \\lambda_i $$',
  '',
  '所以对角化之后一切都清楚了。'
].join('\n')

test('复制含公式的回答，剪贴板里是 $…$ 与 $$…$$ 的 TeX', async (t) => {
  const app = await launchApp({
    label: 'copy-math',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-math', title: '公式测试' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '讲讲迹')
    await waitForIdle(page)

    // The copy action on the answer itself: the whole reply as markdown.
    const text = await copyWith(app, page, () =>
      page.locator('.msg-reply .msg-act[aria-label="复制"]').first().click()
    )
    assert.match(text, /\$\\lambda_i\$/, `行内公式保留 $…$：${JSON.stringify(text.slice(0, 120))}`)
    assert.match(text, /\$\$[^$]*\\operatorname\{tr\}[^$]*\$\$/, '行间公式保留 $$…$$')

    // And a selection copied the way a reader does it (⌘C over prose) keeps the
    // formulas whole even when the drag only touches part of them.
    const prose = page.locator('.msg-reply .prose').first()
    const inline = prose.locator('.katex').first()
    const box = await inline.boundingBox()
    assert.ok(box, '行内公式已渲染')
    await page.mouse.move(box.x + 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    const partial = await copyWith(app, page, () => page.keyboard.press('Meta+c'))
    assert.match(partial, /\\lambda_i/, `半截选中也要带完整公式：${JSON.stringify(partial)}`)
    assert.doesNotMatch(partial, /𝜆|λi/, '不是 KaTeX 渲染出的字符')
  } catch (error) {
    console.log(await app.screenshot('copy-math-fail'))
    throw error
  }
})
