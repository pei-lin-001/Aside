import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

/**
 * 文稿旁问, end to end: the selection chips on the sheet, 改写 landing suggestions
 * in the document, and 问 putting the passage into the conversation where the
 * model can see the draft.
 *
 * The assertions are on things the app really wrote or really sent: the
 * suggestion marks in `document.json` (the file the main process saves), the
 * request bodies the fake model recorded, and the selection the editor makes
 * when a quote is clicked. A screen that merely looks right is not evidence that
 * the chain 界面 → preload → ipcMain → 模块 → 磁盘 runs at all.
 */

const SETTINGS = (fake) => settingsFor({ baseURL: fake.baseURL })

const PARAGRAPH = '本文提出了一种新的方法用于目标检测。'

/** A draft with two paragraphs, a formula and a citation, for cross-block work. */
function twoBlockDraft() {
  return {
    schemaVersion: 1,
    doc: {
      type: 'doc',
      attrs: { lang: 'zh', headingNumbering: true },
      content: [
        { type: 'title', content: [{ type: 'text', text: '开题报告' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '本文提出了一种新的方法用于目标检测，公式为 ' },
            { type: 'math_inline', attrs: { latex: 'x_i' } },
            { type: 'text', text: '，引用见 ' },
            { type: 'citation', attrs: { ids: ['ref-a'], locator: null } },
            { type: 'text', text: '。' }
          ]
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '第二段说明实验设置在三个数据集上进行。' }]
        }
      ]
    }
  }
}

async function boot(t, label, { document = manuscript('开题报告', PARAGRAPH) } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, SETTINGS(fake))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(
        project,
        '另一篇',
        manuscript('另一篇', '这是另一篇文稿，用来验证引文会打开它指向的那一篇。')
      )
      const dir = await writeManuscript(project, '开题报告', document, [
        {
          id: 'ref-a',
          type: 'article-journal',
          title: 'A paper',
          author: [{ family: '张', given: '三' }],
          issued: { 'date-parts': [[2024]] }
        }
      ])
      return { project, dir }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await openManuscript(page)
  return { app, page }
}

/**
 * The list, then one of its rows — the reader's way in.
 *
 * The row is waited for by name before the manuscript is opened: a list read
 * before its rows have landed would be an empty one, and the scenario's own
 * seed puts two manuscripts in it.
 */
async function openManuscript(page, folder = '开题报告') {
  await goto(page, 'manuscripts')
  await page.waitForFunction(
    (name) => Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
    folder,
    { timeout: 15000 }
  )
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await page.waitForFunction(() => Boolean(document.querySelector('.we-page p')), undefined, {
    timeout: 10000
  })
}

/** 文稿: what the back button and the rail entry both go back to. */
async function openList(page, rows) {
  await act(page, 'click:page-head control=文稿')
  await page.waitForFunction(
    (count) => document.querySelectorAll('.manuscript-row').length === count,
    rows,
    { timeout: 10000 }
  )
}

/** Selects a paragraph with a real drag: `mouseup` is what asks for the chip. */
async function selectParagraph(page, index = 0, from = 0.02, to = 0.98) {
  const paragraph = page.locator('.we-page p').nth(index)
  await paragraph.scrollIntoViewIfNeeded()
  const box = await paragraph.boundingBox()
  assert.ok(box, '段落没有盒子')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * from, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * to, y, { steps: 12 })
  await page.mouse.up()
  await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
  // The chip's entrance is part of the selection landing: the next press is on
  // a control that is still moving until the page says it is quiet.
  await settle(page)
}

/**
 * Waits until `document.json` matches, or fails with what it holds.
 *
 * The file is the fact: the page looks still while the save is still queued, so
 * this polls the disk the app writes rather than a timer.
 */
async function documentSays(page, path, needle, timeout = 8000) {
  let last = ''
  try {
    await waitUntil(
      async () => {
        last = await page.evaluate((file) => window.api.e2e.readFile(file), path).catch(() => '')
        return last.includes(needle)
      },
      { timeoutMs: timeout, what: `document.json 里出现「${needle}」` }
    )
  } catch {
    throw new Error(`document.json 里没有「${needle}」，现在是：${last.slice(0, 600)}`)
  }
  return last
}

/**
 * The document, with the marks that matter: which top-level blocks carry a
 * suggestion, and whether the atoms are still there. Word-level rewriting means
 * the JSON never holds the model's whole sentence as one string, so the file is
 * read structurally instead of grepped.
 */
async function readDocument(dir) {
  const file = JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
  const blocks = (file.doc.content ?? []).map((block) => {
    const marks = []
    const walk = (node) => {
      for (const mark of node.marks ?? []) marks.push(mark.type)
      for (const child of node.content ?? []) walk(child)
    }
    walk(block)
    return { type: block.type, marks }
  })
  const text = JSON.stringify(file)
  return {
    file,
    blocks,
    suggested: blocks.filter((block) => block.marks.length > 0).length,
    has: (needle) => text.includes(needle)
  }
}

/** Waits until a file on disk `done` accepts; answers the text it settled on. */
async function eventually(page, path, done, timeout = 8000) {
  let last = ''
  try {
    return await waitUntil(
      async () => {
        last = await page.evaluate((file) => window.api.e2e.readFile(file), path)
        return done(last) ? last : false
      },
      { timeoutMs: timeout, what: '文件变成期待的样子' }
    )
  } catch {
    throw new Error(`文件没有变成期待的样子：${last.slice(0, 400)}`)
  }
}

async function documentHas(page, path) {
  return page.evaluate((file) => window.api.e2e.readFile(file), path)
}

/** The 改写 row: a preset starts the request without any typing. */
async function rewriteWith(page, preset = '润色') {
  await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
  await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
  await page.locator('.rewrite-preset', { hasText: preset }).click()
}

const chip = (page, text) => page.locator('.chip-anchor', { hasText: text })

/**
 * One toolbar action by name, whether the button is on the row or folded into
 * 更多 — at this window width the insert group lives behind the menu.
 */
async function barAction(page, name) {
  const onRow = await page.evaluate(
    (label) => Boolean(document.querySelector(`.we-bar-button[aria-label="${label}"]`)?.offsetParent),
    name
  )
  if (onRow) return page.locator(`.we-bar-button[aria-label="${name}"]`).click({ timeout: 5000 })
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  return page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
}

/** 审阅 → 全部接受 / 全部拒绝, the only path a reader has to settle a batch. */
async function settleAll(page, decision) {
  await barAction(page, '审阅')
  await page.waitForSelector('.we-menu-review:not([hidden])', { timeout: 5000 })
  await page
    .locator(`.we-menu-review .we-review-head .we-review-action.${decision === 'accept' ? 'is-accept' : 'is-reject'}`)
    .click()
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.we-prose .suggestion-insert, .we-prose .suggestion-delete')
        .length === 0,
    undefined,
    { timeout: 8000 }
  )
}

/**
 * Every paragraph in the document, at any depth: a paragraph that moved into a
 * list item is still a paragraph, and that is where an emptied one would hide.
 */
async function readParagraphs(dir) {
  const file = JSON.parse(await readFile(join(dir, 'document.json'), 'utf8'))
  const blocks = []
  const walk = (node) => {
    if (node.type === 'paragraph') blocks.push(node)
    for (const child of node.content ?? []) walk(child)
  }
  walk(file.doc)
  const textOf = (node) => (node.content ?? []).map((child) => child.text ?? '').join('')
  return {
    blocks,
    texts: blocks.map(textOf),
    empty: blocks.filter((node) => !(node.content ?? []).length).length
  }
}

test(
  '改写：选中一段，润色，模型给的整段变成逐处建议写进 document.json；⌘Z 一步收回',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-rewrite')
    const filePath = app.seed.dir + '/document.json'
    try {
      const fake = app.fake
      // The reply is the whole rewritten passage, exactly the contract
      // `REWRITE_SUGGEST_PROMPT` asks for: no preamble, no fence.
      fake.plan({ text: '本文提出了一种改进的方法用于目标检测。', chunks: 3 })

      await selectParagraph(page)
      await rewriteWith(page, '润色')

      // The count is a state at the passage: how many suggestions landed.
      await chip(page, '处建议').waitFor({ timeout: 15000 })

      // What the model was really sent: the writing scenario's system prompt,
      // the style layer after it, and the passage marked inside its chapter.
      const turn = fake.turns().at(-1)
      const messages = turn.body.messages
      const system = messages.find((message) => message.role === 'system').content
      assert.match(system, /你是这篇文稿的学术语言编辑/)
      assert.match(system, /语体是学位论文/)
      const user = messages.find((message) => message.role === 'user').content
      assert.match(user, /⟦选中⟧/)
      assert.match(user, /要求：润色/)

      // The file the main process writes: both halves of the replacement, as
      // suggestion marks, with the original text still there.
      const saved = await documentSays(page, filePath, 'suggestion_insert')
      assert.ok(saved.includes('suggestion_delete'), '原文没有被划掉成建议')
      // The original sentence is still there with only the changed word struck:
      // a rewrite proposes word by word, it does not replace the paragraph.
      assert.ok(saved.includes('的方法用于目标检测'), '原文丢了')
      assert.ok(saved.includes('改进'), '改写没有落进文稿')

      // One press takes the whole batch away: a proposal is one decision. The
      // editor has to be focused for the key to reach it, and `act` is the
      // press that would name a covered sheet instead of clicking through one.
      await act(page, 'click:sheet-text')
      await page.keyboard.press('Meta+z')
      const undone = await eventually(
        page,
        filePath,
        (text) => !text.includes('suggestion_insert'),
        8000
      )
      assert.ok(undone.includes('新的方法'), '撤销没有把原文还回来')
    } catch (error) {
      console.log(await app.screenshot('aside-rewrite-fail'))
      throw error
    }
  }
)

test(
  '审阅的卡片带上下文；改写落定后的状态行直接「全部接受」',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-review-context')
    const filePath = app.seed.dir + '/document.json'
    try {
      const fake = app.fake
      fake.plan({ text: '本文提出了一种改进的方法，用于小目标检测。', chunks: 3 })
      await selectParagraph(page)

      // The request row is open on the selection; 润色 sends it.
      await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click()
      await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
      await page.locator('.rewrite-preset', { hasText: '润色' }).click()
      await chip(page, '处建议').waitFor({ timeout: 20000 })

      // The state row carries the batch commands, not only 定位 (IO-08).
      const row = page.locator('.rewrite-status-row')
      await row.getByText('全部接受', { exact: true }).waitFor({ timeout: 5000 })
      await row.getByText('全部拒绝', { exact: true }).waitFor({ timeout: 5000 })

      // The review list says which sentence each fragment belongs to (IO-04).
      // The passage sits in the first paragraph: its words are the context.
      await page.locator('.we-bar-button[aria-label="审阅"]').click({ timeout: 5000 })
      await page.waitForSelector('.we-menu-review', { timeout: 5000 })
      await settle(page)
      const cards = await page.evaluate(() =>
        [...document.querySelectorAll('.we-review-card .we-review-text')].map(
          (card) => card.textContent ?? ''
        )
      )
      assert.ok(cards.length >= 1, '审阅列表是空的')
      assert.ok(
        cards.some((card) => card.includes('本文提出了一种')),
        `审阅卡片没有改前的上下文：${JSON.stringify(cards)}`
      )
      assert.ok(
        cards.some((card) => card.includes('目标检测')),
        `审阅卡片没有改后的上下文：${JSON.stringify(cards)}`
      )
      assert.ok(
        cards.some((card) => card.includes('改进')),
        `审阅卡片没有改动片段：${JSON.stringify(cards)}`
      )
      await app.screenshot('aside-review-context-cards')
      // The review list is a dropdown; close it without deciding anything.
      await page.keyboard.press('Escape')
      await page.waitForFunction(
        () => {
          const menu = document.querySelector('.we-menu-review')
          return !menu || menu.hasAttribute('hidden') || !menu.checkVisibility?.()
        },
        undefined,
        { timeout: 5000 }
      )

      // 全部接受 is the same command 审阅's head runs: one press settles the
      // batch, and the file on disk is the accepted text.
      await row.getByText('全部接受', { exact: true }).click({ timeout: 5000 })
      const accepted = await waitUntil(
        async () => {
          const text = await page.evaluate((file) => window.api.e2e.readFile(file), filePath)
          return text.includes('改进的方法') && !text.includes('suggestion_') ? text : false
        },
        { timeoutMs: 10000, intervalMs: 100, what: '全部接受落到 document.json' }
      )
      assert.match(accepted, /改进的方法/)
      assert.doesNotMatch(accepted, /新的方法/)
      await app.screenshot('aside-review-context')
    } catch (error) {
      console.log(await app.screenshot('aside-review-context-fail'))
      throw error
    }
  }
)

test(
  '问：选中一段 → 引文进输入框 → 发送后模型收到文稿与选区；点引文回到那一段',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-ask')
    try {
      const fake = app.fake
      fake.plan({ text: '这段的主张清楚，但缺少限定。', chunks: 3 })

      await selectParagraph(page)
      await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '问' }).click()

      // The quote lands in the conversation's composer, not in a dialog.
      await page.waitForSelector('.quote-tray .quote-chip', { timeout: 5000 })
      const composer = page.locator('textarea.composer-input')
      await composer.click()
      await composer.fill('这段逻辑通不通')
      await composer.press('Enter')

      // The manuscript travels with the question, in the note layer: the
      // scenario's prompt, then the draft with the passage marked, then the
      // reader's words. The fake's own record of the turn is the fact that the
      // question left the app.
      const turn = await waitUntil(
        () =>
          fake
            .turns()
            .findLast((sent) =>
              sent.body.messages?.some((message) => /写作顾问/.test(message.content ?? ''))
            ),
        { timeoutMs: 15000, what: '带写作顾问提示词的请求' }
      )
      const sent = turn.body.messages.map((message) => message.content).join('\n')
      assert.match(sent, /你是这篇文稿的写作顾问/)
      assert.match(sent, /语体是学位论文/)
      assert.match(sent, /⟦选中⟧/)
      assert.match(sent, /本文提出了一种新的方法/)
      assert.match(sent, /针对这段/)
      assert.match(sent, /文件：开题报告/)
      assert.match(sent, /这段逻辑通不通/)

      // The reply is conversation, and the question keeps its quote.
      await page.waitForSelector('.msg-quotes .quote-jump', { timeout: 15000 })

      // Selecting the passage again and asking is what put it there; clicking
      // the quote must take the reader back to those words on the page.
      await page.locator('.msg-quotes .quote-jump').first().click()
      await page.waitForFunction(
        () => (window.getSelection()?.toString() ?? '').includes('本文提出了一种新的方法'),
        undefined,
        { timeout: 10000 }
      )

      // Each manuscript keeps its own conversation: opening another draft does
      // not carry 开题报告's question over, and coming back brings the quote
      // with it.
      await openList(page, 2)
      await openManuscript(page, '另一篇')
      await page.waitForFunction(
        () => document.querySelector('.manuscript-head-title')?.textContent?.includes('另一篇'),
        undefined,
        { timeout: 15000 }
      )
      assert.equal(
        await page.locator('.margin .msg-quotes').count(),
        0,
        '另一篇的对话里带着别篇的引文'
      )
      await openList(page, 2)
      await openManuscript(page, '开题报告')
      await page.waitForFunction(
        () => document.querySelector('.manuscript-head-title')?.textContent?.includes('开题报告'),
        undefined,
        { timeout: 15000 }
      )
      // The quote came back with its conversation; clicking it lands on the
      // words it names.
      await page.locator('.msg-quotes .quote-jump').first().click()
      await page.waitForFunction(
        () => (window.getSelection()?.toString() ?? '').includes('本文提出了一种新的方法'),
        undefined,
        { timeout: 15000 }
      )
    } catch (error) {
      console.log(await app.screenshot('aside-ask-fail'))
      throw error
    }
  }
)

test('中途取消：Esc 停掉改写，没有建议落进文稿', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'aside-cancel')
  const filePath = app.seed.dir + '/document.json'
  try {
    app.fake.plan({ text: '本文提出了一种改进的方法用于目标检测。', chunks: 40, delay: 80 })
    await selectParagraph(page)
    await rewriteWith(page, '润色')
    await page.waitForSelector('.rewrite-run', { timeout: 5000 })
    // Esc cancels the run, and `act` settles: the rewrite is one IPC call, and
    // the bridge counts calls in flight, so this returns only after main has
    // answered the cancel. Nothing can land after that — the reply is planned
    // against the page in the same task that awaited it.
    await act(page, 'key:Escape')
    // The cancel is one IPC round trip: the row goes when main answers it.
    await page
      .waitForFunction(() => !document.querySelector('.rewrite-run'), undefined, { timeout: 5000 })
      .catch(() => undefined)
    assert.equal(await page.locator('.rewrite-run').count(), 0, 'Esc 之后请求行还在')
    const saved = await documentHas(page, filePath)
    assert.equal(saved.includes('suggestion_insert'), false, '取消之后仍落了建议')
  } catch (error) {
    console.log(await app.screenshot('aside-cancel-fail'))
    throw error
  }
})

test(
  '中途改写原文：模型回来时选区已变，说「原文已改动」并且不动文稿',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-edited')
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({ text: '本文提出了一种改进的方法用于目标检测。', chunks: 20, delay: 120 })
      await selectParagraph(page)
      await rewriteWith(page, '润色')
      await page.waitForSelector('.rewrite-run', { timeout: 5000 })

      // The reader edits the selected sentence while the model works.
      const paragraph = page.locator('.we-page p').first()
      await paragraph.click()
      await page.keyboard.press('End')
      await page.keyboard.type('（补一句）')

      await chip(page, '原文已改动').waitFor({ timeout: 20000 })
      const saved = await documentHas(page, filePath)
      assert.equal(saved.includes('suggestion_insert'), false, '原文变了还照样落建议')
      assert.ok(saved.includes('（补一句）') || saved === '')
    } catch (error) {
      console.log(await app.screenshot('aside-edited-fail'))
      throw error
    }
  }
)

test('失败后重试：模型报错给出原因，重试成功把建议落下', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'aside-retry')
  const filePath = app.seed.dir + '/document.json'
  try {
    app.fake.plan({ error: { status: 500, body: '{"error":{"message":"boom"}}' } })
    await selectParagraph(page)
    await rewriteWith(page, '精简')
    await page.waitForSelector('.rewrite-state.is-failed', { timeout: 15000 })

    app.fake.plan({ text: '本文提出了一种改进的方法用于目标检测。', chunks: 3 })
    await page.locator('.chip-anchor .rewrite-status-row .fork-pick', { hasText: '重试' }).click()
    await chip(page, '处建议').waitFor({ timeout: 20000 })
    const saved = await eventually(
      page,
      filePath,
      (text) => text.includes('suggestion_insert'),
      10000
    )
    assert.ok(saved.includes('改进'))
  } catch (error) {
    console.log(await app.screenshot('aside-retry-fail'))
    throw error
  }
})

test(
  '跨段落选择：公式与引用跟着建议保留，两段都收到建议',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-cross', { document: twoBlockDraft() })
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({
        text:
          '本文提出了一种改进的方法用于目标检测，公式为 $x_t$，引用见 [1]。\n\n第二段说明实验在三个数据集上进行。',
        chunks: 6
      })

      // A drag from the first paragraph across the second one.
      const first = page.locator('.we-page p').nth(0)
      const second = page.locator('.we-page p').nth(1)
      await first.scrollIntoViewIfNeeded()
      const a = await first.boundingBox()
      const b = await second.boundingBox()
      assert.ok(a && b)
      await page.mouse.move(a.x + a.width * 0.02, a.y + a.height / 2)
      await page.mouse.down()
      await page.mouse.move(b.x + b.width * 0.9, b.y + b.height / 2, { steps: 18 })
      await page.mouse.up()
      await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })

      await rewriteWith(page, '润色')
      await chip(page, '处建议').waitFor({ timeout: 20000 })

      await eventually(page, filePath, (text) => text.includes('suggestion_insert'), 15000)
      const doc = await readDocument(app.seed.dir)
      // One suggestion in each paragraph: the selection crossed a boundary and
      // both blocks were rewritten, not just the first.
      assert.deepEqual(
        doc.blocks.slice(1, 3).map((block) => block.marks.length > 0),
        [true, true],
        `两段都要有建议，现在是 ${JSON.stringify(doc.blocks)}`
      )
      // The atoms are structure, not text: they must still be in the file.
      assert.ok(doc.has('"math_inline"'), '公式丢了')
      assert.ok(doc.has('"citation"'), '引用丢了')
    } catch (error) {
      console.log(await app.screenshot('aside-cross-fail'))
      throw error
    }
  }
)

test('切换文稿：正在改写的请求随页面离开而取消', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'aside-switch')
  const filePath = app.seed.dir + '/document.json'
  try {
    app.fake.plan({ text: '本文提出了一种改进的方法用于目标检测。', chunks: 40, delay: 80 })
    await selectParagraph(page)
    await rewriteWith(page, '润色')
    await page.waitForSelector('.rewrite-run', { timeout: 5000 })

    // Leave the page while the model is still streaming. `act` settles, and a
    // rewrite is one IPC call: the call in flight is one of the signals, so
    // this returns only after the cancel has been answered.
    await act(page, 'click:page-head control=文稿')
    await page.waitForSelector('.manuscript-row', { timeout: 10000 })
    const saved = await documentHas(page, filePath)
    assert.equal(saved.includes('suggestion_insert'), false, '离开页面后仍落了建议')
  } catch (error) {
    console.log(await app.screenshot('aside-switch-fail'))
    throw error
  }
})

test(
  '引文所在的那段被删掉：点引文不是把人送到别处，而是说位置已改动',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-lost')
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({ text: '这段成立。', chunks: 3 })
      await selectParagraph(page)
      await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '问' }).click()
      await page.waitForSelector('.quote-tray .quote-chip', { timeout: 5000 })
      const composer = page.locator('textarea.composer-input')
      await composer.click()
      await composer.fill('这段成立吗')
      await composer.press('Enter')
      await page.waitForSelector('.msg-quotes .quote-jump', { timeout: 15000 })

      // The paragraph the quote names goes away entirely.
      const paragraph = page.locator('.we-page p').first()
      const box = await paragraph.boundingBox()
      await page.mouse.move(box.x + 4, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, { steps: 8 })
      await page.mouse.up()
      await page.keyboard.press('Backspace')
      // The paragraph is gone from the page; the save that carries the deletion
      // is the fact the next click is read against, so this waits for the file
      // rather than for a pause.
      await eventually(
        page,
        filePath,
        (text) => text !== '' && !text.includes('本文提出了一种新的方法'),
        8000
      )

      await page.locator('.msg-quotes .quote-jump').first().click()
      await page.waitForFunction(
        () => (document.querySelector('.notice-text')?.textContent ?? '').includes('引文位置已改动'),
        undefined,
        { timeout: 10000 }
      )
    } catch (error) {
      console.log(await app.screenshot('aside-lost-fail'))
      throw error
    }
  }
)

/** A proposal the model answered with the whole paragraph, for a one-line selection. */
const TWO_LINE =
  '现有的排版算法在每次输入后都重排全文，代价随文档长度线性增长，因此很难在写作过程中保持流畅。'
const TWO_LINE_REWRITTEN =
  '现有排版算法在每次输入后重排全文，代价随文档长度线性增长，因此写作过程中很难保持流畅。'

test(
  '回复写的是整段而读者只选了一行：接受全部等于改写结果，不再出现重复的两句',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-range', {
      document: manuscript('开题报告', TWO_LINE)
    })
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({ text: TWO_LINE_REWRITTEN, chunks: 4 })
      // The first line of a two-line paragraph: a passage, not the block.
      const paragraph = page.locator('.we-page p').first()
      await paragraph.scrollIntoViewIfNeeded()
      const box = await paragraph.boundingBox()
      assert.ok(box)
      await page.mouse.move(box.x + box.width * 0.02, box.y + box.height * 0.25)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.25, { steps: 12 })
      await page.mouse.up()
      await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
      const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '')
      assert.ok(selected.length > 0 && selected.length < TWO_LINE.length, `选区：${selected}`)

      await rewriteWith(page, '润色')
      await chip(page, '处建议').waitFor({ timeout: 20000 })
      await settleAll(page, 'accept')

      await eventually(page, filePath, (text) => !text.includes('suggestion_'), 8000)
      const paragraphText = await page.locator('.we-page p').first().innerText()
      assert.equal(paragraphText.trim(), TWO_LINE_REWRITTEN, '接受后不是改写结果（句子被重复了）')
    } catch (error) {
      console.log(await app.screenshot('aside-range-fail'))
      throw error
    }
  }
)

test(
  '同一个整段回复：拒绝全部把段落原样还回来，没有重复句',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-range-reject', {
      document: manuscript('开题报告', TWO_LINE)
    })
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({ text: TWO_LINE_REWRITTEN, chunks: 4 })
      const paragraph = page.locator('.we-page p').first()
      await paragraph.scrollIntoViewIfNeeded()
      const box = await paragraph.boundingBox()
      assert.ok(box)
      await page.mouse.move(box.x + box.width * 0.02, box.y + box.height * 0.25)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.25, { steps: 12 })
      await page.mouse.up()
      await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })

      await rewriteWith(page, '润色')
      await chip(page, '处建议').waitFor({ timeout: 20000 })
      await settleAll(page, 'reject')

      await eventually(page, filePath, (text) => !text.includes('suggestion_'), 8000)
      const paragraphText = await page.locator('.we-page p').first().innerText()
      assert.equal(paragraphText.trim(), TWO_LINE, '拒绝后没有回到原文')
    } catch (error) {
      console.log(await app.screenshot('aside-range-reject-fail'))
      throw error
    }
  }
)

const LIST_REPLY = '- 新的第一条。\n- 新的第二条。'

test(
  '段落改成列表：接受全部后没有空段，旧段落整块消失',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-list', {
      document: manuscript('开题报告', '旧的整段文字。')
    })
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({ text: LIST_REPLY, chunks: 4 })
      await selectParagraph(page)
      await rewriteWith(page, '润色')
      await chip(page, '处建议').waitFor({ timeout: 20000 })
      await settleAll(page, 'accept')

      await eventually(
        page,
        filePath,
        (text) => !text.includes('suggestion_') && text.includes('bullet_list'),
        8000
      )
      const read = await readParagraphs(app.seed.dir)
      assert.equal(read.empty, 0, '接受后留下了空段')
      // The list's two items, and the old paragraph is gone with its text.
      assert.deepEqual(read.texts, ['新的第一条。', '新的第二条。'])
      const listItems = await page.locator('.we-page li').allInnerTexts()
      assert.deepEqual(listItems, ['新的第一条。', '新的第二条。'])
    } catch (error) {
      console.log(await app.screenshot('aside-list-fail'))
      throw error
    }
  }
)

test(
  '拒绝了那张列表：整块新列表消失，没有空段，正文回到原文',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'aside-list-reject', {
      document: manuscript('开题报告', '旧的整段文字。')
    })
    const filePath = app.seed.dir + '/document.json'
    try {
      app.fake.plan({ text: LIST_REPLY, chunks: 4 })
      await selectParagraph(page)
      await rewriteWith(page, '润色')
      await chip(page, '处建议').waitFor({ timeout: 20000 })
      await settleAll(page, 'reject')

      await eventually(page, filePath, (text) => !text.includes('suggestion_'), 8000)
      const read = await readParagraphs(app.seed.dir)
      assert.equal(read.empty, 0, '拒绝后留下了空段')
      assert.deepEqual(read.texts, ['旧的整段文字。'])
      assert.equal(await page.locator('.we-page li').count(), 0, '拒绝后列表还在')
    } catch (error) {
      console.log(await app.screenshot('aside-list-reject-fail'))
      throw error
    }
  }
)
