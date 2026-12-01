import assert from 'node:assert/strict'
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
import { ask, frames, launchApp, settled, switchTo, waitForIdle, waitForReply } from './harness.mjs'

/**
 * The branch bar's list as a tree: every branch, at every depth, is a row the
 * reader can open, and a branch asked inside another hangs under it instead of
 * becoming a group heading of its own.
 *
 * The scenarios build the tree the way a reader does — the answer's fork
 * action, then the branch's own — and click the real rows. The one exception is
 * the file group, which is seeded: opening an aside from a passage needs a file
 * and a selection, and that is `quote.e2e.mjs`'s subject, not this one.
 */

const ANSWER = '因为监督只通过估计结果的再退化完成。'

async function boot(t, label, seed) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, seed ? seed() : makeSession({ id: 'conv-a', title: '分支树' }))
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  await switchTo(page, 'conv-a')
  return { app, page }
}

const listRows = (page) => page.locator('.branch-list .branch-row')
const groupHeads = (page) => page.locator('.branch-list .branch-group-head')

/** The branch column's own composer. */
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

/** The answer's own fork action, in the main column or in the branch column. */
async function forkIn(page, scope, text) {
  await page.locator(`${scope} .msg-reply .fork-glyph`).last().click()
  await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
  await askBranch(page, text)
  await waitForIdle(page)
}

/** Steps back out of a branch to the list and waits for it to settle. */
async function backToList(page) {
  await page.locator('.margin .branch-back').click()
  await page.waitForSelector('.branch-list', { timeout: 5000 })
  await settled(page)
  await frames(page, 3)
}

test('两级分支：一级是行，二级缩进在它下面；组标题跳回它的回答', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'tree-two-levels')
  try {
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主对话的问题：为什么盲设定下监督就够了？')
    await waitForIdle(page)
    await forkIn(page, '.page', '一级分支的问题：那核为什么要归一化？')
    await forkIn(page, '.margin', '二级分支的问题：归一化之后还要除以常数吗？')
    await backToList(page)

    // One group: the branch asked inside the first one did not become a second
    // heading carrying the first one's question.
    assert.equal(await page.locator('.branch-group').count(), 1)
    assert.equal(await groupHeads(page).count(), 1)
    assert.equal(
      await groupHeads(page).first().evaluate((node) => node.tagName),
      'BUTTON',
      '组标题是能点的门'
    )
    assert.equal((await groupHeads(page).first().innerText()).includes('主对话的问题'), true)

    const rows = listRows(page)
    assert.equal(await rows.count(), 2, '一级和二级都各是一行')
    assert.deepEqual(
      await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('title'))),
      ['一级分支的问题：那核为什么要归一化？', '二级分支的问题：归一化之后还要除以常数吗？'],
      '父分支在前，子分支紧跟在它下面'
    )

    // Indentation is the tree's own: one guide cell for the first level, two
    // for the branch asked inside it.
    assert.equal(await rows.nth(0).locator('.tree-guides .tree-cell').count(), 1)
    assert.equal(await rows.nth(1).locator('.tree-guides .tree-cell').count(), 2)
    const labelX = await rows.evaluateAll((nodes) =>
      nodes.map((node) => node.querySelector('.branch-row-label').getBoundingClientRect().x)
    )
    assert.ok(labelX[1] > labelX[0], `二级行缩进在一级右边：${labelX.join(' → ')}`)

    // The level-one row is a door, not a heading: it opens that branch.
    await rows.nth(0).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    assert.equal(await page.locator('.branch-list').count(), 0, '进入分支后离开列表')
    assert.ok((await page.locator('.margin .crumbs').innerText()).includes('一级分支的问题'))

    // Stepping back marks the row the reader came from, and the keyboard walks
    // the heading and every row in the order they are drawn.
    await backToList(page)
    assert.equal(await page.locator('.branch-list .branch-row.is-current').count(), 1)
    assert.equal(
      await page.locator('.branch-list .branch-row.is-current').getAttribute('title'),
      '一级分支的问题：那核为什么要归一化？'
    )
    await page.evaluate(() => document.querySelector('.branch-list').focus())
    const focused = () =>
      page.evaluate(() => {
        const active = document.activeElement
        return `${active?.className ?? ''}｜${active?.getAttribute('title') ?? (active?.textContent ?? '').trim()}`
      })
    await page.keyboard.press('ArrowDown')
    assert.ok((await focused()).includes('主对话的问题'), '↓ 先到组标题')
    await page.keyboard.press('ArrowDown')
    assert.ok((await focused()).includes('一级分支的问题'), '↓ 再到一级行')
    await page.keyboard.press('ArrowDown')
    assert.ok((await focused()).includes('二级分支的问题'), '↓ 再到二级行')
    await page.keyboard.press('ArrowUp')
    assert.ok((await focused()).includes('一级分支的问题'), '↑ 回到一级行')

    // The heading goes back to the answer it names: the main conversation is
    // scrolled to it and washed, the way every other jump is.
    const answerId = await page.evaluate(() =>
      document
        .querySelector('.page .msg-reply')
        ?.closest('[data-node-id]')
        ?.getAttribute('data-node-id')
    )
    await groupHeads(page).first().click()
    await frames(page, 3)
    const jumped = await page.evaluate((id) => {
      const answer = document.querySelector(`[data-node-id="${id}"]`)
      if (!answer) return null
      const box = answer.getBoundingClientRect()
      return {
        washed: answer.classList.contains('is-jump'),
        inView: box.top >= 0 && box.bottom <= window.innerHeight
      }
    }, answerId)
    assert.deepEqual(jumped, { washed: true, inView: true }, '组标题跳到它那条回答')
  } finally {
    await app.close()
  }
})

test('三级分支里回到列表：点一级分支直接进那一层', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'tree-three-levels')
  try {
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主对话的问题')
    await waitForIdle(page)
    await forkIn(page, '.page', '一级的问题')
    await forkIn(page, '.margin', '二级的问题')
    await forkIn(page, '.margin', '三级的问题')
    await backToList(page)

    assert.equal(await page.locator('.branch-group').count(), 1)
    assert.equal(await listRows(page).count(), 3)
    assert.equal(
      await listRows(page).nth(2).locator('.tree-guides .tree-cell').count(),
      3,
      '三级行有三格连线'
    )
    assert.equal(
      await page.locator('.branch-list .branch-row.is-current').getAttribute('title'),
      '三级的问题',
      '刚离开的是三级分支'
    )

    await listRows(page).nth(0).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    const crumbs = await page.locator('.margin .crumbs').innerText()
    assert.ok(crumbs.includes('一级的问题'), `进的是一级分支：${crumbs}`)
    assert.ok(!crumbs.includes('三级的问题'))
  } finally {
    await app.close()
  }
})

test('子分支生成中点父分支：父分支打开，子分支继续写完', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'tree-busy-child')
  try {
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主对话的问题')
    await waitForIdle(page)
    await forkIn(page, '.page', '一级的问题')

    // A slow answer in the branch asked inside the first one.
    app.fake.default({
      text: '这是一段写得很慢的回答，用来在生成途中点回父分支。',
      chunks: 12,
      delay: 350
    })
    await page.locator('.margin .msg-reply .fork-glyph').last().click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    await askBranch(page, '二级的问题')
    await waitForReply(page)

    await backToList(page)
    const busy = listRows(page).nth(1)
    assert.deepEqual(
      await busy.evaluate((node) => [
        node.getAttribute('title'),
        Boolean(node.querySelector('.spinner'))
      ]),
      ['二级的问题', true],
      '正在生成的那一行自己转圈'
    )

    await listRows(page).nth(0).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    assert.ok((await page.locator('.margin .crumbs').innerText()).includes('一级的问题'))

    // The run belongs to its thread: the row keeps its spinner until the last
    // frame lands, even though the reader is looking at the parent.
    await backToList(page)
    await page.waitForFunction(
      () => !document.querySelectorAll('.branch-list .branch-row')[1]?.querySelector('.spinner'),
      undefined,
      { timeout: 30_000 }
    )
    await listRows(page).nth(1).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    const text = await page.locator('.margin .msg-reply .prose').last().innerText()
    assert.ok(text.includes('写得很慢的回答'), '离开的那条分支把回答写完了')
  } finally {
    await app.close()
  }
})

test('删除带子分支的分支：整棵子树一起走，栏回到列表', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'tree-delete-subtree')
  try {
    app.fake.default({ text: ANSWER, chunks: 2, delay: 0 })
    await ask(page, '主对话的问题')
    await waitForIdle(page)
    await forkIn(page, '.page', '一级的问题')
    await forkIn(page, '.margin', '二级的问题')
    await forkIn(page, '.margin', '三级的问题')

    // The branch tree is where a branch is deleted; the list is a door, not a
    // place to delete from. Deleting the first level takes the two below it.
    await page.locator('.margin .tree-btn').click()
    await page.waitForSelector('.thread-tree', { timeout: 5000 })
    await page.locator('.thread-tree .thread-tree-del').first().click()
    await page.waitForSelector('.scrim-confirm', { timeout: 5000 })
    assert.ok((await page.locator('.scrim-confirm').innerText()).includes('2 个子分支'))
    await page.locator('.scrim-confirm .btn-danger').click()
    await page.waitForSelector('.thread-tree', { state: 'detached', timeout: 5000 })

    // The column steps back to the list; the whole subtree is gone, and the
    // main conversation still has its own answer.
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    assert.equal(await listRows(page).count(), 0, '子树里的每一行都不在了')
    assert.equal(await groupHeads(page).count(), 0, '组也一起走了')
    assert.equal(await page.locator('.page .msg-reply .prose').count(), 1, '主对话的回答没动')
  } finally {
    await app.close()
  }
})

test('主对话还没有回答：列表为空，新分支不可按', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'tree-no-answer', () =>
    makeSession({
      id: 'conv-a',
      title: '还没有回答',
      nodes: {
        u1: { id: 'u1', role: 'user', content: '刚问出去的问题', createdAt: 1000 }
      },
      threadId: 'th-main',
      nodeIds: ['u1']
    })
  )
  try {
    // The page's own toggle opens the bar; there is no answer to fork from, so
    // the only action is disabled and the list has nothing to show.
    await page.locator('.branch-bar-toggle').click()
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    assert.equal(await page.locator('.branch-empty').innerText(), '暂无')
    assert.equal(await page.locator('.branch-new').isDisabled(), true)
  } finally {
    await app.close()
  }
})

test('只有文件分支：按文件成组，文件分支里的追问挂在它那一行下面', { timeout: 60_000 }, async (t) => {
  const docA = { kind: 'file', projectId: 'p1', path: 'notes/a.md' }
  const docB = { kind: 'file', projectId: 'p1', path: 'notes/b.md' }
  const { app, page } = await boot(t, 'tree-file-groups', () =>
    makeSession({
      id: 'conv-a',
      title: '文件分支',
      nodes: {
        u1: { id: 'u1', role: 'user', content: '主问题', createdAt: 100 },
        a1: { id: 'a1', role: 'assistant', content: '主回答', createdAt: 200 },
        u2: { id: 'u2', role: 'user', content: '这段原文怎么读？', createdAt: 300 },
        a2: { id: 'a2', role: 'assistant', content: '先看主语。', createdAt: 400 },
        u3: { id: 'u3', role: 'user', content: '主语为什么放前面？', createdAt: 500 },
        a3: { id: 'a3', role: 'assistant', content: '因为它是话题。', createdAt: 600 },
        u4: { id: 'u4', role: 'user', content: '整份文件讲了什么？', createdAt: 700 },
        a4: { id: 'a4', role: 'assistant', content: '讲了三件事。', createdAt: 800 }
      },
      threadId: 'th-main',
      nodeIds: ['u1', 'a1'],
      threads: {
        'th-main': { id: 'th-main', parentThreadId: null, nodeIds: ['u1', 'a1'], createdAt: 100 },
        'th-doc-a': {
          id: 'th-doc-a',
          parentThreadId: 'th-main',
          anchor: { kind: 'doc', doc: docA, locator: { kind: 'whole' }, after: 'a1' },
          nodeIds: ['u2', 'a2'],
          createdAt: 300
        },
        'th-doc-a-child': {
          id: 'th-doc-a-child',
          parentThreadId: 'th-doc-a',
          anchor: { kind: 'node', nodeId: 'a2' },
          nodeIds: ['u3', 'a3'],
          createdAt: 500
        },
        'th-doc-b': {
          id: 'th-doc-b',
          parentThreadId: 'th-main',
          anchor: { kind: 'doc', doc: docB, locator: { kind: 'whole' }, after: 'a1' },
          nodeIds: ['u4', 'a4'],
          createdAt: 700
        }
      }
    })
  )
  try {
    await page.locator('.branch-bar-toggle').click()
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    await settled(page)

    const heads = groupHeads(page)
    assert.equal(await page.locator('.branch-group').count(), 2, '两个文件各一组')
    assert.equal(await heads.count(), 2)
    assert.equal(await heads.nth(0).evaluate((node) => node.tagName), 'H3', '文件组标题不是门')
    assert.equal((await heads.nth(0).innerText()).trim(), 'b')
    assert.equal((await heads.nth(1).innerText()).trim(), 'a')

    const rows = listRows(page)
    assert.equal(await rows.count(), 3)
    // The newer file's branch is its own group; the older file's branch carries
    // the question asked inside it, one level in.
    assert.equal(await rows.nth(0).getAttribute('title'), '整份文件讲了什么？')
    assert.equal(await rows.nth(1).getAttribute('title'), '这段原文怎么读？')
    assert.equal(await rows.nth(2).getAttribute('title'), '主语为什么放前面？')
    assert.equal(await rows.nth(2).locator('.tree-guides .tree-cell').count(), 2)

    await rows.nth(1).click()
    await page.waitForSelector('.margin .composer-margin textarea', { timeout: 5000 })
    assert.equal((await page.locator('.margin .branch-doc-path').innerText()).includes('a.md'), true)
  } finally {
    await app.close()
  }
})

test('文件打开时组标题回到主对话：右栏换回对话层并跳到那条回答', { timeout: 90_000 }, async (t) => {
  const folder = await makeProjectFolder('tree-file-head')
  const app = await launchApp({
    label: 'tree-file-head',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'p1', root: folder }))
      await writeSession(
        userData,
        makeSession({
          id: 'conv-a',
          title: '文件旁的分支',
          projectId: 'p1',
          nodes: {
            u1: { id: 'u1', role: 'user', content: '主问题', createdAt: 100 },
            a1: { id: 'a1', role: 'assistant', content: '主回答', createdAt: 200 },
            u2: { id: 'u2', role: 'user', content: '分支的问题', createdAt: 300 },
            a2: { id: 'a2', role: 'assistant', content: '分支的回答', createdAt: 400 }
          },
          threadId: 'th-main',
          nodeIds: ['u1', 'a1'],
          threads: {
            'th-main': { id: 'th-main', parentThreadId: null, nodeIds: ['u1', 'a1'], createdAt: 100 },
            'th-branch': {
              id: 'th-branch',
              parentThreadId: 'th-main',
              anchor: { kind: 'node', nodeId: 'a1' },
              nodeIds: ['u2', 'a2'],
              createdAt: 300
            }
          }
        })
      )
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await switchTo(page, 'conv-a')

    // The bar is open on the list, then a file takes the middle column and the
    // conversation moves to the right column.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+B' : 'Control+Shift+B')
    await page.waitForSelector('.branch-list', { timeout: 5000 })
    await page.locator('[data-browser-anchor="p1"]').click()
    await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
    await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
    await page.waitForSelector('.file-head', { timeout: 5000 })
    // Closing the conversation layer leaves the bar's list beside the file.
    await page.locator('.margin .close').click()
    await page.waitForSelector('.branch-list', { timeout: 5000 })

    // The heading is a door to the conversation, which is not on screen until
    // it is asked for.
    await page.locator('.branch-group-head').click()
    await page.waitForSelector('.margin .composer-margin textarea.composer-input', { timeout: 5000 })
    assert.equal(await page.locator('.branch-list').count(), 0, '栏离开了列表层')
    assert.ok((await page.locator('.margin .crumbs').innerText()).includes('主对话'))
    await frames(page, 3)
    const washed = await page.evaluate(() =>
      document.querySelector('.margin [data-node-id="a1"]')?.classList.contains('is-jump')
    )
    assert.equal(washed, true, '跳到主对话里的那条回答')
  } finally {
    await app.close()
  }
})
