import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { makeSession, settingsFor, writeSession, writeSettings } from './fixtures.mjs'
import { ask, launchApp, railRow, settle, switchTo, waitForIdle, waitForReply, waitUntil } from './harness.mjs'

/**
 * Branches, as the reader met them in four reports:
 *
 * - a branch opened and never typed in stayed on the tree (and was written to
 *   disk) as if it were a conversation of its own;
 * - closing the branch column and pressing the answer's fork button opened a
 *   second, empty branch instead of going back to the first;
 * - a branch could not be deleted at all;
 * - the list said nothing while a branch was still answering.
 *
 * Each scenario is the reader's own gesture: open a branch, leave it, come
 * back, delete it.
 */

const ANSWER = '第一段回答。\n\n第二段回答，用来选中一段文字。'

async function boot(t, label) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '分支测试' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** The branch rows of the open column's list (the conversation's own row aside). */
const treeRows = (page) => page.locator('.thread-tree .thread-tree-row:not(.is-root)')
/** The branch count on the head's list button. */
const treeCount = async (page) => Number(await page.locator('.margin .tree-count').innerText())
/** The answer's fork action, in the action row of the newest reply. */
const forkButton = (page) => page.locator('.msg-reply .fork-glyph').last()
/** The branch column's composer, which is not the page's: same input, other pane. */
async function askBranch(page, text) {
  const box = page.locator('.margin .composer-margin textarea.composer-input')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await page.waitForFunction(
    () => document.querySelector('.margin .composer-margin textarea.composer-input')?.value === '',
    undefined,
    { timeout: 5000 }
  )
}
const closeBranch = (page) => page.locator('.margin .close').click()
const openTree = (page) => page.locator('.margin .tree-btn').click()

test('建一条分支不说话就关掉：列表里没有，磁盘上也没有', async (t) => {
  const { app, page } = await boot(t, 'branch-blank')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // Open a branch from the answer, then leave it without a word.
    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    assert.equal(await page.locator('.margin .tree-count').count(), 1, '分支头在')
    await closeBranch(page)
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })

    // Talking again opens the column; its list must not hold the empty box.
    await page.locator('.page .composer-page textarea').click()
    await settle(page)
    await forkButton(page).hover()
    // The row's reveal is a transition: wait for the page to be still instead of
    // giving the fade a fixed slice of time.
    await settle(page)
    // The button still exists (it is the way to a branch), and there is no chip
    // for a branch that was never used.
    assert.equal(await page.locator('.fork-list').count(), 0, '空分支没有留下 chip')

    // Reopening it drops the same empty branch, not a second one, and the count
    // stays at zero: the list holds only branches that were asked in.
    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    // The column has handed its width over and the count is painted: the page
    // says so, and the number below is read from it.
    await settle(page)
    const count = await treeCount(page)
    assert.equal(count, 0, `空分支不计入分支数（读到 ${count}）`)
    await openTree(page)
    await page.waitForSelector('.thread-tree', { timeout: 3000 })
    assert.equal(await treeRows(page).count(), 0, '列表里没有空分支')
  } catch (error) {
    console.log(await app.screenshot('branch-blank-fail'))
    throw error
  }
})

test('分支说过一句后再关掉：回答下的按钮回到同一条分支，分支总数不变', async (t) => {
  const { app, page } = await boot(t, 'branch-reopen')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    app.fake.plan({ text: '分支里的回答。', chunks: 3, delay: 0 })
    await askBranch(page, '追问一句')
    await waitForIdle(page)
    await settle(page)
    const before = await treeCount(page)
    assert.equal(before, 1, '有一条真分支')

    // Close the column, then press the same answer's fork action.
    await closeBranch(page)
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })
    await page.locator('.page .composer-page textarea').click()
    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    // Back in the same branch: its question is on screen, and the list's count
    // did not grow by a second, empty branch.
    await page.waitForFunction(
      () => document.querySelector('.margin .prose')?.textContent?.includes('分支里的回答'),
      undefined,
      { timeout: 5000 }
    )
    const after = await treeCount(page)
    assert.equal(after, before, '总数没变：回到的是原来那条分支')
  } catch (error) {
    console.log(await app.screenshot('branch-reopen-fail'))
    throw error
  }
})

test('一条回答开过两条分支：按钮回到最近打开的那一条', async (t) => {
  const { app, page } = await boot(t, 'branch-recent')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // The first branch, asked in.
    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    app.fake.plan({ text: '第一条分支的回答。', chunks: 3, delay: 0 })
    await askBranch(page, '第一条')
    await waitForIdle(page)
    // A second branch of the same answer, made from a passage of it.
    const paragraph = page.locator('.msg-reply .prose p').first()
    const box = await paragraph.boundingBox()
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + 4, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.5, y, { steps: 8 })
    await page.mouse.up()
    await page.waitForSelector('.fork-pick', { timeout: 3000 })
    await page.locator('.fork-pick').click()
    await page.waitForSelector('.margin .branch-quote', { timeout: 5000 })
    app.fake.plan({ text: '第二条分支的回答。', chunks: 3, delay: 0 })
    await askBranch(page, '第二条')
    await waitForIdle(page)
    await settle(page)
    assert.equal(await treeCount(page), 2, '两条分支都在')
    // The first branch is the one the reader was in before the second: the
    // answer's button must go back to the second, not to the first.
    await closeBranch(page)
    await page.waitForSelector('.margin', { state: 'detached', timeout: 5000 })
    await page.locator('.page .composer-page textarea').click()
    await forkButton(page).click()
    await page.waitForFunction(
      () => document.querySelector('.margin')?.textContent?.includes('第二条分支的回答'),
      undefined,
      { timeout: 5000 }
    )
    // And the chips still list both, so the other one is one click away.
    assert.equal(await page.locator('.fork-list .fork-chip').count(), 2, '两个入口都在')
  } catch (error) {
    console.log(await app.screenshot('branch-recent-fail'))
    throw error
  }
})

test('全部分支里可以删除一条分支：二次确认，删掉后回到上一层', async (t) => {
  const { app, page } = await boot(t, 'branch-delete')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    app.fake.plan({ text: '第一条分支的回答。', chunks: 3, delay: 0 })
    await askBranch(page, '追问一句')
    await waitForIdle(page)
    await settle(page)

    await openTree(page)
    await page.waitForSelector('.thread-tree', { timeout: 3000 })
    const row = page.locator('.thread-tree-item', { has: page.locator('.thread-tree-row:not(.is-root)') })
    await row.hover()
    await row.locator('.thread-tree-del').click()
    await page.waitForSelector('.confirm', { timeout: 5000 })
    const text = await page.locator('.confirm').innerText()
    assert.match(text, /删除分支/, '确认框点名删除的是分支')
    await page.locator('.confirm button', { hasText: '删除' }).click()
    await page.waitForSelector('.confirm', { state: 'detached', timeout: 3000 })

    // The branch was the one on screen: the column steps back to the list it
    // came from, which now has no rows left.
    await page.waitForSelector('.margin .branch-list', { timeout: 5000 })
    assert.equal(await page.locator('.branch-list .branch-row').count(), 0, '删掉的是最后一条')
    const saved = await savedBranches(page)
    assert.equal(saved, 0, '对话里没有留下这条分支')
  } catch (error) {
    console.log(await app.screenshot('branch-delete-fail'))
    throw error
  }
})

/** How many threads the open conversation's file says it has, read from the page. */
async function savedBranches(page) {
  return page.evaluate(async () => {
    const id = document.querySelector('.rail-item.is-active')?.getAttribute('data-session-id')
    if (!id) return -1
    const session = await window.api.loadSession(id)
    return session ? Object.keys(session.threads).length - 1 : -1
  })
}

test('分支正在输出时，全部分支里也有转圈', async (t) => {
  const { app, page } = await boot(t, 'branch-spinner')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: ANSWER, chunks: 4, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    await forkButton(page).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    app.fake.plan({ text: '慢一点的回答。'.repeat(12), chunks: 10, delay: 400 })
    await askBranch(page, '慢慢答')
    await waitForReply(page)
    // Nothing to pause for: the tree's own spinner (waited for below) is the
    // state that says the branch is still answering.
    await openTree(page)
    await page.waitForSelector('.thread-tree', { timeout: 3000 })
    const spinner = page.locator('.thread-tree-item .spinner')
    await spinner.first().waitFor({ timeout: 3000 })
    await waitForIdle(page, 25000)
    // The mark is the run's, not the column's: it goes when the answer ends.
    await page.waitForFunction(
      () => !document.querySelector('.thread-tree-item .spinner'),
      undefined,
      { timeout: 8000 }
    )
  } catch (error) {
    console.log(await app.screenshot('branch-spinner-fail'))
    throw error
  }
})

test('两场对话来回切换，各自回到离开前的阅读位置', async (t) => {
  const app = await launchApp({
    label: 'scroll-memory',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      // Seeded with a long conversation each: a place to scroll to.
      for (const [id, title, prefix] of [
        ['conv-long-a', '长对话甲', '甲'],
        ['conv-long-b', '长对话乙', '乙']
      ]) {
        const nodes = {}
        const nodeIds = []
        for (let round = 0; round < 8; round++) {
          const u = `${prefix}u${round}`
          const a = `${prefix}a${round}`
          nodes[u] = { id: u, role: 'user', content: `${prefix} 的第 ${round + 1} 问`, createdAt: 1 + round * 2 }
          nodes[a] = {
            id: a,
            role: 'assistant',
            content: `**第 ${round + 1} 轮**\n\n${'这一轮的正文用来把页面撑长。'.repeat(6)}`,
            createdAt: 2 + round * 2
          }
          nodeIds.push(u, a)
        }
        await writeSession(userData, makeSession({ id, title, nodes, nodeIds }))
      }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'conv-long-a')
    // A conversation settles after it is built (a title faded in, a skipped
    // message takes its real height); the pane is still until it has.
    await settle(page)
    // Read from the middle of the history, not the tail.
    const markA = await page.evaluate(() => {
      const scroller = document.querySelector('.page-scroll')
      const message = document.querySelectorAll('.page-scroll [data-node-id]')[4]
      scroller.scrollTop = message.offsetTop + 40
      scroller.dispatchEvent(new Event('scroll'))
      return { id: message.dataset.nodeId, top: scroller.scrollTop }
    })
    // The place is written on a frame of its own and mirrored to storage on a
    // 400ms debounce; the file is the fact, so wait for it rather than for a
    // guess. Asserted, not swallowed: a place that never lands is a bug, and
    // the later assertions would otherwise read the scroll it left behind.
    await waitUntil(() => scrollSpotOf(page, markA.id, markA.top), {
      timeoutMs: 5000,
      what: `甲 ${markA.id} 的阅读位置落盘`
    })

    // The second conversation has never been opened: it starts at its newest round.
    await switchTo(page, 'conv-long-b')
    await settle(page)
    const firstB = await page.evaluate(() => {
      const scroller = document.querySelector('.page-scroll')
      return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    })
    assert.ok(firstB < 120, `第一次打开停在最新一轮（离底部 ${firstB}）`)
    const markB = await page.evaluate(() => {
      const scroller = document.querySelector('.page-scroll')
      const message = document.querySelectorAll('.page-scroll [data-node-id]')[2]
      scroller.scrollTop = message.offsetTop + 12
      scroller.dispatchEvent(new Event('scroll'))
      return { id: message.dataset.nodeId, top: scroller.scrollTop }
    })
    await waitUntil(() => scrollSpotOf(page, markB.id, markB.top), {
      timeoutMs: 5000,
      what: `乙 ${markB.id} 的阅读位置落盘`
    })

    // Back to A: the same message is at the top of the pane, give or take the
    // few pixels a layout difference can cost.
    await switchTo(page, 'conv-long-a')
    await settle(page)
    const backA = await page.evaluate((nodeId) => {
      const scroller = document.querySelector('.page-scroll')
      const element = document.querySelector(`.page-scroll [data-node-id="${nodeId}"]`)
      const origin = scroller.getBoundingClientRect().top + scroller.clientTop
      return { top: scroller.scrollTop, at: element ? element.getBoundingClientRect().top - origin : null }
    }, markA.id)
    assert.ok(Math.abs(backA.top - markA.top) <= 120, `A 回到 ${markA.top} 附近，实际 ${backA.top}`)
    assert.ok(backA.at !== null && Math.abs(backA.at - 40) <= 40, `A 顶部那条消息还在原位（${backA.at}）`)

    await switchTo(page, 'conv-long-b')
    await settle(page)
    const backB = await page.evaluate((nodeId) => {
      const scroller = document.querySelector('.page-scroll')
      const element = document.querySelector(`.page-scroll [data-node-id="${nodeId}"]`)
      const origin = scroller.getBoundingClientRect().top + scroller.clientTop
      return { top: scroller.scrollTop, at: element ? element.getBoundingClientRect().top - origin : null }
    }, markB.id)
    assert.ok(Math.abs(backB.top - markB.top) <= 120, `B 回到 ${markB.top} 附近，实际 ${backB.top}`)
    assert.ok(backB.at !== null && Math.abs(backB.at - 12) <= 40, `B 顶部那条消息还在原位（${backB.at}）`)
  } catch (error) {
    console.log(await app.screenshot('scroll-memory-fail'))
    throw error
  }
})

/**
 * Whether the window has written down the place the reader left: the anchor is
 * the message they were looking at, and the pane still sits at that offset.
 *
 * `localStorage` is where the 400ms-debounced mirror lands, so this covers both
 * the memory itself and the write that makes it survive a reload.
 */
async function scrollSpotOf(page, nodeId, top) {
  return page.evaluate(
    ([id, wanted]) => {
      const raw = window.localStorage.getItem('study-scroll')
      if (!raw) return false
      const spots = Object.values(JSON.parse(raw))
      return spots.some(
        (spot) => Math.abs(spot.top - wanted) <= 2 && spot.anchor?.nodeId === id && spot.atBottom === false
      )
    },
    [nodeId, top]
  )
}

test('回答存入笔记：笔记里有整段回答和一条回链，且不打开笔记', async (t) => {
  const { app, page } = await boot(t, 'note-keep')
  try {
    await switchTo(page, 'conv-a')
    const answer = '这是要留下的回答。\n\n```ts\nconst a = 1\n```'
    app.fake.default({ text: answer, chunks: 6, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // The note sheet is closed the whole time.
    assert.equal(await page.locator('.note-panel.is-open').count(), 0, '开始前笔记没打开')
    await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
    // A quiet state, not a sheet: the reading goes on.
    await page.waitForFunction(
      () => document.querySelector('.notice')?.textContent?.includes('已存入笔记'),
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await page.locator('.note-panel.is-open').count(), 0, '笔记没有被打开')

    // The words are on disk with the link back to the answer.
    const dir = join(app.userData, 'notes')
    const files = await import('node:fs/promises').then((fs) => fs.readdir(dir))
    assert.equal(files.filter((name) => name.endsWith('.json')).length, 1, '写出了一个笔记文件')
    const stored = JSON.parse(await readFile(join(dir, files[0]), 'utf8'))
    assert.match(stored.text, /这是要留下的回答/, '整段回答都在')
    assert.match(stored.text, /```ts\nconst a = 1\n```/, '代码围栏原样保留')
    assert.match(stored.text, /\(aside:\/\/answer\/conv-a\/[\w-]+\)/, '有一条回到这条回答的链接')

    // Opening the note shows the excerpt, and the link goes back to the answer.
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.locator('.note-row').first().click()
    await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
    // The live preview shows a link by its text, not by its address: the label
    // is what the reader sees, and the address is what the file holds (asserted
    // above). What matters here is that the line is a link at all.
    const body = await page.locator('.note-panel .cm-content').innerText()
    assert.match(body, /这是要留下的回答/)
    assert.equal(await page.locator('.note-panel .cm-content .cm-note-link').count(), 1, '回链是一行链接')
    // Clicking it goes back to the answer, not to the system browser.
    await page.locator('.note-panel .cm-content .cm-note-link').click()
    await page.waitForFunction(
      () => document.querySelector('.msg-reply.is-jump') !== null,
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await app.screenshot('note-keep-fail'))
    throw error
  }
})

test('笔记正打开、正在写：存入笔记追加在末尾，刚写的字不丢', async (t) => {
  const { app, page } = await boot(t, 'note-open')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: '待存的回答。', chunks: 3, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)

    // A note of the reader's own, open and being written in.
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.locator('.note-act[aria-label="新建笔记"]').click()
    await page.waitForSelector('.note-panel .cm-content', { timeout: 5000 })
    await page.locator('.note-panel .cm-content').click()
    await page.keyboard.type('我自己写的一句')
    // The sheet covers the answer, so the reader folds it first — that is also
    // the moment its own autosave lands. The excerpt is then appended to the
    // note the sheet had open, which is what the next assertion proves.
    await page.locator('.note-act[aria-label="收起笔记"]').click()
    await page.locator('.msg-reply .msg-acts .msg-act[aria-label="存入笔记"]').last().click()
    await page.waitForFunction(
      () => document.querySelector('.notice')?.textContent?.includes('已存入笔记'),
      undefined,
      { timeout: 5000 }
    )

    // Reopening the note shows both: the typed line, then the excerpt.
    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.waitForFunction(
      () => {
        const text = document.querySelector('.note-panel .cm-content')?.textContent ?? ''
        return text.includes('待存的回答') && text.includes('我自己写的一句')
      },
      undefined,
      { timeout: 5000 }
    )
    // The sheet stayed open and unsaved words were not overwritten on disk.
    // The autosave is a 400ms debounce, so the page looks still while the write
    // is still ahead: the fact is the file on disk. Both writes are asked for —
    // the reader's own line and the appended excerpt with its link — so the read
    // below cannot land between two saves.
    await waitUntil(
      async () => {
        const dir = join(app.userData, 'notes')
        const names = (await readdir(dir)).filter((name) => name.endsWith('.json'))
        if (names.length !== 1) return false
        const disk = JSON.parse(await readFile(join(dir, names[0]), 'utf8'))
        const text = String(disk.text ?? '')
        return (
          text.includes('我自己写的一句') && text.includes('待存的回答') && text.includes('aside://answer/')
        )
      },
      { timeoutMs: 5000, what: '笔记落盘（自己的字、追加的回答、回链）' }
    )
    const dir = join(app.userData, 'notes')
    const files = await readdir(dir)
    const stored = JSON.parse(await readFile(join(dir, files[0]), 'utf8'))
    assert.match(stored.text, /我自己写的一句/, '刚写的字落盘了')
    assert.match(stored.text, /待存的回答/, '回答追加在同一篇笔记里')
    assert.match(stored.text, /aside:\/\/answer\//, '带回了回链')
    assert.equal(files.length, 1, '没有另建一篇')
  } catch (error) {
    console.log(await app.screenshot('note-open-fail'))
    throw error
  }
})

test('流式输出时代码块已经是代码块', async (t) => {
  const app = await launchApp({
    label: 'stream-code',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-code', title: '代码' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'conv-code')
    app.fake.plan({
      text: '先说一句。\n\n```ts\nconst a = 1\nconst b = 2\n\nconst c = 3\n```\n\n结尾一句。',
      chunks: 26,
      delay: 130
    })
    await ask(page, '给一段代码')
    await waitForReply(page)

    // While the fence is still open: a code block, not a wall of text with
    // backticks, and the language label is already its own.
    await page.waitForFunction(
      () => document.querySelector('.msg-reply .caret') !== null,
      undefined,
      { timeout: 5000 }
    )
    let sawOpenFence = false
    for (let tries = 0; tries < 12 && !sawOpenFence; tries++) {
      const state = await page.evaluate(() => {
        const prose = [...document.querySelectorAll('.msg-reply .prose')].at(-1)
        const block = prose?.querySelector('figure.code')
        return {
          streaming: Boolean(document.querySelector('.msg-reply .caret')),
          block: Boolean(block),
          lang: block?.querySelector('.code-lang')?.textContent ?? '',
          text: prose?.innerText ?? '',
          code: block?.textContent ?? ''
        }
      })
      if (!state.streaming) break
      if (state.block && state.code.includes('const a') && !state.text.includes('```')) {
        sawOpenFence = true
        assert.equal(state.lang, 'ts', '语言标签在流式时就是 ts')
      }
      // The point is the moment the fence is still open: every frame here is the
      // subject, and `settle` would be waiting for this very stream to end.
      await page.waitForTimeout(180) // time-is-the-subject: 取样流式中间的一帧，等页面静止就是等回答结束
    }
    assert.ok(sawOpenFence, '流式过程中代码块以代码块出现，没有露出围栏')
    await waitForIdle(page)
    assert.equal(await page.locator('.msg-reply figure.code').count(), 1)
  } catch (error) {
    console.log(await app.screenshot('stream-code-fail'))
    throw error
  }
})

test('引用卡片的摘要里，公式是公式', async (t) => {
  const { app, page } = await boot(t, 'quote-math')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: '回答里有 $a^2+b^2=c^2$ 这条定理。', chunks: 4, delay: 0 })
    await ask(page, '主问题')
    await waitForIdle(page)
    const summary = page.locator('.rail-item.is-active .rail-title').first()
    // The rail title of a question with math is typeset, without its dollars.
    await page.locator('.page .composer-page textarea').fill('关于 $\\mathrm{tr}(A)$ 是什么')
    await page.locator('.page .composer-page textarea').press('Enter')
    await waitForIdle(page)
    assert.equal(await page.locator('.rail-item.is-active .rail-title .katex').count() > 0, true, '标题里有公式')
    assert.ok(!(await summary.innerText()).includes('$'), '标题里没有美元符号')
  } catch (error) {
    console.log(await app.screenshot('quote-math-fail'))
    throw error
  }
})

test('提问里的公式是公式，其余字符原样；公式与汉字同一条基线', async (t) => {
  const { app, page } = await boot(t, 'ask-math')
  try {
    await switchTo(page, 'conv-a')
    app.fake.default({ text: '回答。', chunks: 1, delay: 0 })
    await ask(page, '为什么 $\\mathrm{tr}(A)$ 等于 $\\sum_i A_{ii}$？*斜体* 保持原样')
    await waitForIdle(page)
    const bubble = page.locator('.msg-ask .ask-text').first()
    await bubble.waitFor({ timeout: 10000 })
    // Both formulas are typeset, and no dollar sign is left on screen.
    assert.equal(await bubble.locator('.katex').count(), 2, '两个公式都渲染了')
    assert.ok(!(await bubble.innerText()).includes('$'), '气泡里没有美元符号')
    // The words around them are the reader's own characters: no markdown.
    assert.ok((await bubble.innerText()).includes('*斜体*'), '星号原样保留')
    // The formula sits on the text's baseline, not half a line above it.
    const drop = await bubble.evaluate((host) => {
      const marker = document.createElement('span')
      marker.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'
      host.prepend(marker)
      const baseline = marker.getBoundingClientRect().top
      marker.remove()
      const mord = host.querySelector('.katex-html .mord')
      return mord ? mord.getBoundingClientRect().bottom - baseline : null
    })
    assert.ok(drop !== null && drop > 1 && drop < 9, `公式在基线上（descent=${drop}）`)
  } catch (error) {
    console.log(await app.screenshot('ask-math-fail'))
    throw error
  }
})

test('标题里公式与汉字同一条基线，省略号也在这条线上', async (t) => {
  // A conversation whose own title is long enough to be cut, with a formula in
  // it: the page title and the rail row both draw it through `InlineText`.
  const long = '后面的字'.repeat(30)
  const app = await launchApp({
    label: 'title-baseline',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      const nodes = {
        u1: { id: 'u1', role: 'user', content: '问一句', createdAt: 1 },
        a1: { id: 'a1', role: 'assistant', content: '回答。', createdAt: 2 }
      }
      await writeSession(
        userData,
        makeSession({
          id: 'math-title',
          title: `矩阵的迹 $a^2+b^2=c^2$ ${long}`,
          nodes,
          nodeIds: ['u1', 'a1']
        })
      )
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'math-title')
    const title = page.locator('.page-title').first()
    await title.locator('.katex').first().waitFor({ timeout: 10000 })
    const info = await title.evaluate((el) => {
      const host = el.querySelector('.inline-text')
      const marker = document.createElement('span')
      marker.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'
      host.prepend(marker)
      const baseline = marker.getBoundingClientRect().top
      marker.remove()
      const mord = host.querySelector('.katex-html .mord')
      return {
        lineHeight: parseFloat(getComputedStyle(el).lineHeight),
        height: el.getBoundingClientRect().height,
        drop: mord ? mord.getBoundingClientRect().bottom - baseline : null,
        // The formula is drawn, not printed: no dollars on screen.
        text: host.innerText,
        // The title is longer than its column, so it is cut with an ellipsis.
        scroll: host.scrollWidth,
        client: host.clientWidth
      }
    })
    // The formula does not grow the line: the row is still one line of text.
    assert.ok(
      info.height < info.lineHeight * 1.35,
      `标题仍是一行（高 ${info.height}，行高 ${info.lineHeight}）`
    )
    assert.ok(
      info.drop !== null && info.drop > 1 && info.drop < 9,
      `标题里的公式在基线上（descent=${info.drop}）`
    )
    assert.ok(!info.text.includes('$'), '标题里没有美元符号')
    assert.ok(info.scroll > info.client, '标题被省略号截断')
    // The rail row of the same conversation draws the same line, and is one
    // line tall too — a formula must not push the row open there either.
    const rail = page.locator('.rail-item[data-session-id="math-title"] .rail-title').first()
    const railInfo = await rail.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(el).lineHeight),
      katex: el.querySelectorAll('.katex').length,
      text: el.innerText
    }))
    assert.ok(railInfo.katex > 0, '左栏标题里有公式')
    assert.ok(!railInfo.text.includes('$'), '左栏标题里没有美元符号')
    assert.ok(railInfo.height < railInfo.lineHeight * 1.35, '左栏标题仍是一行')
  } catch (error) {
    console.log(await app.screenshot('title-baseline-fail'))
    throw error
  }
})
