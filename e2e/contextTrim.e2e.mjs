import assert from 'node:assert/strict'
import test from 'node:test'

import { promptReserve } from '../src/renderer/src/session.ts'
import {
  makeProjectFolder,
  makeSession,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, launchApp, waitForIdle } from './harness.mjs'

/**
 * The context window drops the oldest messages without saying so. The divider
 * is the only place the reader can see the cut, and it must name the message
 * the next request actually starts at: a count that does not match the wire is
 * worse than no count at all.
 */

/** Long enough that a handful of nodes overflow a small budget. */
const FILLER =
  '这一段用来占掉上下文预算，句子写得足够长，但意思并不重要，只是为了让裁剪真的发生。' +
  '再补一句，免得一段太短，预算还没碰到就已经到了最后一条问话。'

function history() {
  const nodes = {}
  const nodeIds = []
  for (let round = 0; round < 6; round++) {
    const userId = `u${round}`
    const answerId = `a${round}`
    nodes[userId] = { id: userId, role: 'user', content: `第 ${round} 个问题。${FILLER}`, createdAt: round * 2 + 1 }
    nodes[answerId] = { id: answerId, role: 'assistant', content: `第 ${round} 个回答。${FILLER}`, createdAt: round * 2 + 2 }
    nodeIds.push(userId, answerId)
  }
  return { nodes, nodeIds }
}

const { nodes, nodeIds } = history()

test('预算裁剪：分隔条报出真实条数，下一次请求从它指的那条开始，去掉预算后消失', { timeout: 90_000 }, async (t) => {
  let reserved = 0
  const app = await launchApp({
    label: 'context-trim',
    seed: async ({ userData, fake }) => {
      const root = await makeProjectFolder('trim')
      await writeProject(userData, { id: 'p-trim', name: '裁剪项目', root, createdAt: 1 })
      const settings = settingsFor({ baseURL: fake.baseURL })
      // The prompt is charged before the messages, so the budget has to sit on
      // top of it or nothing would ever be trimmed.
      reserved = promptReserve({ root })
      settings.presets[0].contextLimit = reserved + 400
      await writeSettings(userData, settings)
      await writeSession(
        userData,
        makeSession({
          id: 'conv-trim',
          title: '预算裁剪',
          projectId: 'p-trim',
          nodes,
          nodeIds
        })
      )
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-item[data-session-id="conv-trim"] .rail-open').click()
    await page.waitForSelector('.thread-page .msg', { timeout: 10000 })

    const divider = page.locator('.thread-trim')
    await divider.waitFor({ timeout: 5000 })
    const label = (await divider.textContent())?.trim() ?? ''
    const match = label.match(/^以上 (\d+) 条未带入$/)
    assert.ok(match, `分隔条的标签只有数据：${label}`)
    const dropped = Number(match[1])
    assert.ok(dropped > 0 && dropped < nodeIds.length, `裁剪条数应在中间：${dropped}`)

    // The count is the number of messages actually missing above the divider.
    const above = await page.$eval('.thread-page .thread-in', (content) => {
      let count = 0
      for (const child of content.children) {
        if (child.classList.contains('thread-trim')) return count
        if (child.matches('[data-node-id]')) count++
      }
      return -1
    })
    assert.equal(above, dropped)

    const firstKept = await page.$eval('.thread-page .thread-trim + [data-node-id]', (element) => element.dataset.nodeId)
    assert.ok(firstKept && nodes[firstKept], '分隔条紧挨着仍然发送的第一条')

    // The next turn on the wire starts at that same message.
    app.fake.plan({ text: '收到。', chunks: 1 })
    await ask(page, '现在问一句。')
    await waitForIdle(page)
    const turn = app.fake.turns().at(-1)
    assert.ok(turn, '有一次真实回合')
    const sent = turn.body.messages
    assert.equal(sent[0].role, 'system')
    assert.equal(sent[1].role, 'user')
    assert.equal(sent[1].content, nodes[firstKept].content)
    // And the system prompt is not counted as a message above the divider.
    assert.ok(sent.length <= nodeIds.length)

    // Removing the budget removes the divider: nothing is dropped any more.
    await page.locator('.rail-foot .ghost').click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.locator('.sheet-nav-item', { hasText: '模型预设' }).click()
    // The preset's fields live inside its fold; open the one the main column uses.
    await page.locator('.fold-head', { hasText: '主思考' }).click()
    const field = page.locator('input[aria-label="主思考 的上下文上限（token）"]')
    await field.waitFor({ timeout: 5000 })
    await field.fill('')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.thread-trim'), undefined, {
      timeout: 5000
    })
  } catch (error) {
    console.log(await app.screenshot('context-trim-fail'))
    throw error
  }
})
