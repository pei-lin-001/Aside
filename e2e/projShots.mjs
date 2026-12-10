import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { promptReserve } from '../src/renderer/src/session.ts'
import {
  E2E_DIR,
  makeProjectFolder,
  makeSession,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { launchApp } from './harness.mjs'

/**
 * The three surfaces this branch adds, in both themes: a project group's menu,
 * the 项目指令 editor it deep-links to, and the divider that says what the
 * context window dropped. Run with ASIDE_E2E_OUT pointing at the build.
 */

const OUT = join(E2E_DIR, 'shots', 'proj')
const FILLER =
  '这一段用来占掉上下文预算，句子写得足够长，但意思并不重要，只是为了让裁剪真的发生。' +
  '再补一句，免得一段太短，预算还没碰到就已经到了最后一条问话。'

function history() {
  const nodes = {}
  const nodeIds = []
  for (let round = 0; round < 6; round++) {
    const userId = `u${round}`
    const answerId = `a${round}`
    nodes[userId] = {
      id: userId,
      role: 'user',
      content: `第 ${round} 个问题。${FILLER}`,
      createdAt: round * 2 + 1
    }
    nodes[answerId] = {
      id: answerId,
      role: 'assistant',
      content: `第 ${round} 个回答。${FILLER}`,
      createdAt: round * 2 + 2
    }
    nodeIds.push(userId, answerId)
  }
  return { nodes, nodeIds }
}

async function shoot(theme) {
  const { nodes, nodeIds } = history()
  const app = await launchApp({
    label: `proj-shots-${theme}`,
    seed: async ({ userData, fake }) => {
      const root = await makeProjectFolder('shots')
      await writeProject(userData, {
        id: 'p1',
        name: '线性代数讲义',
        root,
        createdAt: 1,
        instructions: '只在 notes.md 里改公式；每一步推导都写出用了哪条性质。'
      })
      const settings = settingsFor({ baseURL: fake.baseURL })
      settings.preferences = { theme }
      settings.mainPresetId = 'main'
      settings.presets[0].contextLimit = promptReserve({ root }) + 400
      await writeSettings(userData, settings)
      await writeSession(
        userData,
        makeSession({
          id: 'conv-trim',
          title: '特征值与迹',
          projectId: 'p1',
          nodes,
          nodeIds
        })
      )
    }
  })
  const page = app.page
  try {
    await mkdir(OUT, { recursive: true })
    await page.waitForSelector('.rail-mark', { timeout: 20000 })

    // The project group: hover reveals 更多, the menu opens under it.
    const row = page.locator('.rail-project-row').first()
    await row.hover()
    await row.locator('.rail-more').click()
    await page.waitForSelector('.rail-menu', { timeout: 5000 })
    // The menu's pop is an arrival, not its resting place; shoot after it.
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(OUT, `menu-${theme}.png`) })
    const menu = (await page.locator('.rail-menu').textContent())?.trim()

    // 项目指令 deep-links to the sheet's 指令 page and this project's box.
    await page.locator('.rail-menu-item', { hasText: '项目指令' }).click()
    await page.waitForSelector('#project-prompt-p1', { timeout: 5000 })
    await page.waitForTimeout(300)
    const box = await page.$eval('#project-prompt-p1', (element) => ({
      value: element.value,
      focused: document.activeElement === element,
      tag: element.closest('.prompt-slot')?.querySelector('.slot-tag')?.textContent?.trim()
    }))
    await page.screenshot({ path: join(OUT, `instructions-${theme}.png`) })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.sheet'), undefined, {
      timeout: 5000
    })

    // The thread's divider: what the next send drops.
    await page.locator('.rail-item[data-session-id="conv-trim"] .rail-open').click()
    await page.waitForSelector('.thread-trim', { timeout: 10000 })
    const label = (await page.locator('.thread-trim').textContent())?.trim()
    await page.screenshot({ path: join(OUT, `trim-${theme}.png`) })
    return { menu, box, label }
  } finally {
    await app.close()
  }
}

const light = await shoot('light')
const dark = await shoot('dark')
console.log(JSON.stringify({ light, dark }, null, 2))
