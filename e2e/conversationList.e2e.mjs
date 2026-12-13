import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  E2E_DIR,
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, launchApp, railRow, switchTo, waitForIdle, waitForReply } from './harness.mjs'

/**
 * The conversation row's 更多 menu, pinning and inline renaming.
 *
 * Everything here goes through the reader's own entry points: a real hover, a
 * real right-click, real keys, and a relaunch on the same userData for what
 * has to survive the process. The list is seeded with long titles, because a
 * short one never meets the 更多 button.
 */

const LONG = '关于二次型与特征值判定的一份很长很长的讨论记录 $Q(x)=x^{\\mathsf T}Ax$'
const SECOND = '第二条：把合同变换、惯性定理和正定性判据从头理一遍，顺便比较两种配方'
const THIRD = '第三条'
const PROJECT_OLD = '项目里的旧对话，标题也很长，长到需要在左栏里被截断'
const PROJECT_NEW = '项目里的新对话'

const WITH_MESSAGE = {
  u1: { id: 'u1', role: 'user', content: '一段值得留下的问题', createdAt: 1 },
  a1: { id: 'a1', role: 'assistant', content: '一段值得留下的回答', createdAt: 2 }
}

/** Deterministic recency: the last seeded session is the newest. */
const ago = (seconds) => Date.now() - seconds * 1000

const A_NODES = {
  u0: { id: 'u0', role: 'user', content: '关于二次型的问题', createdAt: 1 },
  a0: { id: 'a0', role: 'assistant', content: '关于二次型的回答', createdAt: 2 }
}

async function seedRail({ userData, fake, folder }, theme = 'system') {
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.preferences = { theme }
  await writeSettings(userData, settings)
  await writeProject(userData, projectRow({ id: 'p1', name: '项目甲', root: folder }))
  await writeSession(
    userData,
    makeSession({
      id: 'a',
      title: LONG,
      nodes: A_NODES,
      nodeIds: ['u0', 'a0'],
      createdAt: ago(60),
      updatedAt: ago(60)
    })
  )
  await writeSession(
    userData,
    makeSession({ id: 'b', title: SECOND, createdAt: ago(50), updatedAt: ago(50) })
  )
  await writeSession(userData, makeSession({ id: 'c', title: THIRD, createdAt: ago(40), updatedAt: ago(40) }))
  await writeSession(
    userData,
    makeSession({ id: 'p-old', title: PROJECT_OLD, projectId: 'p1', createdAt: ago(70), updatedAt: ago(70) })
  )
  await writeSession(
    userData,
    makeSession({ id: 'p-new', title: PROJECT_NEW, projectId: 'p1', createdAt: ago(30), updatedAt: ago(30) })
  )
  await writeSession(
    userData,
    makeSession({
      id: 'full',
      title: '有内容的对话',
      nodes: WITH_MESSAGE,
      nodeIds: ['u1', 'a1'],
      createdAt: ago(20),
      updatedAt: ago(20)
    })
  )
  await writeSession(userData, makeSession({ id: 'empty', title: '空对话', createdAt: ago(10), updatedAt: ago(10) }))
}

const MOVE_NODES = {
  u1: { id: 'u1', role: 'user', content: '一个值得留下问题', createdAt: 1 },
  a1: { id: 'a1', role: 'assistant', content: '一个值得留下回答', createdAt: 2 }
}

/** Two projects with real folders (A has notes.md), and one loose conversation. */
async function seedMove({ userData, fake, folder }, theme = 'system') {
  const settings = settingsFor({ baseURL: fake.baseURL })
  settings.preferences = { theme }
  await writeSettings(userData, settings)
  const second = await makeProjectFolder('move-project-b')
  await mkdir(userData, { recursive: true })
  await writeFile(
    join(userData, 'projects.json'),
    JSON.stringify(
      [
        projectRow({ id: 'pA', name: '项目甲', root: folder }),
        projectRow({ id: 'pB', name: '项目乙', root: second })
      ],
      null,
      2
    )
  )
  await writeSession(
    userData,
    makeSession({
      id: 'move-me',
      title: '要从这里搬走的对话',
      nodes: MOVE_NODES,
      nodeIds: ['u1', 'a1'],
      createdAt: ago(60),
      updatedAt: ago(60)
    })
  )
  await writeSession(
    userData,
    makeSession({
      id: 'inside-a',
      title: '本来就在项目甲里的对话',
      projectId: 'pA',
      nodes: MOVE_NODES,
      nodeIds: ['u1', 'a1'],
      createdAt: ago(50),
      updatedAt: ago(50)
    })
  )
  return { secondRoot: second }
}

async function bootMove(t, label, theme = 'system') {
  const app = await launchApp({ label, seed: (paths) => seedMove(paths, theme) })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  return app
}

const projectRowEl = (page, name) =>
  page.locator('.rail-project-row').filter({ hasText: name })

const projectDisclose = (page, name) => projectRowEl(page, name).locator('..').locator('.disclose')

async function openSubmenu(page, id) {
  await openMenu(page, id)
  const parent = page.getByRole('menuitem', { name: '移到项目', exact: true })
  await parent.hover()
  const submenu = page.getByRole('menu', { name: '移到项目' })
  await submenu.waitFor({ timeout: 3000 })
  return submenu
}

async function underProject(page, id, name) {
  return page.evaluate(
    ([sessionId, projectName]) => {
      const row = document.querySelector(`.rail-item[data-session-id="${sessionId}"]`)
      const project = [...document.querySelectorAll('.rail-project-row')].find((node) =>
        node.textContent?.includes(projectName)
      )
      return Boolean(
        row && project && row.closest('.disclose') === project.parentElement?.querySelector('.disclose')
      )
    },
    [id, name]
  )
}

async function waitSingleRow(page, id) {
  await page.waitForFunction(
    (sessionId) => document.querySelectorAll(`.rail-item[data-session-id="${sessionId}"]`).length === 1,
    id,
    { timeout: 5000 }
  )
}

function toolOutputs(app) {
  const turn = app.fake.chats().filter((request) =>
    (request.body?.messages ?? []).some((message) => message.role === 'tool')
  )
  const last = turn.at(-1)
  return (last?.body?.messages ?? [])
    .filter((message) => message.role === 'tool')
    .map((message) => String(message.content))
}

async function boot(t, label, theme = 'system') {
  const app = await launchApp({
    label,
    seed: (paths) => seedRail(paths, theme)
  })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  return app
}

/** Wait until the app has remembered which conversation the reader is in. */
async function waitForActive(userData, id) {
  const path = join(userData, 'settings.json')
  const deadline = Date.now() + 8000
  while (Date.now() < deadline) {
    try {
      if (JSON.parse(await readFile(path, 'utf8')).activeSessionId === id) return
    } catch {
      // The settings debounce may still be running.
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.fail(`设置里没有记住当前对话 ${id}`)
}

/** Wait until the session file itself carries what the reader just did. */
async function waitForStored(userData, id, check) {
  const path = join(userData, 'sessions', `${id}.json`)
  const deadline = Date.now() + 8000
  let last
  while (Date.now() < deadline) {
    try {
      last = JSON.parse(await readFile(path, 'utf8'))
      if (check(last)) return last
    } catch {
      // The atomic save may be between the temp file and the rename.
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.fail(`会话 ${id} 没有按预期落盘：${JSON.stringify(last)}`)
}

const menu = (page) => page.locator('.rail-menu')
const item = (page, name) => page.getByRole('menuitem', { name, exact: true })
const more = (page, id) => railRow(page, id).locator('.rail-more')
const title = (page, id) => railRow(page, id).locator('.rail-title')

async function openMenu(page, id) {
  await railRow(page, id).hover()
  await more(page, id).click()
  await menu(page).waitFor({ timeout: 3000 })
}

async function calm(page) {
  await page
    .waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running'), undefined, {
      timeout: 4000
    })
    .catch(() => undefined)
  await page.waitForTimeout(120)
}

/** Seeded order, read from the DOM: loose rows and one project's nested rows. */
function rowIds(page, nested = false) {
  return page.$$eval(`.rail-item${nested ? '.rail-item-nested' : ':not(.rail-item-nested)'}`, (rows) =>
    rows.map((row) => row.getAttribute('data-session-id'))
  )
}

test('双击标题改名：输入框里是原文，Enter 后标题和页头都换了，重启仍在', async (t) => {
  const first = await boot(t, 'list-rename')
  const page = first.page
  try {
    await switchTo(page, 'a')
    await title(page, 'a').dblclick()
    const input = railRow(page, 'a').locator('.rail-title-input')
    await input.waitFor({ timeout: 3000 })
    // The raw source, not the typeset formula: the reader edits what is stored.
    assert.equal(await input.inputValue(), LONG, '输入框里是原始标题')
    assert.equal(await input.evaluate((node) => node.selectionStart), 0)
    assert.equal(
      await input.evaluate((node) => node.selectionEnd),
      LONG.length,
      '一打开就全选'
    )

    await page.keyboard.type('我的新标题')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('.rail-item[data-session-id="a"] .rail-title')?.textContent === '我的新标题',
      undefined,
      { timeout: 3000 }
    )
    assert.equal((await page.locator('.page-title').innerText()).trim(), '我的新标题', '页头跟着换')
    await waitForStored(first.userData, 'a', (session) => session.title === '我的新标题')
    await waitForActive(first.userData, 'a')

    // The same userData, a new process: the name is on disk, not only in state.
    await first.close()
    const second = await launchApp({ label: 'list-rename-restart', dataDir: first.userData })
    t.after(() => second.close())
    const page2 = second.page
    await page2.waitForSelector('.rail-mark', { timeout: 20000 })
    await page2.waitForFunction(
      () => document.querySelector('.rail-item[data-session-id="a"] .rail-title')?.textContent === '我的新标题',
      undefined,
      { timeout: 10000 }
    )
    assert.equal((await page2.locator('.page-title').innerText()).trim(), '我的新标题', '重启后页头仍是新标题')
  } catch (error) {
    console.log(await first.screenshot('list-rename-fail'))
    throw error
  }
})

test('Escape 取消改名；空标题保留旧的', async (t) => {
  const app = await boot(t, 'list-cancel')
  const page = app.page
  try {
    await switchTo(page, 'a')
    await title(page, 'a').dblclick()
    const input = railRow(page, 'a').locator('.rail-title-input')
    await input.waitFor({ timeout: 3000 })
    await page.keyboard.type('写了一半')
    await page.keyboard.press('Escape')
    await input.waitFor({ state: 'detached', timeout: 3000 })
    const afterEscape = (await title(page, 'a').innerText()).trim()
    assert.match(afterEscape, /关于二次型/, 'Escape 不保存')
    assert.doesNotMatch(afterEscape, /写了一半/)
    assert.match((await page.locator('.page-title').innerText()).trim(), /关于二次型/, '页头也没变')

    await title(page, 'a').dblclick()
    await input.waitFor({ timeout: 3000 })
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    assert.equal(await input.inputValue(), '')
    await page.keyboard.press('Enter')
    await input.waitFor({ state: 'detached', timeout: 3000 })
    const afterEmpty = (await title(page, 'a').innerText()).trim()
    assert.match(afterEmpty, /关于二次型/, '空标题不落盘')
    assert.doesNotMatch(afterEmpty, /写了一半/)
  } catch (error) {
    console.log(await app.screenshot('list-cancel-fail'))
    throw error
  }
})

test('生成中改名：流结束后和重启后都是读者的标题，模型标题不覆盖', async (t) => {
  const first = await boot(t, 'list-rename-stream')
  const page = first.page
  try {
    await switchTo(page, 'a')
    // The naming request (sent when the answer finishes) has a title ready;
    // the slow stream is the turn the reader is watching.
    first.fake.default({ text: '模型起的标题', chunks: 2, delay: 10 })
    first.fake.plan({ text: '一段慢慢流出来的回答。'.repeat(30), chunks: 14, delay: 260 })
    await ask(page, '一边生成一边改名')
    await waitForReply(page)
    await railRow(page, 'a').locator('.spinner').waitFor({ timeout: 5000 })

    await title(page, 'a').dblclick()
    const input = railRow(page, 'a').locator('.rail-title-input')
    await input.waitFor({ timeout: 3000 })
    await page.keyboard.type('读者自己的标题')
    await page.keyboard.press('Enter')
    await input.waitFor({ state: 'detached', timeout: 3000 })
    await waitForIdle(page, 30000)

    // The rename marked the session named before the answer ended, so the
    // title model never got a turn: one chat, the reader's question.
    await page.waitForTimeout(600)
    assert.equal(first.fake.chats().length, 1, '改名后没有再发命名请求')
    assert.equal((await title(page, 'a').innerText()).trim(), '读者自己的标题', '模型标题没有换回来')
    assert.equal((await page.locator('.page-title').innerText()).trim(), '读者自己的标题')

    await waitForStored(first.userData, 'a', (session) => session.title === '读者自己的标题')
    await waitForActive(first.userData, 'a')
    await first.close()
    const second = await launchApp({ label: 'list-rename-stream-restart', dataDir: first.userData })
    t.after(() => second.close())
    const page2 = second.page
    await page2.waitForSelector('.rail-mark', { timeout: 20000 })
    await page2.waitForFunction(
      () =>
        document.querySelector('.rail-item[data-session-id="a"] .rail-title')?.textContent ===
        '读者自己的标题',
      undefined,
      { timeout: 10000 }
    )
    assert.equal((await page2.locator('.page-title').innerText()).trim(), '读者自己的标题', '重启后仍是读者的标题')
  } catch (error) {
    console.log(await first.screenshot('list-rename-stream-fail'))
    throw error
  }
})

test('编辑标题时后台生成结束：列表顺序冻结，输入框不动；提交后才重排', async (t) => {
  const app = await boot(t, 'list-edit-freeze')
  const page = app.page
  try {
    // B streams slowly, then the reader leaves for A and starts renaming it.
    await switchTo(page, 'b')
    app.fake.plan({ text: '后台慢慢写完的回答。'.repeat(40), chunks: 16, delay: 300 })
    await ask(page, '后台问题')
    await waitForReply(page)
    await railRow(page, 'b').locator('.spinner').waitFor({ timeout: 5000 })
    await switchTo(page, 'a')

    await title(page, 'a').dblclick()
    const input = railRow(page, 'a').locator('.rail-title-input')
    await input.waitFor({ timeout: 3000 })
    const before = await input.boundingBox()
    const orderBefore = await rowIds(page)
    assert.notEqual(orderBefore[0], 'b', '编辑刚开始时 B 还不在组首')

    // B finishes while the field is open: its updatedAt jumps to now, which is
    // exactly the re-order the frozen list must keep out from under the caret.
    await page.waitForFunction(
      () => !document.querySelector('.rail-item[data-session-id="b"] .spinner'),
      undefined,
      { timeout: 20000 }
    )
    await page.waitForTimeout(700)
    const after = await input.boundingBox()
    assert.ok(
      Math.abs(after.x - before.x) < 0.5 && Math.abs(after.y - before.y) < 0.5,
      `输入框留在原处（${before.x},${before.y} → ${after.x},${after.y}）`
    )
    assert.equal(
      await input.evaluate((node) => document.activeElement === node),
      true,
      '焦点还在输入框里'
    )
    assert.deepEqual(await rowIds(page), orderBefore, '编辑期间顺序没有变')

    // Cancel: the held order is released, and B is now first as it should be.
    await page.keyboard.press('Escape')
    await input.waitFor({ state: 'detached', timeout: 3000 })
    await page.waitForFunction(
      () => document.querySelector('.rail-item:not(.rail-item-nested)')?.getAttribute('data-session-id') === 'b',
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await app.screenshot('list-edit-freeze-fail'))
    throw error
  }
})

test('置顶：菜单里置顶后排到组首、有针图标，重启仍在；取消置顶恢复顺序', async (t) => {
  const first = await boot(t, 'list-pin')
  const page = first.page
  try {
    assert.deepEqual(await rowIds(page), ['empty', 'full', 'c', 'b', 'a'], '初始按最近更新排序')
    await openMenu(page, 'a')
    assert.equal(await item(page, '置顶').count(), 1)

    // Watch the row from before the pin: a sibling move must be sampled on its
    // way up, not only at the start and the end. A remount or a snapped order
    // would show its final position on the first frame that differs.
    await page.evaluate((id) => {
      window.__pinSamples = []
      window.__pinDone = false
      const started = performance.now()
      const tick = () => {
        const node = document.querySelector(`.rail-item[data-session-id="${id}"]`)
        if (node) {
          window.__pinSamples.push({
            top: node.getBoundingClientRect().top,
            at: performance.now() - started
          })
        }
        if (performance.now() - started < 1300) requestAnimationFrame(tick)
        else window.__pinDone = true
      }
      requestAnimationFrame(tick)
    }, 'a')
    await item(page, '置顶').click()
    await menu(page).waitFor({ state: 'detached', timeout: 3000 })
    await page.waitForFunction(() => window.__pinDone, undefined, { timeout: 5000 })
    const samples = await page.evaluate(() => window.__pinSamples)
    const firstTop = samples[0].top
    const lastTop = samples.at(-1).top
    assert.ok(lastTop < firstTop - 40, `置顶后行确实向上移动（${firstTop} → ${lastTop}）`)
    const moved = samples.find((sample) => Math.abs(sample.top - firstTop) > 0.5)
    assert.ok(moved, '行移动了')
    assert.ok(
      Math.abs(moved.top - lastTop) > 2,
      `第一个有位移的帧还没到终点（${moved.top} / 终点 ${lastTop}）`
    )
    const midway = samples.filter((sample) => sample.top < firstTop - 1 && sample.top > lastTop + 1)
    assert.ok(midway.length >= 2, `中途有过渡位置（${midway.length} 帧）`)
    const pinnedGroup = await railRow(page, 'a').evaluate((node) => {
      const before = [...document.querySelectorAll('.rail-group')].filter(
        (group) => group.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING
      )
      return before.at(-1)?.querySelector('.rail-label-text')?.textContent ?? null
    })
    assert.equal(pinnedGroup, '置顶', '置顶行落在置顶组')

    await page.waitForFunction(
      (id) => document.querySelector('.rail-item:not(.rail-item-nested)')?.getAttribute('data-session-id') === id,
      'a',
      { timeout: 5000 }
    )
    await calm(page)
    assert.deepEqual(await rowIds(page), ['a', 'empty', 'full', 'c', 'b'], '置顶行排到组首')
    assert.equal(await railRow(page, 'a').locator('.rail-pin').count(), 1, '有针图标')

    // A group of its own: the project's pinned row also comes first inside it.
    await openMenu(page, 'p-old')
    await item(page, '置顶').click()
    await menu(page).waitFor({ state: 'detached', timeout: 3000 })
    await page.waitForFunction(
      (id) => document.querySelector('.rail-item-nested')?.getAttribute('data-session-id') === id,
      'p-old',
      { timeout: 5000 }
    )
    await calm(page)
    assert.deepEqual(await rowIds(page, true), ['p-old', 'p-new'], '项目组里也排第一')

    await waitForStored(first.userData, 'a', (session) => session.pinnedAt !== undefined)
    await waitForStored(first.userData, 'p-old', (session) => session.pinnedAt !== undefined)
    await first.close()
    const second = await launchApp({ label: 'list-pin-restart', dataDir: first.userData })
    t.after(() => second.close())
    const page2 = second.page
    await page2.waitForSelector('.rail-mark', { timeout: 20000 })
    await page2.waitForFunction(
      () => document.querySelector('.rail-item:not(.rail-item-nested)')?.getAttribute('data-session-id') === 'a',
      undefined,
      { timeout: 10000 }
    )
    assert.equal((await railRow(page2, 'a').locator('.rail-pin').count()), 1, '重启后针还在')
    assert.deepEqual(await rowIds(page2, true), ['p-old', 'p-new'], '项目组顺序也在')

    await openMenu(page2, 'a')
    assert.equal(await item(page2, '取消置顶').count(), 1)
    await item(page2, '取消置顶').click()
    await menu(page2).waitFor({ state: 'detached', timeout: 3000 })
    await page2.waitForFunction(
      (id) => document.querySelector('.rail-item:not(.rail-item-nested)')?.getAttribute('data-session-id') === id,
      'empty',
      { timeout: 5000 }
    )
    await calm(page2)
    assert.deepEqual(await rowIds(page2), ['empty', 'full', 'c', 'b', 'a'], '取消置顶恢复按时间排序')
    assert.equal(await railRow(page2, 'a').locator('.rail-pin').count(), 0, '针图标消失')
  } catch (error) {
    console.log(await first.screenshot('list-pin-fail'))
    throw error
  }
})

test('右键打开同一个菜单；删除立刻发生，撤销带回对话', async (t) => {
  const app = await boot(t, 'list-delete')
  const page = app.page
  try {
    const box = await railRow(page, 'full').boundingBox()
    await railRow(page, 'full').click({ button: 'right', position: { x: 40, y: box.height / 2 } })
    await menu(page).waitFor({ timeout: 3000 })
    await calm(page)
    assert.equal(await item(page, '重命名').count(), 1)
    const at = await menu(page).boundingBox()
    assert.ok(
      Math.abs(at.x - (box.x + 40)) < 2 && Math.abs(at.y - (box.y + box.height / 2)) < 2,
      `菜单开在指针处（指针 ${box.x + 40},${box.y + box.height / 2}；菜单 ${at.x},${at.y}）`
    )

    await item(page, '删除').click()
    await page.waitForFunction(() => !document.querySelector('[data-session-id="full"]'), undefined, {
      timeout: 5000
    })
    assert.equal(await page.locator('.confirm').count(), 0, '有内容的对话也不再问')
    assert.match(await page.locator('.notice-text').innerText(), /已删除「有内容的对话」/)
    await page.locator('.notice-action').click()
    await page.waitForSelector('[data-session-id="full"]')
    assert.equal(await railRow(page, 'full').count(), 1, '撤销后对话还在')

    await openMenu(page, 'empty')
    await item(page, '删除').click()
    await page.waitForFunction(() => !document.querySelector('[data-session-id="empty"]'), undefined, {
      timeout: 5000
    })
    assert.equal(await page.locator('.confirm').count(), 0, '空对话不弹确认')
  } catch (error) {
    console.log(await app.screenshot('list-delete-fail'))
    throw error
  }
})

test('几何：更多按钮占旧删除位，标题不让位，菜单项各自命中，输入框与标题同线', async (t) => {
  const app = await boot(t, 'list-geometry')
  const page = app.page
  try {
    await railRow(page, 'a').hover()
    await calm(page)
    const moreBox = await more(page, 'a').boundingBox()
    const rowBox = await railRow(page, 'a').boundingBox()
    // The project group's 更多 is the other row-level action button; both rows
    // use the same control so the rail has one size for it.
    const projectMore = await page
      .locator('.rail-project-row .rail-more')
      .first()
      .boundingBox()
    assert.ok(Math.abs(moreBox.width - projectMore.width) < 0.5, '与项目行按钮同宽')
    assert.ok(Math.abs(moreBox.height - projectMore.height) < 0.5, '与项目行按钮同高')
    assert.ok(Math.abs(moreBox.y + moreBox.height / 2 - (rowBox.y + rowBox.height / 2)) < 0.5, '垂直居中')
    // The old trash sat 2px inside the row; the 更多 button keeps that slot.
    assert.ok(Math.abs(rowBox.x + rowBox.width - 2 - (moreBox.x + moreBox.width)) < 0.5, '右沿是旧的槽位')

    const titleBox = await title(page, 'a').boundingBox()
    assert.ok(titleBox.x + titleBox.width <= moreBox.x + 0.5, `悬停时标题不压按钮（${titleBox.x + titleBox.width} > ${moreBox.x}）`)
    assert.equal(await more(page, 'a').evaluate((node) => getComputedStyle(node).opacity), '1')

    await more(page, 'a').click()
    await menu(page).waitFor({ timeout: 3000 })
    await calm(page)
    const misses = await page.evaluate(() => {
      const misses = []
      for (const node of document.querySelectorAll('.rail-menu [role="menuitem"]')) {
        const rect = node.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        if (hit !== node && !node.contains(hit)) misses.push(node.textContent)
      }
      return misses
    })
    assert.deepEqual(misses, [], '每个菜单项的中心都命中自己')
    await page.keyboard.press('Escape')
    await menu(page).waitFor({ state: 'detached', timeout: 3000 })

    await page.mouse.move(5, 300)
    const before = await title(page, 'a').boundingBox()
    const styleBefore = await title(page, 'a').evaluate((node) => {
      const style = getComputedStyle(node)
      return { fontSize: style.fontSize, lineHeight: style.lineHeight }
    })
    await title(page, 'a').dblclick()
    const input = railRow(page, 'a').locator('.rail-title-input')
    await input.waitFor({ timeout: 3000 })
    const after = await input.boundingBox()
    assert.ok(Math.abs(after.x - before.x) <= 1, `左沿相同（${before.x} / ${after.x}）`)
    assert.ok(Math.abs(after.y - before.y) <= 1, `同一行（${before.y} / ${after.y}）`)
    const styleAfter = await input.evaluate((node) => {
      const style = getComputedStyle(node)
      return { fontSize: style.fontSize, lineHeight: style.lineHeight }
    })
    assert.deepEqual(styleAfter, styleBefore, '同字号、同行高，基线因此重合')
  } catch (error) {
    console.log(await app.screenshot('list-geometry-fail'))
    throw error
  }
})

test('截图：菜单、原地编辑、置顶行，静止与悬停，浅色与深色', async (t) => {
  const shots = join(E2E_DIR, 'shots', 'pin')
  await mkdir(shots, { recursive: true })
  const paths = []
  const shoot = async (page, name) => {
    await calm(page)
    const path = join(shots, `${name}.png`)
    await page.screenshot({ path })
    paths.push(path)
  }

  const take = async (page, suffix) => {
    // Menu, at rest then with one item hovered.
    await openMenu(page, 'a')
    await page.mouse.move(4, 300)
    await shoot(page, `menu-rest-${suffix}`)
    await item(page, '取消置顶').hover()
    await shoot(page, `menu-hover-${suffix}`)
    await page.keyboard.press('Escape')
    await menu(page).waitFor({ state: 'detached', timeout: 3000 })

    // Inline edit, at rest (pointer away) then with the row hovered.
    await title(page, 'b').dblclick()
    await railRow(page, 'b').locator('.rail-title-input').waitFor({ timeout: 3000 })
    await page.mouse.move(4, 300)
    await shoot(page, `edit-rest-${suffix}`)
    await railRow(page, 'b').hover()
    await shoot(page, `edit-hover-${suffix}`)
    await page.keyboard.press('Escape')

    // A pinned row, at rest then hovered (the 更多 button appears).
    await page.mouse.move(4, 300)
    await shoot(page, `pinned-rest-${suffix}`)
    await railRow(page, 'a').hover()
    await shoot(page, `pinned-hover-${suffix}`)
  }

  const first = await boot(t, 'list-shots', 'light')
  try {
    assert.equal(
      await first.page.evaluate(() => document.documentElement.dataset.theme),
      'light',
      '浅色已生效'
    )
    await openMenu(first.page, 'a')
    await item(first.page, '置顶').click()
    await menu(first.page).waitFor({ state: 'detached', timeout: 3000 })
    await first.page.waitForFunction(
      () => document.querySelector('.rail-item:not(.rail-item-nested)')?.getAttribute('data-session-id') === 'a',
      undefined,
      { timeout: 5000 }
    )
    await take(first.page, 'light')
    await first.close()

    // The pinned row is on disk; only the appearance changes for the dark pass.
    const dark = settingsFor({ baseURL: 'http://127.0.0.1:9/v1' })
    dark.preferences = { theme: 'dark' }
    await writeSettings(first.userData, dark)
    const second = await launchApp({ label: 'list-shots-dark', dataDir: first.userData })
    t.after(() => second.close())
    const page = second.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.theme),
      'dark',
      '深色已生效'
    )
    await take(page, 'dark')
  } catch (error) {
    console.log(await first.screenshot('list-shots-fail'))
    throw error
  }
  for (const path of paths) console.log(path)
})

test('移到项目：折叠的组会展开，行落到组里，重启仍在', async (t) => {
  const first = await bootMove(t, 'list-move-in')
  const page = first.page
  try {
    await projectRowEl(page, '项目甲').locator('.rail-chevron-end').click()
    await page.waitForFunction(
      () => {
        const row = [...document.querySelectorAll('.rail-project-row')].find((node) =>
          node.textContent?.includes('项目甲')
        )
        return Boolean(row) && !row.parentElement?.querySelector('.disclose')?.classList.contains('is-open')
      },
      undefined,
      { timeout: 3000 }
    )

    const submenu = await openSubmenu(page, 'move-me')
    await submenu.getByRole('menuitem', { name: '项目甲', exact: true }).click()
    await page.waitForFunction(
      () => !document.querySelector('.rail-menu'),
      undefined,
      { timeout: 3000 }
    )
    await waitSingleRow(page, 'move-me')
    assert.equal(await underProject(page, 'move-me', '项目甲'), true, '行在项目甲的组里')
    assert.match(await projectDisclose(page, '项目甲').getAttribute('class'), /is-open/, '组已展开')

    await waitForStored(first.userData, 'move-me', (session) => session.projectId === 'pA')
    await first.close()
    const second = await launchApp({ label: 'list-move-in-restart', dataDir: first.userData })
    t.after(() => second.close())
    const page2 = second.page
    await page2.waitForSelector('.rail-mark', { timeout: 20000 })
    await page2.waitForFunction(
      () => Boolean(document.querySelector('.rail-item[data-session-id="move-me"]')),
      undefined,
      { timeout: 10000 }
    )
    assert.equal(await underProject(page2, 'move-me', '项目甲'), true, '重启后仍在项目甲里')
  } catch (error) {
    console.log(await first.screenshot('list-move-in-fail'))
    throw error
  }
})

test('移动后的下一轮在新项目根里跑工具：移动前同一个调用报没有项目目录', async (t) => {
  const app = await bootMove(t, 'list-move-scope')
  const page = app.page
  try {
    await switchTo(page, 'move-me')
    assert.equal(await page.locator('[aria-label="权限模式"]').count(), 0, '松散对话没有权限选择器')

    app.fake.plan(
      {
        text: '我先读一下。',
        chunks: 1,
        toolCalls: [{ id: 'read-before', name: 'read', args: { path: 'notes.md' } }]
      },
      { text: '读不到。', chunks: 2 }
    )
    await ask(page, '读一下 notes.md')
    await waitForIdle(page)
    assert.match(toolOutputs(app).at(-1) ?? '', /没有项目目录/, '移动前的文件工具被拒')

    const submenu = await openSubmenu(page, 'move-me')
    await submenu.getByRole('menuitem', { name: '项目甲', exact: true }).click()
    await page.waitForFunction(
      () => !document.querySelector('.rail-menu'),
      undefined,
      { timeout: 3000 }
    )
    assert.equal(await page.locator('[aria-label="权限模式"]').count(), 1, '移动后出现权限选择器')

    app.fake.plan(
      {
        text: '我再读一下。',
        chunks: 1,
        toolCalls: [{ id: 'read-after', name: 'read', args: { path: 'notes.md' } }]
      },
      { text: '读到了。', chunks: 2 }
    )
    await ask(page, '现在再读 notes.md')
    await waitForIdle(page)
    assert.match(toolOutputs(app).at(-1) ?? '', /线性代数/, '移动后读到项目甲里的文件')
  } catch (error) {
    console.log(await app.screenshot('list-move-scope-fail'))
    throw error
  }
})

test('键盘：↓ 到移到项目、→ 开子菜单、↓ 选择、Enter 移动；Esc 只关子菜单', async (t) => {
  const app = await bootMove(t, 'list-move-keys')
  const page = app.page
  try {
    await openMenu(page, 'move-me')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '移到项目')
    await page.keyboard.press('ArrowRight')
    const submenu = page.getByRole('menu', { name: '移到项目' })
    await submenu.waitFor({ timeout: 3000 })
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '项目甲', '子菜单焦点在第一项')
    await page.keyboard.press('ArrowDown')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '项目乙')
    await page.keyboard.press('Enter')
    await submenu.waitFor({ state: 'detached', timeout: 3000 })
    await page.waitForFunction(
      () => document.querySelector('.rail-item[data-session-id="move-me"]')?.classList.contains('rail-item-nested') === true,
      undefined,
      { timeout: 3000 }
    )
    await waitSingleRow(page, 'move-me')
    assert.equal(await underProject(page, 'move-me', '项目乙'), true, '键盘把对话移到了项目乙')

    // Inside a project now: the submenu lists the other project and 移出项目.
    await openMenu(page, 'move-me')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    await submenu.waitFor({ timeout: 3000 })
    await page.keyboard.press('Escape')
    await submenu.waitFor({ state: 'detached', timeout: 3000 })
    assert.equal(await page.locator('.rail-menu').count(), 1, 'Esc 只关子菜单')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '移到项目', '焦点回到父项')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.rail-menu').count(), 0, '再按 Esc 关闭整个菜单')

    await openMenu(page, 'move-me')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowRight')
    await submenu.waitFor({ timeout: 3000 })
    await page.keyboard.press('ArrowDown')
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '移出项目')
    await page.keyboard.press('Enter')
    await submenu.waitFor({ state: 'detached', timeout: 3000 })
    await page.waitForFunction(
      () => !document.querySelector('.rail-item[data-session-id="move-me"]')?.classList.contains('rail-item-nested'),
      undefined,
      { timeout: 3000 }
    )
    await waitSingleRow(page, 'move-me')
    assert.equal(await railRow(page, 'move-me').evaluate((node) => node.classList.contains('rail-item-nested')), false, '回到对话')
  } catch (error) {
    console.log(await app.screenshot('list-move-keys-fail'))
    throw error
  }
})

test('子菜单几何：贴着父项、每项命中自己、窄窗口里不越界；浅色深色截图', async (t) => {
  const shots = join(E2E_DIR, 'shots', 'pin')
  await mkdir(shots, { recursive: true })
  const paths = []
  const shoot = async (page, name) => {
    await calm(page)
    const path = join(shots, `${name}.png`)
    await page.screenshot({ path })
    paths.push(path)
  }

  const first = await bootMove(t, 'list-move-geometry', 'light')
  try {
    const submenu = await openSubmenu(first.page, 'move-me')
    await calm(first.page)
    const parent = await first.page.getByRole('menuitem', { name: '移到项目', exact: true }).boundingBox()
    const box = await submenu.boundingBox()
    assert.ok(box.x >= parent.x + parent.width - 1, '子菜单在父项右侧')
    assert.ok(Math.abs(box.y - parent.y) <= 1, '与父项同顶')
    const misses = await first.page.evaluate(() => {
      const misses = []
      for (const node of document.querySelectorAll('.rail-menu[aria-label="移到项目"] [role="menuitem"]')) {
        const rect = node.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        if (hit !== node && !node.contains(hit)) misses.push(node.textContent)
      }
      return misses
    })
    assert.deepEqual(misses, [], '每个子菜单项的中心都命中自己')
    await shoot(first.page, 'submenu-light')

    // The menu must still fit after the window is narrowed: flip left or clamp.
    await first.page.keyboard.press('Escape')
    await first.page.keyboard.press('Escape')
    await first.app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(300, 300)
      win.setSize(size.width, size.height)
    }, { width: 360, height: 700 })
    await first.page.waitForFunction(() => window.innerWidth < 420, undefined, { timeout: 5000 })
    const narrow = await openSubmenu(first.page, 'move-me')
    await calm(first.page)
    const narrowBox = await narrow.boundingBox()
    const viewport = await first.page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight
    }))
    assert.ok(narrowBox.x >= 0 && narrowBox.x + narrowBox.width <= viewport.width + 0.5, '横向在窗口内')
    assert.ok(narrowBox.y >= 0 && narrowBox.y + narrowBox.height <= viewport.height + 0.5, '纵向在窗口内')
    await first.close()

    const dark = settingsFor({ baseURL: 'http://127.0.0.1:9/v1' })
    dark.preferences = { theme: 'dark' }
    await writeSettings(first.userData, dark)
    const second = await launchApp({ label: 'list-move-geometry-dark', dataDir: first.userData })
    t.after(() => second.close())
    await second.page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openSubmenu(second.page, 'move-me')
    await shoot(second.page, 'submenu-dark')
  } catch (error) {
    console.log(await first.screenshot('list-move-geometry-fail'))
    throw error
  }
  for (const path of paths) console.log(path)
})
