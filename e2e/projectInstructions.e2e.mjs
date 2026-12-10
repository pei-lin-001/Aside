import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeProjectFolder,
  makeSession,
  projectRow,
  settingsFor,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { ask, launchApp, railRow, waitForIdle } from './harness.mjs'

/**
 * A project's instructions are edited from the rail's project menu, sent after
 * the project sandbox, and read again on every request — so moving a
 * conversation to another project, clearing the box, or restarting the app must
 * all show up in the very next system prompt.
 *
 * Every request in this file goes to the fake server; the system prompt is read
 * from the wire, not from the settings file, so a save that never reaches the
 * request still fails.
 */

const A_RULE = '甲项目的要求：改公式之前先说明用了哪条性质。'
const B_RULE = '乙项目的要求：回答只用中文。'
const B_TYPED = '乙项目的要求：回答只用中文，并列出依据。'

const projectRowEl = (page, name) =>
  page.locator('.rail-project-row').filter({ hasText: name })

/** The rail's 更多 → 项目指令, then wait for the sheet to land on the box. */
async function openProjectInstructions(page, name, id) {
  const row = projectRowEl(page, name)
  await row.hover()
  await row.locator('.rail-more').click()
  const menu = page.locator('.rail-menu')
  await menu.waitFor({ timeout: 5000 })
  await menu.getByRole('menuitem', { name: '项目指令', exact: true }).click()
  await page.waitForFunction(() => !document.querySelector('.rail-menu'), undefined, {
    timeout: 5000
  })
  const box = page.locator(`#project-prompt-${id}`)
  await box.waitFor({ timeout: 5000 })
  await page.waitForFunction(
    (boxId) => document.activeElement?.id === boxId,
    `project-prompt-${id}`,
    { timeout: 5000 }
  )
  return box
}

async function closeSheet(page) {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.sheet'), undefined, {
    timeout: 5000
  })
}

/** Polls projects.json until `check` accepts the project; a save can be mid-write. */
async function waitForProject(userData, id, check, timeout = 10_000) {
  const path = join(userData, 'projects.json')
  const until = Date.now() + timeout
  let last
  while (Date.now() < until) {
    try {
      const projects = JSON.parse(await readFile(path, 'utf8'))
      last = projects.find((project) => project.id === id)
      if (last && check(last)) return last
    } catch {
      // Atomic write in flight; read again.
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.fail(`项目 ${id} 没有按预期落盘：${JSON.stringify(last)}`)
}

/** One question, then the system prompt the fake server actually received. */
async function askAndSystem(app, page, text) {
  app.fake.default({ text: '收到。', chunks: 1 })
  const before = app.fake.turns().length
  await ask(page, text)
  // The composer clears before the capability probe finishes; waiting for the
  // turn itself keeps the read from landing in that gap.
  const until = Date.now() + 10_000
  while (app.fake.turns().length <= before && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await waitForIdle(page)
  const turn = app.fake.turns().at(-1)
  assert.ok(turn, '有一次真实回合')
  assert.equal(turn.body.messages[0].role, 'system')
  return turn.body.messages[0].content
}

test('项目指令：行菜单编辑、清空、随对话移动、重启还在，普通对话不带', { timeout: 120_000 }, async (t) => {
  const rootA = await makeProjectFolder('instructions-a')
  const rootB = await makeProjectFolder('instructions-b')
  const first = await launchApp({
    label: 'project-instructions',
    seed: async ({ userData, fake }) => {
      await mkdir(userData, { recursive: true })
      // One write: writeProject() owns the whole file, so two projects would
      // otherwise replace each other.
      await writeFile(
        join(userData, 'projects.json'),
        JSON.stringify(
          [
            projectRow({ id: 'pa', name: '甲项目', root: rootA, createdAt: 1 }),
            { ...projectRow({ id: 'pb', name: '乙项目', root: rootB, createdAt: 2 }), instructions: B_RULE }
          ],
          null,
          2
        )
      )
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(
        userData,
        makeSession({ id: 'conv-a', title: '甲对话', projectId: 'pa' })
      )
      await writeSession(userData, makeSession({ id: 'conv-loose', title: '散对话' }))
    }
  })
  // A failure before the restart still has to close this app, or the test
  // process (and the fake server) would stay alive after the assertion.
  t.after(() => first.close())
  let second
  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await page.locator('.rail-item[data-session-id="conv-a"] .rail-open').click()
    await page.waitForSelector('.composer-page', { timeout: 10000 })

    // 1. The menu deep-links to the editor, focused, and what is typed there
    //    reaches the next request of the project's conversation.
    const box = await openProjectInstructions(page, '甲项目', 'pa')
    assert.equal(
      await page.locator('.sheet-nav-item.is-current').innerText(),
      '指令',
      '深链落在指令页'
    )
    assert.equal(await box.inputValue(), '', '还没有指令')
    await box.fill(A_RULE)
    await waitForProject(first.userData, 'pa', (project) => project.instructions === A_RULE)
    await closeSheet(page)

    const withA = await askAndSystem(first, page, '第一问')
    assert.match(withA, /你在项目文件夹里工作/, '项目对话带沙箱')
    assert.ok(withA.includes(A_RULE), 'system prompt 带着刚写的项目指令')

    // 2. An emptied box removes the block on the very next request.
    const emptied = await openProjectInstructions(page, '甲项目', 'pa')
    assert.equal(await emptied.inputValue(), A_RULE, '编辑框显示原文')
    await emptied.fill('')
    await waitForProject(first.userData, 'pa', (project) => !('instructions' in project))
    await closeSheet(page)

    const withoutA = await askAndSystem(first, page, '第二问')
    assert.equal(withoutA.includes(A_RULE), false, '清空后不再发送那段指令')

    // 3. Moving the conversation reads the new project's instructions, not the
    //    old project's — no cached copy on the session.
    await railRow(page, 'conv-a').hover()
    await railRow(page, 'conv-a').locator('.rail-more').click()
    await page.locator('.rail-menu').waitFor({ timeout: 5000 })
    await page.getByRole('menuitem', { name: '移到项目', exact: true }).hover()
    const submenu = page.getByRole('menu', { name: '移到项目' })
    await submenu.waitFor({ timeout: 5000 })
    await submenu.getByRole('menuitem', { name: '乙项目', exact: true }).click()
    await page.waitForFunction(() => !document.querySelector('.rail-menu'), undefined, {
      timeout: 5000
    })
    await page.waitForFunction(
      () => {
        const row = document.querySelector('.rail-item[data-session-id="conv-a"]')
        const project = [...document.querySelectorAll('.rail-project-row')].find((node) =>
          node.textContent?.includes('乙项目')
        )
        return Boolean(
          row &&
            project &&
            row.closest('.disclose') === project.parentElement?.querySelector('.disclose')
        )
      },
      undefined,
      { timeout: 5000 }
    )

    const withB = await askAndSystem(first, page, '第三问')
    assert.ok(withB.includes(B_RULE), '移到乙项目后用乙项目的指令')
    assert.equal(withB.includes(A_RULE), false, '甲项目的指令不出现')

    // 4. An in-app edit survives a restart: the editor shows the stored text and
    //    the next request carries it.
    const bBox = await openProjectInstructions(page, '乙项目', 'pb')
    assert.equal(await bBox.inputValue(), B_RULE, '乙项目已有指令')
    await bBox.fill(B_TYPED)
    await waitForProject(first.userData, 'pb', (project) => project.instructions === B_TYPED)
    await closeSheet(page)
    const beforeRestart = await askAndSystem(first, page, '重启前')
    assert.ok(beforeRestart.includes(B_TYPED), '重启前的请求带着编辑后的指令')

    await first.close()
    second = await launchApp({
      label: 'project-instructions-restart',
      dataDir: first.userData,
      // The harness starts a new fake server on a new port; the profile keeps
      // everything else (projects, instructions, sessions) exactly as it was.
      seed: async ({ userData, fake }) => {
        const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'))
        settings.providers = settings.providers.map((provider) => ({
          ...provider,
          baseURL: fake.baseURL
        }))
        await writeSettings(userData, settings)
      }
    })
    t.after(() => second.close())
    const page2 = second.page
    await page2.waitForSelector('.rail-mark', { timeout: 20000 })
    await page2.locator('.rail-item[data-session-id="conv-a"] .rail-open').click()
    await page2.waitForSelector('.composer-page', { timeout: 10000 })

    const afterRestartBox = await openProjectInstructions(page2, '乙项目', 'pb')
    assert.equal(await afterRestartBox.inputValue(), B_TYPED, '重启后编辑框是原文')
    assert.equal(
      await page2.evaluate(() => document.activeElement?.id),
      'project-prompt-pb',
      '重启后深链仍然聚焦到该项目'
    )
    await closeSheet(page2)
    const afterRestart = await askAndSystem(second, page2, '重启后')
    assert.ok(afterRestart.includes(B_TYPED), '重启后的请求仍带着指令')

    // 5. A conversation with no project sends no project instructions at all.
    await page2.locator('.rail-item[data-session-id="conv-loose"] .rail-open').click()
    await page2.waitForSelector('.composer-page', { timeout: 10000 })
    const loose = await askAndSystem(second, page2, '没有项目的问题')
    assert.equal(loose.includes(B_TYPED), false, '普通对话不带乙项目的指令')
    assert.equal(loose.includes(A_RULE), false, '普通对话不带甲项目的指令')
    assert.equal(loose.includes('你在项目文件夹里工作'), false, '普通对话连沙箱都没有')
  } catch (error) {
    console.log(await first.screenshot('project-instructions-fail'))
    if (second) console.log(await second.screenshot('project-instructions-restart-fail'))
    throw error
  }
})
