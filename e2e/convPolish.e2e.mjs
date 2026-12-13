import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, settled, switchTo, waitForIdle } from './harness.mjs'

/**
 * The conversation-area polish batch: a code block's cut edge and 换行, the
 * caret of an answer still arriving, the retry row, a failed answer's actions,
 * carrying a stopped answer on, the jump rail's marks, and the hover-only action
 * row. Each one is observed where the reader meets it, not through the store.
 */

const LONG = 'def scaled_dot_product_attention(q, k, v, mask=None, dropout=None, temperature=1.0):\n    scores = torch.matmul(q, k.transpose(-2, -1)) / math.sqrt(q.size(-1))\n    return scores'

const CODE = `## 代码\n\n\`\`\`python\n${LONG}\n\`\`\`\n\n结尾一段。`

async function boot(t, label, seedExtra) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-code', title: '代码块' }))
      await writeSession(userData, makeSession({ id: 'conv-err', title: '出错对话' }))
      await writeSession(userData, makeSession({ id: 'conv-two', title: '两轮对话' }))
      await seedExtra?.({ userData, fake })
      return undefined
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900))
  await page.waitForTimeout(250)
  return { app, page }
}

/** Sends from the page's own composer. */
async function send(page, text) {
  const box = page.locator('.page .composer-page textarea')
  await box.fill(text)
  await box.press('Enter')
}

test('长代码行有右缘渐隐，滚到尽头渐隐消失；换行后不再横向溢出', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-code')
  try {
    await switchTo(page, 'conv-code')
    app.fake.default({ text: CODE, chunks: 6, delay: 0 })
    await send(page, '给一段代码')
    await waitForIdle(page)
    await settled(page)

    const before = await page.evaluate(() => {
      const code = document.querySelector('.msg-reply .code')
      const body = code?.querySelector('.code-body')
      const after = code ? getComputedStyle(code, '::after') : null
      return {
        wrapped: code?.getAttribute('data-wrap') ?? null,
        end: code?.getAttribute('data-end') ?? null,
        fade: after?.backgroundImage ?? '',
        overflow: body ? body.scrollWidth - body.clientWidth : 0
      }
    })
    assert.equal(before.wrapped, null, '默认不换行')
    assert.ok(before.overflow > 0, '这段代码比块宽，必须真的溢出')
    assert.match(before.fade, /gradient/, '右缘要有渐隐')
    assert.equal(before.end, null, '还没滚到尽头，渐隐在')

    // Scrolling to the end of the line withdraws the fade.
    await page.evaluate(() => {
      const body = document.querySelector('.msg-reply .code .code-body')
      body.scrollLeft = body.scrollWidth
    })
    await page.waitForTimeout(200)
    assert.equal(
      await page.evaluate(() => document.querySelector('.msg-reply .code')?.getAttribute('data-end')),
      'true',
      '滚到尽头后渐隐消失'
    )

    // 换行 turns the long line into wrapped lines and is remembered.
    await page.locator('.msg-reply .code .code-wrap').first().click()
    await page.waitForTimeout(300)
    const wrapped = await page.evaluate(() => {
      const code = document.querySelector('.msg-reply .code')
      const body = code?.querySelector('.code-body')
      return {
        wrap: code?.getAttribute('data-wrap'),
        pressed: code?.querySelector('.code-wrap')?.getAttribute('aria-pressed'),
        overflow: body ? body.scrollWidth - body.clientWidth : 0,
        fade: getComputedStyle(code, '::after').backgroundImage
      }
    })
    assert.equal(wrapped.wrap, 'true')
    assert.equal(wrapped.pressed, 'true')
    assert.ok(wrapped.overflow <= 1, `换行后不该再横向溢出（溢出 ${wrapped.overflow}）`)
    assert.equal(wrapped.fade, 'none', '换行后没有切边，也就没有渐隐')

    // The settings file is written a debounce after the press.
    let saved
    for (let attempt = 0; attempt < 30; attempt += 1) {
      saved = JSON.parse(await readFile(join(app.userData, 'settings.json'), 'utf8'))
      if (saved.preferences?.codeWrap === true) break
      await page.waitForTimeout(100)
    }
    assert.equal(saved.preferences?.codeWrap, true, '换行记在偏好里')
  } catch (error) {
    console.log(await app.screenshot('conv-code-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('生成中的光标画在回答末尾：2px 宽、一行高', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-caret')
  try {
    await switchTo(page, 'conv-two')
    app.fake.default({ text: '这句话会慢慢地流出来。'.repeat(30), chunks: 40, delay: 400 })
    await send(page, '慢慢写')
    await page.waitForFunction(() => document.querySelectorAll('.caret').length > 0, undefined, {
      timeout: 15000
    })
    await page.waitForTimeout(600)
    const caret = await page.evaluate(() => {
      const el = document.querySelector('.caret')
      const box = el?.getBoundingClientRect()
      const prose = el?.closest('.prose')
      return {
        box: box ? { width: box.width, height: box.height } : null,
        inProse: Boolean(prose),
        lineHeight: el ? parseFloat(getComputedStyle(el).height) : 0,
        bodyLine: prose ? parseFloat(getComputedStyle(prose).lineHeight) : 0,
        animation: el ? getComputedStyle(el).animationName : ''
      }
    })
    console.log(await app.screenshot('caret-live'))
    assert.ok(caret.box, '光标要有真实的盒子')
    assert.ok(caret.box.width >= 1.5 && caret.box.width <= 2.5, `宽 2px（读到 ${caret.box.width}）`)
    assert.ok(
      Math.abs(caret.box.height - caret.bodyLine) < 1.5,
      `高一行（读到 ${caret.box.height}，行高 ${caret.bodyLine}）`
    )
    assert.equal(caret.inProse, true, '光标接在回答末尾，不另起一行')
    assert.equal(caret.animation, 'blink')
    await page.locator('.send-stop').click()
  } catch (error) {
    console.log(await app.screenshot('conv-caret-fail'))
    throw error
  }
})

test('失败的回答没有开分支；重试行先写原因，详情第一次失败就能看', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-error')
  try {
    await switchTo(page, 'conv-err')
    app.fake.default({ error: { status: 500, body: '{"error":{"message":"上游模型不可用"}}' } })
    await send(page, '这个问题会失败')
    await page.waitForSelector('.msg-error', { timeout: 30000 })
    const failed = await page.evaluate(() => ({
      fork: document.querySelectorAll('.msg-reply .fork-glyph').length,
      detail: Boolean(document.querySelector('.msg-error .error-detail-toggle')),
      error: document.querySelector('.msg-error')?.textContent ?? ''
    }))
    assert.equal(failed.fork, 0, '失败的回答不该给出开分支')
    assert.equal(failed.detail, true, '第一次失败就有详情')
    assert.ok(failed.error.length > 0)

    // The retry of a failure keeps the reason on the row, and the row reads as a
    // sentence: no chevron, no pulse dot.
    await page.locator('.msg-reply .msg-act[aria-label="重试"]').click()
    await page.waitForFunction(
      () => Boolean(document.querySelector('.process-live')),
      undefined,
      { timeout: 15000 }
    )
    const row = await page.evaluate(() => {
      const live = document.querySelector('.process-live')
      return {
        text: live?.textContent ?? '',
        dot: live?.querySelectorAll('.process-dot').length ?? 0,
        chevron: document.querySelectorAll('.process-toggle .process-chevron').length,
        detail: Boolean(document.querySelector('.msg-error .error-detail-toggle'))
      }
    })
    console.log(await app.screenshot('retry-row'))
    assert.match(row.text, /重试 1\/2/, `重试行写着第几次（读到「${row.text}」）`)
    assert.ok(row.text.replace(/重试 .*/, '').trim().length > 0, '重试前面有原因')
    assert.equal(row.dot, 0, '重试行没有脉冲点')
    assert.equal(row.chevron, 0, '重试行没有折叠箭头')
    assert.equal(row.detail, true, '重试期间详情仍然可看')
  } catch (error) {
    console.log(await app.screenshot('conv-error-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('停止后继续：同一条回答接着往下写，不新开一轮也不新开版本', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-continue')
  try {
    await switchTo(page, 'conv-two')
    // Unique characters, so "was this tail written twice" is a real question.
    const unique = Array.from({ length: 120 }, (_, index) =>
      String.fromCharCode(0x4e00 + index)
    ).join('')
    app.fake.default({ text: unique, chunks: 40, delay: 200 })
    await send(page, '写一段长的')
    await page.waitForFunction(() => document.querySelectorAll('.caret').length > 0, undefined, {
      timeout: 15000
    })
    // Long enough that the stopped text is more than the ten characters the
    // repeat check looks at.
    await page.waitForTimeout(1800)
    await page.locator('.send-stop').click()
    await page.waitForFunction(() => !document.querySelector('.caret'), undefined, { timeout: 10000 })
    const stopped = await page.evaluate(() => ({
      replies: document.querySelectorAll('.msg-reply').length,
      text: document.querySelector('.msg-reply .prose')?.textContent ?? '',
      cont: document.querySelectorAll('.msg-act[aria-label="继续"]').length
    }))
    assert.equal(stopped.cont, 1, '停止的回答有继续')
    assert.ok(stopped.text.length > 0)

    // The model repeats the last ten characters before carrying on: the run
    // drops the repeated opening instead of showing those words twice.
    const tail = stopped.text.trim().slice(-10)
    app.fake.default({ text: `${tail}接着写完的第二段。`, chunks: 4, delay: 0 })
    await page.locator('.msg-act[aria-label="继续"]').click()
    await waitForIdle(page)
    await page.waitForTimeout(400)
    const after = await page.evaluate(() => ({
      replies: document.querySelectorAll('.msg-reply').length,
      text: document.querySelector('.msg-reply .prose')?.textContent ?? '',
      versions: document.querySelectorAll('.version-switch').length,
      rounds: document.querySelectorAll('.msg-ask').length
    }))
    const wire = app.fake.turns().at(-1).body.messages
    console.log(await app.screenshot('continued'))
    assert.equal(after.replies, 1, '还是一条回答')
    assert.equal(after.rounds, 1, '还是一轮')
    assert.equal(after.versions, 0, '继续不产生版本')
    assert.ok(after.text.startsWith(stopped.text.trim().slice(0, 12)), '原有文字留在原处')
    assert.match(after.text, /接着写完的第二段/, '新文字接在后面')
    // The repeated opening is dropped (unit-tested in tests/continuation.test.mjs;
    // here only that the words are not shown twice in a row).
    assert.ok(
      !after.text.includes(tail + tail),
      `重复的开头没有原样出现两次（「${tail}」）`
    )
    // The request ends with the words already written, then a user turn that
    // asks for the rest: a trailing assistant message is not a continuation for
    // any of the supported protocols (see shared/continuation.ts).
    assert.equal(wire.at(-2).role, 'assistant', '已写的部分作为模型的上一轮')
    assert.ok(wire.at(-2).content.length > 0)
    assert.equal(wire.at(-1).role, 'user', '续写指令是请求的最后一条')
    assert.match(wire.at(-1).content, /接着写/)
    assert.ok(!after.text.includes('上一条回答被读者中途停下了'), '续写指令不上界面')
  } catch (error) {
    console.log(await app.screenshot('conv-continue-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('跳转轨按轮画刻度：靠得太近的合成一个，间距不小于 3px，当前轮高亮', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-rail', async ({ userData }) => {
    const nodes = {}
    const nodeIds = []
    // Forty rounds, the last eight of them short enough to crowd at the foot of
    // the thread: a rail that draws one dash per round stops being a map.
    for (let index = 0; index < 200; index += 1) {
      const tail = index >= 190
      nodes[`q${index}`] = {
        id: `q${index}`,
        role: 'user',
        content: `第 ${index + 1} 问`,
        createdAt: index * 10
      }
      nodes[`a${index}`] = {
        id: `a${index}`,
        role: 'assistant',
        content: tail ? '短答。' : '一条回答。',
        createdAt: index * 10 + 1
      }
      nodeIds.push(`q${index}`, `a${index}`)
    }
    await writeSession(
      userData,
      makeSession({ id: 'conv-long', title: '四十轮', nodes, nodeIds })
    )
  })
  try {
    await switchTo(page, 'conv-long')
    await page.waitForSelector('.jump-tick', { timeout: 10000 })
    const rail = await page.evaluate(() => {
      const ticks = [...document.querySelectorAll('.jump-tick')]
      const tops = ticks.map((tick) => Math.round(tick.getBoundingClientRect().top))
      return {
        count: ticks.length,
        rounds: document.querySelectorAll('.msg-ask').length,
        active: ticks.findIndex((tick) => tick.classList.contains('is-active')),
        gap: tops.slice(1).map((top, index) => top - tops[index])
      }
    })
    console.log(await app.screenshot('rail-long'))
    assert.equal(rail.rounds, 200)
    assert.ok(rail.count > 1 && rail.count <= rail.rounds, `一轮最多一个刻度（${rail.count} 个 / ${rail.rounds} 轮）`)
    assert.ok(
      rail.gap.every((gap) => gap >= 3),
      `相邻刻度至少 3px（最短 ${Math.min(...rail.gap)}）`
    )
    assert.ok(rail.active >= 0, '当前轮有一个刻度')

    // Hovering a mark names the round it stands for.
    await page.locator('.jump-tick').last().hover()
    await page.waitForSelector('.jump-card', { timeout: 4000 })
    const card = await page.locator('.jump-card').innerText()
    assert.match(card, /第 \d+ 问/, `卡片写着这一轮的问题（读到「${card}」）`)
  } catch (error) {
    console.log(await app.screenshot('conv-rail-fail'))
    throw error
  }
})

test('操作行只在悬停或焦点所在的那一条回答上出现，最后一条常显', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-acts', async ({ userData }) => {
    const nodes = {
      q1: { id: 'q1', role: 'user', content: '第一问', createdAt: 1 },
      a1: { id: 'a1', role: 'assistant', content: '第一答', createdAt: 2 },
      q2: { id: 'q2', role: 'user', content: '第二问', createdAt: 3 },
      a2: { id: 'a2', role: 'assistant', content: '第二答', createdAt: 4 }
    }
    await writeSession(
      userData,
      makeSession({ id: 'conv-two', title: '两轮对话', nodes, nodeIds: ['q1', 'a1', 'q2', 'a2'] })
    )
  })
  try {
    await switchTo(page, 'conv-two')
    await settled(page)
    const rest = await page.evaluate(() =>
      [...document.querySelectorAll('.msg-reply')].map((reply) => ({
        tail: reply.classList.contains('msg-tail'),
        opacity: getComputedStyle(reply.querySelector('.msg-acts > *')).opacity
      }))
    )
    assert.deepEqual(
      rest.map((reply) => reply.opacity),
      ['0', '1'],
      '早先那条安静，最后一条常显'
    )
    await page.locator('.msg-reply').first().hover()
    await page.waitForTimeout(250)
    assert.equal(
      await page.evaluate(() =>
        getComputedStyle(document.querySelector('.msg-reply .msg-acts > *')).opacity
      ),
      '1',
      '悬停到哪一条，哪一条的操作行出现'
    )
    console.log(await app.screenshot('acts-hover'))
  } catch (error) {
    console.log(await app.screenshot('conv-acts-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('新开的空分支在继承条下显示锚定的那句回答', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'conv-anchor', async ({ userData }) => {
    const nodes = {
      q1: { id: 'q1', role: 'user', content: '第一问', createdAt: 1 },
      a1: {
        id: 'a1',
        role: 'assistant',
        content: '这条回答会被分支锚定，读者要从这一行认出它。',
        createdAt: 2
      }
    }
    await writeSession(
      userData,
      makeSession({ id: 'conv-two', title: '两轮对话', nodes, nodeIds: ['q1', 'a1'] })
    )
  })
  try {
    await switchTo(page, 'conv-two')
    await settled(page)
    await page.locator('.msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .branch-anchor', { timeout: 8000 })
    const anchor = await page.evaluate(() => {
      const el = document.querySelector('.margin .branch-anchor')
      const box = el.getBoundingClientRect()
      const size = parseFloat(getComputedStyle(el).fontSize)
      return {
        text: el.textContent ?? '',
        lines: Math.round(box.height / (size * 1.62)),
        border: getComputedStyle(el).borderLeftColor
      }
    })
    console.log(await app.screenshot('branch-anchor'))
    assert.match(anchor.text, /这条回答会被分支锚定/)
    assert.equal(anchor.lines, 1, '一行')
    assert.notEqual(anchor.border, 'rgba(0, 0, 0, 0)', '与引文同一条竖线')
  } catch (error) {
    console.log(await app.screenshot('conv-anchor-fail'))
    throw error
  }
})
