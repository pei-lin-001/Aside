import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, waitForIdle } from './harness.mjs'

/**
 * The model reads a branch because it decided to, not because the app pasted
 * the branches in: a conversation with two asides answers a question in the main
 * column after calling `branches`, and what it gets back is the branch's own
 * text. The tool is sent to every thread and every conversation — the list is
 * part of the cached prefix — so a conversation without a project has it too.
 */

const node = (id, role, content, createdAt = Date.now()) => ({ id, role, content, createdAt })

function seededSession() {
  return makeSession({
    id: 'br-1',
    title: '分支阅读',
    nodes: {
      u1: node('u1', 'user', '为什么梯度下降会震荡？', 1000),
      a1: node('a1', 'assistant', '因为步长太大会跨过谷底。', 2000),
      b1: node('b1', 'user', '为什么跨过谷底就会震荡？', 3000),
      b2: node('b2', 'assistant', '因为下一次的梯度又把参数推回去。', 4000),
      c1: node('c1', 'user', '那学习率怎么选？', 5000),
      c2: node('c2', 'assistant', '先试 1e-3，再按损失曲线调。', 6000)
    },
    threadId: 'th-main',
    nodeIds: ['u1', 'a1'],
    threads: {
      'th-main': { id: 'th-main', parentThreadId: null, nodeIds: ['u1', 'a1'], createdAt: 1000 },
      'th-branch-a': {
        id: 'th-branch-a',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: 'a1' },
        quote: '因为步长太大会跨过谷底。',
        nodeIds: ['b1', 'b2'],
        createdAt: 2500
      },
      'th-branch-b': {
        id: 'th-branch-b',
        parentThreadId: 'th-main',
        anchor: { kind: 'node', nodeId: 'a1' },
        nodeIds: ['c1', 'c2'],
        createdAt: 4500
      }
    }
  })
}

async function boot(t) {
  const app = await launchApp({
    label: 'branch-read',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, seededSession())
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** Tool rows sit inside the folded 过程 line, as in any answer. */
async function openProcess(page) {
  const toggle = page.locator('.process-toggle').last()
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await page.waitForSelector('.tool', { timeout: 5000 })
}

const TOOL_NAMES = ['ls', 'read', 'grep', 'find', 'write', 'edit', 'branches']

/** The tool names in one request body, whatever shape its protocol uses. */
const toolNames = (body) =>
  (body?.tools ?? []).map((tool) => tool.name ?? tool.function?.name ?? tool.functionDeclarations?.[0]?.name)

test('主对话调用 branches：先列分支，再读其中一个', async (t) => {
  const { app, page } = await boot(t)
  try {
    await page.locator('.rail-item[data-session-id="br-1"] .rail-open').click()
    await page.waitForSelector('.composer-page', { timeout: 10000 })

    app.fake.plan(
      { text: '我看看分支。', chunks: 1, toolCalls: [{ id: 'ls1', name: 'branches', args: {} }] },
      {
        text: '读到了。',
        chunks: 1,
        toolCalls: [{ id: 'ls2', name: 'branches', args: { id: 'th-branch-a' } }]
      },
      { text: '两个分支都在讲步长。', chunks: 2 }
    )
    await ask(page, '刚才在旁边问的，结论是什么？')
    await waitForIdle(page)

    const turns = app.fake.requests.filter(
      (r) => Array.isArray(r.body?.tools) && r.body.tools.length > 0
    )
    assert.ok(turns.length >= 3, '一轮里三次请求：列出、读取、作答')
    // The tool is offered to a conversation without a project too.
    assert.deepEqual(toolNames(turns[0].body), TOOL_NAMES)
    const toolResults = turns
      .at(-1)
      .body.messages.filter((message) => message.role === 'tool')
      .map((message) => message.content)
    assert.equal(toolResults.length, 2)
    assert.match(toolResults[0], /2 个分支/)
    assert.match(toolResults[0], /th-branch-a/)
    assert.match(toolResults[0], /为什么跨过谷底/)
    assert.match(toolResults[1], /问：为什么跨过谷底就会震荡？/)
    assert.match(toolResults[1], /答：因为下一次的梯度又把参数推回去。/)

    // The reader sees the calls labelled, and can expand the row.
    await openProcess(page)
    const rows = await page.locator('.tool').allInnerTexts()
    assert.ok(rows.some((row) => row.includes('分支 th-branch-a')), rows.join('\n---\n'))
  } catch (error) {
    console.log(await app.screenshot('branch-read-fail'))
    throw error
  }
})

test('分支里读别的分支：工具列表相同，读得到', async (t) => {
  const { app, page } = await boot(t)
  try {
    await page.locator('.rail-item[data-session-id="br-1"] .rail-open').click()
    await page.waitForSelector('.composer-page', { timeout: 10000 })
    // The main answer lists the branches opened from it; one of those chips
    // focuses the aside in the right column, where the question is asked.
    await page.waitForSelector('.fork-chip', { timeout: 10000 })
    await page.locator('.fork-chip').first().click()
    await page.waitForSelector('.composer-margin textarea.composer-input', { timeout: 5000 })

    app.fake.plan(
      {
        text: '我读一下另一条。',
        chunks: 1,
        toolCalls: [{ id: 'b1c', name: 'branches', args: { id: 'th-branch-b' } }]
      },
      { text: '它说先试 1e-3。', chunks: 2 }
    )
    const box = page.locator('.composer-margin textarea.composer-input')
    await box.click()
    await box.fill('另一条分支怎么说？')
    await box.press('Enter')
    await waitForIdle(page)

    const turns = app.fake.requests.filter(
      (r) => Array.isArray(r.body?.tools) && r.body.tools.length > 0
    )
    const last = turns.at(-1)
    assert.deepEqual(
      toolNames(last.body),
      TOOL_NAMES,
      '分支和主对话的工具列表必须完全一样'
    )
    const results = last.body.messages
      .filter((message) => message.role === 'tool')
      .map((message) => message.content)
    assert.ok(results.some((text) => /那学习率怎么选/.test(text)), results.join('\n'))
  } catch (error) {
    console.log(await app.screenshot('branch-read-inside-fail'))
    throw error
  }
})
