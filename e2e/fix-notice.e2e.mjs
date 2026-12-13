/**
 * 提示条不挡任何可点的东西：它落在页头之下，条本身让指针穿过，只有条里的按钮
 * 接收事件；悬停条里的文字不会暂停自动消失，悬停按钮才暂停。
 *
 * 盘点的 IO-01：导入/导出的提示条盖住了文稿页头的「导出」按钮，鼠标落在提示条
 * 上又让倒计时暂停，按钮可以一直点不到。这里的判据是 elementFromPoint，不是
 * 截图：按钮中心必须命中按钮自己。
 */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { goto, launchApp, settle, unfoldRail } from './harness.mjs'

const SHOTS = '/tmp/aside-e2e/shots/fix-io'

async function shot(app, name) {
  await mkdir(SHOTS, { recursive: true })
  await app.page.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(() => undefined)
}

async function boot(t, label) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const root = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root }))
      await writeManuscript(root, '开题报告', manuscript('开题报告', '正文一句。'))
      await writeFile(join(root, 'notes.md'), '# 笔记\n\n一行。\n')
      return { root }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** 导出一次 Markdown，留下「已导出」那条提示。 */
async function exportMarkdown(app, page) {
  const target = join(app.userData, 'out', '开题报告.md')
  await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
  await page.locator('.manuscript-export').click({ timeout: 10000 })
  await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
  await page.locator('.manuscript-export-menu .library-menu-row', { hasText: 'Markdown' }).click()
  await page.waitForSelector('.notice', { timeout: 15000 })
  await settle(page)
}

/** 每个可点控件的中心命中的是不是它自己，以及是否落在提示条里。 */
async function blockedControls(page) {
  return page.evaluate(() => {
    const inNotice = (element) => Boolean(element?.closest?.('.notice'))
    const controls = [
      ...document.querySelectorAll(
        '.page-head button, .page-head input, .page-head a, .we-bar button'
      )
    ].filter((element) => element.offsetParent && !element.closest('.notice'))
    return controls.map((element) => {
      const box = element.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return {
        name: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 12),
        blocked: inNotice(hit),
        hit: hit === element || element.contains(hit)
      }
    })
  })
}

/** 提示条中心与中栏中心的差：<=1px 才算在中栏里居中。 */
async function centerGap(page) {
  return page.evaluate(() => {
    const notice = document.querySelector('.notice')?.getBoundingClientRect()
    const middle = document.querySelector('[data-landmark="middle"]')?.getBoundingClientRect()
    if (!notice || !middle) return null
    return {
      notice: notice.left + notice.width / 2,
      middle: middle.left + middle.width / 2,
      gap: Math.abs(notice.left + notice.width / 2 - (middle.left + middle.width / 2))
    }
  })
}

test(
  '提示条落在页头之下，指针穿过条本身，只有条里的按钮暂停倒计时',
  { timeout: 120_000 },
  async (t) => {
    const { app, page } = await boot(t, 'fix-notice')
    try {
      await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '开题报告' })
      await page.waitForSelector('.we-page', { timeout: 15000 })
      await exportMarkdown(app, page)

      // 几何：提示条在页头（50px）和文稿工具栏（到 92px）之下。
      const geometry = await page.evaluate(() => {
        const box = document.querySelector('.notice').getBoundingClientRect()
        const heads = [...document.querySelectorAll('.page-head')].map((head) => {
          const rect = head.getBoundingClientRect()
          const controls = [...head.querySelectorAll('button, input, a')]
            .filter((element) => element.offsetParent)
            .map((element) => element.getBoundingClientRect().bottom)
          return { bottom: rect.bottom, controlBottom: Math.max(rect.bottom, ...controls) }
        })
        return { top: box.top, left: box.left, width: box.width, height: box.height, heads }
      })
      assert.ok(geometry.top > 50, `提示条还在页头带里：top=${geometry.top}`)
      const manuscriptGap = await centerGap(page)
      assert.ok(manuscriptGap, '没有量到提示条或中栏')
      assert.ok(
        manuscriptGap.gap <= 1,
        `文稿页提示条中心 ${manuscriptGap.notice} 与中栏中心 ${manuscriptGap.middle} 差 ${manuscriptGap.gap}px`
      )
      for (const head of geometry.heads)
        assert.ok(geometry.top > head.controlBottom, `提示条压着页头控件：top=${geometry.top}`)
      console.log('[geometry]', JSON.stringify(geometry))

      const controls = await blockedControls(page)
      assert.ok(controls.length >= 3, `没有量到页头控件：${JSON.stringify(controls)}`)
      for (const control of controls)
        assert.equal(control.blocked, false, `提示条挡住了「${control.name}」`)
      // 工具栏第一行也被量进来：稿纸的工具栏从页头下面开始，提示条不能落在它的按钮上。
      assert.equal(
        await page.evaluate(() => {
          const notice = document.querySelector('.notice').getBoundingClientRect()
          return [...document.querySelectorAll('.we-bar button')].some((element) => {
            const box = element.getBoundingClientRect()
            return (
              box.left < notice.right &&
              box.right > notice.left &&
              box.top < notice.bottom &&
              box.bottom > notice.top
            )
          })
        }),
        false,
        '提示条与工具栏按钮相交'
      )

      // 条的文字不是表面：那一点应当落到下面的稿纸/页面上，而不是提示条。
      const through = await page.evaluate(() => {
        const text = document.querySelector('.notice-text').getBoundingClientRect()
        const hit = document.elementFromPoint(text.left + text.width / 2, text.top + text.height / 2)
        return { inNotice: Boolean(hit?.closest?.('.notice')), tag: hit?.tagName }
      })
      assert.equal(through.inNotice, false, `提示条自己接住了指针：${through.tag}`)
      await shot(app, 'notice-below-head')

      // 悬停条里的文字不暂停：一条带动作的状态 8 秒，过了 9 秒必须自己走。
      const text = await page.locator('.notice-text').boundingBox()
      await page.mouse.move(text.x + text.width / 2, text.y + text.height / 2)
      await page.waitForFunction(() => !document.querySelector('.notice'), undefined, {
        timeout: 12_000
      })

      // 悬停条里的按钮才暂停：再来一条，指针停在关闭钮上，9 秒后它还在。
      await exportMarkdown(app, page)
      const close = await page.locator('.notice-close').boundingBox()
      await page.mouse.move(close.x + close.width / 2, close.y + close.height / 2)
      await page.waitForTimeout(9_000)
      assert.equal(await page.locator('.notice').count(), 1, '悬停按钮时提示条没有暂停')
      await page.locator('.notice-close').click()
      await page.waitForSelector('.notice', { state: 'detached', timeout: 5000 })

      // 文件页的头：再导出一次，趁提示条还在打开文件，量它的三个按钮。
      await exportMarkdown(app, page)
      // 文稿页把窄窗的左栏自己收起来了（inert）；要按左栏里的项目，先展开。
      await unfoldRail(page)
      await page.locator('[data-browser-anchor="p1"]').click({ timeout: 10000 })
      await page.waitForSelector('.browser .doc-row', { timeout: 5000 })
      await page.locator('.browser .doc-row', { hasText: 'notes.md' }).first().click()
      await page.waitForSelector('.file-head', { timeout: 5000 })
      await settle(page)
      const fileGap = await centerGap(page)
      assert.ok(fileGap, '文件页没有量到提示条或中栏')
      assert.ok(
        fileGap.gap <= 1,
        `文件页提示条中心 ${fileGap.notice} 与中栏中心 ${fileGap.middle} 差 ${fileGap.gap}px`
      )
      const fileControls = await blockedControls(page)
      assert.ok(fileControls.length >= 3, `文件页头没有量到按钮：${JSON.stringify(fileControls)}`)
      for (const control of fileControls)
        assert.equal(control.blocked, false, `提示条挡住了文件页的「${control.name}」`)
      await shot(app, 'notice-file-head')

      // 对话页：切回对话，删除它，让提示条在对话页上重新出现一次。
      await unfoldRail(page)
      const row = page.locator('.rail-item[data-session-id="conv-a"]')
      await row.locator('.rail-open').click({ timeout: 10000 })
      await settle(page)
      await row.hover()
      await row.locator('.rail-more').click()
      await page.getByRole('menuitem', { name: '删除', exact: true }).click()
      if (await page.locator('.scrim-confirm').count())
        await page.locator('.scrim-confirm button', { hasText: '删除' }).click()
      await page.waitForSelector('.notice', { timeout: 5000 })
      await settle(page)
      const conversationGap = await centerGap(page)
      assert.ok(conversationGap, '对话页没有量到提示条或中栏')
      assert.ok(
        conversationGap.gap <= 1,
        `对话页提示条中心 ${conversationGap.notice} 与中栏中心 ${conversationGap.middle} 差 ${conversationGap.gap}px`
      )
      const conversation = await page.evaluate(() => {
        const box = document.querySelector('.notice')?.getBoundingClientRect()
        const head = document.querySelector('.page-head')?.getBoundingClientRect()
        return { top: box?.top ?? null, headBottom: head?.bottom ?? null }
      })
      assert.ok(conversation.top !== null, '对话页没有提示条')
      assert.ok(conversation.top > conversation.headBottom, '提示条落在对话页头里')
      await shot(app, 'notice-conversation-head')
    } catch (error) {
      console.log(await app.screenshot('fix-notice-fail'))
      throw error
    }
  }
)
