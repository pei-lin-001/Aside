/**
 * 长文稿的跳转, end to end: the paper is taller than a screen on purpose, and
 * every way of asking it to go somewhere is pressed for real.
 *
 * `content-visibility: auto` on the page's blocks is only worth its cost if the
 * page can still put the reader on the words they asked for. A block that has
 * never been laid out has an estimated box, so a jump that reads coordinates
 * before laying it out lands at the estimate and not at the text. This file
 * checks the destinations, not the mechanism: the last contents entry, the last
 * review card, 定位 in the rewrite band, and `editor.seek` all have to leave
 * their target inside the viewport. It also pins the two interfaces the
 * reference surface will use before that surface exists: updating a library
 * entry saves references.json, and a citation's locator undoes with ⌘Z.
 *
 *   ASIDE_E2E_OUT=out-e2e-perf node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
 *     --test e2e/perf/seek.e2e.mjs
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  makeSession,
  projectRow,
  settingsFor,
  tinyPdf,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from '../fixtures.mjs'
import { makeFolder, writeManuscript } from '../../scripts/e2eWriting.mjs'
import { launchApp, waitUntil } from '../harness.mjs'
import { manuscriptDocument, manuscriptReferences } from './fixtures.mjs'

const LONG = manuscriptDocument({ chars: 60_000, sections: 32, suggestions: 60, seed: 7 })
const REFERENCES = manuscriptReferences()
const FOLDER = '长稿'

async function boot(t, label, { paper = false } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-seek', title: '长稿', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: '长稿项目', root: project }))
      await writeManuscript(project, FOLDER, LONG, REFERENCES)
      if (paper) {
        // The picker lists the paper library, so the citation row to press is a
        // paper, not one of the draft's own references.
        await writePaper(
          userData,
          { id: 'aaaaaaaaaaaaaaaa', title: 'A Small Fixture Paper', authors: ['Ada Lovelace'], year: 1998 },
          tinyPdf('A fixture sentence.')
        )
        await writePaperIndex(userData, [
          {
            id: 'aaaaaaaaaaaaaaaa',
            title: 'A Small Fixture Paper',
            authors: ['Ada Lovelace'],
            year: 1998,
            status: 'ready',
            projectIds: [],
            addedAt: 1
          }
        ])
      }
      return { project, references: join(project, '文稿', FOLDER, 'references.json') }
    }
  })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20_000 })
  return { app, page: app.page }
}

async function openLong(page) {
  await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 5000 })
  await page.waitForSelector('.manuscript-row', { timeout: 10_000 })
  await page.locator(`.manuscript-row[data-manuscript-folder="${FOLDER}"] .library-main`).click({
    timeout: 5000
  })
  await page.waitForSelector('.we-prose', { timeout: 10_000 })
  await page.waitForFunction(
    () => (document.querySelector('.manuscript-save')?.textContent ?? '').includes('已保存'),
    undefined,
    { timeout: 10_000 }
  )
}

/** One toolbar action by name, whether it is on the row or folded into 更多. */
async function barAction(page, name) {
  const onRow = await page.evaluate(
    (label) => Boolean(document.querySelector(`.we-bar-button[aria-label="${label}"]`)?.offsetParent),
    name
  )
  if (onRow) {
    await page.locator(`.we-bar-button[aria-label="${name}"]`).click({ timeout: 5000 })
    return
  }
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  await page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
}

/**
 * One row of the toolbar's 插入 menu (`[data-insert="…"]`), pressed the way the
 * reader presses it: the menu, then the row.
 *
 * A bar narrow enough to fold 插入 keeps the same rows in 更多, flattened and
 * without that handle, so that path presses the row by its name.
 */
async function insertRow(page, action, name) {
  const insertButton = '.we-bar-button[aria-label="插入"]'
  const onRow = await page.evaluate(
    (selector) => Boolean(document.querySelector(selector)?.offsetParent),
    insertButton
  )
  if (onRow) {
    await page.locator(insertButton).click({ timeout: 5000 })
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator(`[data-insert="${action}"]`).click({ timeout: 5000 })
    return
  }
  await page.locator('.we-bar-more button').click({ timeout: 5000 })
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  await page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
}

/**
 * Waits until a file satisfies `check`, then returns its text.
 *
 * The file on disk is the fact a save is proved by, so this polls it rather than
 * sleeping and assuming the debounce is over. `last` keeps what the disk said on
 * the last attempt, for the failure message.
 */
async function waitForFile(path, check, timeout = 10_000) {
  let last = ''
  try {
    return await waitUntil(
      async () => {
        try {
          last = await readFile(path, 'utf8')
          return check(last) ? last : null
        } catch {
          // A save in flight can leave the file unreadable for a moment.
          return null
        }
      },
      { timeoutMs: timeout, intervalMs: 120, what: `${path} 更新` }
    )
  } catch {
    throw new Error(`文件没有更新：${last.slice(0, 500)}`)
  }
}

/**
 * The scroll height after a direct jump to the top or the bottom, once the
 * blocks that entered the viewport have swapped their estimate for a real
 * height and the height has stopped moving.
 */
async function settleAt(page, atTop) {
  return page.evaluate(async (top) => {
    const sheet = document.querySelector('.we-scroll')
    if (!sheet) throw new Error('没有 .we-scroll')
    const behavior = sheet.style.scrollBehavior
    sheet.style.scrollBehavior = 'auto'
    sheet.scrollTop = top ? 0 : sheet.scrollHeight
    let height = -1
    let still = 0
    for (let frame = 0; frame < 90 && still < 5; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      if (sheet.scrollHeight === height) still += 1
      else {
        still = 0
        height = sheet.scrollHeight
      }
    }
    sheet.style.scrollBehavior = behavior
    return sheet.scrollHeight
  }, atTop)
}

test('241 块以上的长文稿：每一种跳转都把目标放回视口', { timeout: 240_000 }, async (t) => {
  const { app, page } = await boot(t, 'seek-long')
  try {
    await openLong(page)

    const blocks = await page.locator('.we-prose > *').count()
    assert.ok(blocks >= 241, `长文稿只有 ${blocks} 块，不足以证明跳转`)

    // --- the scrollbar's own height survives a round trip -------------------
    // `contain-intrinsic-size: auto` remembers the real height of a block it
    // has laid out; a block never seen stands in with the estimate. A drag to
    // the bottom and back must not leave the sheet a different length than the
    // reader started with, or the scrollbar thumb jumps under their hand.
    const open = await settleAt(page, true)
    const bottom = await settleAt(page, false)
    const back = await settleAt(page, true)
    const drift = Math.abs(back - open) / open
    assert.ok(
      drift < 0.05,
      `拖到底再拖回，scrollHeight 从 ${open} 变成 ${back}（${(drift * 100).toFixed(1)}%）；到底时 ${bottom}`
    )

    // --- ⌘↓ reaches the end, and the end takes typing ----------------------
    // The browser moves the caret itself; with blocks skipped by
    // `content-visibility`, the last block has to be laid out for that to
    // scroll anywhere. A page that ends at an estimate is a page whose last
    // line cannot be written on.
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    await page.keyboard.press('Meta+ArrowDown')
    await page.waitForFunction(
      () => {
        const last = document.querySelector('.we-prose > *:last-child')
        if (!last) return false
        const rect = last.getBoundingClientRect()
        const anchor = window.getSelection()?.anchorNode
        return rect.top >= 0 && rect.bottom <= window.innerHeight && Boolean(anchor && last.contains(anchor))
      },
      undefined,
      { timeout: 10_000 }
    )
    await page.keyboard.type('文末输入')
    await page.waitForFunction(
      () => (document.querySelector('.we-prose > *:last-child')?.textContent ?? '').includes('文末输入'),
      undefined,
      { timeout: 5000 }
    )

    // --- the last contents row goes to the last heading --------------------
    const entries = page.locator('.we-prose .toc-entry')
    const entryCount = await entries.count()
    assert.ok(entryCount >= 30, `目录只有 ${entryCount} 行`)
    const lastHeading = await page.evaluate(() => {
      const headings = [...document.querySelectorAll('.we-prose > h2, .we-prose > h3, .we-prose > h4')]
      return headings.at(-1)?.textContent?.trim() ?? ''
    })
    assert.ok(lastHeading, '文稿没有标题')
    await entries.last().click({ timeout: 5000 })
    await page.waitForFunction(
      (text) => {
        const headings = [...document.querySelectorAll('.we-prose > h2, .we-prose > h3, .we-prose > h4')]
        const target = headings.find((node) => node.textContent?.trim() === text)
        if (!target) return false
        const rect = target.getBoundingClientRect()
        const anchor = window.getSelection()?.anchorNode
        return rect.top >= 0 && rect.bottom <= window.innerHeight && Boolean(anchor && target.contains(anchor))
      },
      lastHeading,
      { timeout: 10_000 }
    )

    // --- the last review card lands on its suggestion ----------------------
    await barAction(page, '审阅')
    await page.waitForSelector('.we-menu-review:not([hidden])', { timeout: 5000 })
    const lastCard = page.locator('.we-review-card').last()
    const suggestion = await lastCard.getAttribute('data-id')
    assert.ok(suggestion, '最后一张审阅卡没有建议 id')
    await lastCard.locator('.we-review-text').click({ timeout: 10_000 })
    await page.waitForFunction(
      (id) => {
        const mark = document.querySelector(`[data-suggestion="${id}"]`)
        if (!mark) return false
        const rect = mark.getBoundingClientRect()
        return rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight
      },
      suggestion,
      { timeout: 10_000 }
    )
    // The list stays open over the page; the rewrite below needs it gone.
    await page.keyboard.press('Escape')
    await page.waitForSelector('.we-menu-review', { state: 'hidden', timeout: 5000 })

    // --- 定位 in the rewrite band returns to the passage -------------------
    // A paragraph that is on screen after the reveal above, selected by
    // dragging across its first line, as the reader does.
    const spot = await page.evaluate(() => {
      const pane = document.querySelector('.we-scroll')?.getBoundingClientRect()
      const paragraph = [...document.querySelectorAll('.we-prose > p')].find((node) => {
        const rect = node.getBoundingClientRect()
        return (
          rect.height > 40 &&
          rect.top > (pane?.top ?? 0) + 80 &&
          rect.bottom < (pane?.bottom ?? window.innerHeight) - 40
        )
      })
      if (!paragraph) return null
      const rect = paragraph.getBoundingClientRect()
      return {
        x: rect.left + 6,
        y: rect.top + 10,
        right: rect.right - 6,
        text: paragraph.textContent?.slice(0, 20) ?? ''
      }
    })
    assert.ok(spot, '纸面上没有可选的段落')
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.right, spot.y, { steps: 10 })
    await page.mouse.up()
    await page.waitForSelector('.chip-anchor .pick-acts', { timeout: 5000 })
    await page.locator('.chip-anchor .pick-acts .fork-pick', { hasText: '改写' }).click({
      timeout: 5000
    })
    await page.waitForSelector('.rewrite-bar', { timeout: 5000 })
    app.fake.plan({ text: '这一段改得更具体一些，用来验证定位回到原文的位置。', chunks: 4 })
    await page.locator('.rewrite-preset', { hasText: '润色' }).click({ timeout: 5000 })
    const locate = page.locator('.we-actions .fork-pick', { hasText: '定位' })
    await locate.waitFor({ timeout: 30_000 })

    // Away from the passage, then 定位: a count is not a place, the button is.
    // Back to the top and wait for the sheet's height to stop moving — the blocks
    // that left the viewport hand their real height back to an estimate over a
    // few frames, and 定位 scrolls against whatever the sheet is by then.
    await settleAt(page, true)
    await locate.click({ timeout: 5000 })
    await page.waitForFunction(
      (text) => {
        const selection = window.getSelection()
        if (!selection || !selection.rangeCount) return false
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        return (
          selection.toString().includes(text.slice(0, 8)) &&
          rect.height > 0 &&
          rect.top >= 0 &&
          rect.bottom <= window.innerHeight
        )
      },
      spot.text,
      { timeout: 10_000 }
    )

    // --- editor.seek from a distance ---------------------------------------
    const seeked = await page.evaluate(() => {
      const editor = window.__asideWritingEditor
      if (!editor) throw new Error('没有 e2e 编辑器句柄')
      let seen = 0
      let target = null
      editor.getManuscript().doc.forEach((node, offset) => {
        if (target || !node.isTextblock) return
        seen += 1
        // A block in the middle, far from where the page is now.
        if (seen === 120) {
          target = {
            from: offset + 1,
            to: offset + 1 + Math.min(24, node.content.size),
            text: node.textContent.slice(0, 10)
          }
        }
      })
      if (!target) throw new Error('没有第 120 个文本块')
      editor.seek(target.from, target.to)
      return target
    })
    await page.waitForFunction(
      (text) => {
        const selection = window.getSelection()
        if (!selection || !selection.rangeCount) return false
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        return (
          selection.toString().startsWith(text) &&
          rect.height > 0 &&
          rect.top >= 0 &&
          rect.bottom <= window.innerHeight
        )
      },
      seeked.text,
      { timeout: 10_000 }
    )

    // --- updateReference: the list under the page, and the file ------------
    const revised = await page.evaluate(() => {
      const editor = window.__asideWritingEditor
      const references = editor.getManuscript().references
      const next = { ...references[0], title: '改过的文献标题' }
      editor.updateReference(next)
      return { id: references[0].id, count: editor.getManuscript().references.length }
    })
    assert.ok(revised.count > 0, '文稿没有参考文献')
    await page.waitForFunction(
      () => [...document.querySelectorAll('.we-bib-item')].some((item) => item.textContent?.includes('改过的文献标题')),
      undefined,
      { timeout: 5000 }
    )
    const savedReferences = JSON.parse(
      await waitForFile(
        app.seed.references,
        (text) => text.includes('改过的文献标题')
      )
    )
    assert.equal(
      savedReferences.find((item) => item.id === revised.id)?.title,
      '改过的文献标题',
      'updateReference 没有把新的 references.json 写到磁盘'
    )

    // --- setCitationLocator is one ordinary, undoable step -----------------
    const citation = await page.evaluate(() => {
      const editor = window.__asideWritingEditor
      let at = -1
      editor.getManuscript().doc.descendants((node, pos) => {
        if (at < 0 && node.type.name === 'citation') {
          at = pos
          return false
        }
        return true
      })
      if (at < 0) throw new Error('文稿没有引用标')
      editor.setCitationLocator(at, '42')
      editor.focus()
      return at
    })
    const locatorOf = (pos) =>
      page.evaluate((at) => window.__asideWritingEditor.getManuscript().doc.nodeAt(at)?.attrs.locator ?? null, pos)
    assert.equal(await locatorOf(citation), '42', 'setCitationLocator 没有写进文档')
    await page.keyboard.press('Meta+z')
    await page.waitForFunction(
      (at) => (window.__asideWritingEditor.getManuscript().doc.nodeAt(at)?.attrs.locator ?? null) === null,
      citation,
      { timeout: 5000 }
    )

  } catch (error) {
    console.log(await app.screenshot('seek-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('引用页码：插入后马上改页码，⌘Z 只撤销页码', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'seek-citation', { paper: true })
  try {
    await openLong(page)

    // A citation inserted at the caret through the bar's own path: the picker
    // lists the seeded paper library, and the seeded manuscript already has
    // references, so the imported list has a row to press.
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await insertRow(page, 'cite', '引用文献')
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    // The seeded manuscript's references are not the paper library: the picker
    // lists papers (and an import), and this run has none — so the citation is
    // inserted through the document command the bar's 交叉引用 list uses, at
    // the caret, which is the same transaction shape.
    const before = await page.evaluate(() => {
      let count = 0
      window.__asideWritingEditor.getManuscript().doc.descendants((node) => {
        if (node.type.name === 'citation') count += 1
        return true
      })
      return count
    })
    await page.locator('.reference-row').first().click({ timeout: 8000 })
    await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
      timeout: 5000
    })

    // Immediately, with no wait for a save or a frame: the newest citation gets
    // its page, as the page-number sheet will do.
    const fresh = await page.evaluate(() => {
      const editor = window.__asideWritingEditor
      let at = -1
      let count = 0
      editor.getManuscript().doc.descendants((node, pos) => {
        if (node.type.name !== 'citation') return true
        count += 1
        at = pos
        return true
      })
      if (at < 0) throw new Error('文稿没有引用标')
      editor.setCitationLocator(at, '23')
      return { at, count }
    })
    assert.equal(fresh.count, before + 1, '引用标没有插进文档')
    const locatorOf = (pos) =>
      page.evaluate(
        (at) => window.__asideWritingEditor.getManuscript().doc.nodeAt(at)?.attrs.locator ?? null,
        pos
      )
    assert.equal(await locatorOf(fresh.at), '23', '页码没有写进新的引用标')

    // One ⌘Z: the page goes, the citation stays.
    await page.keyboard.press('Meta+z')
    await page.waitForFunction(
      (at) => (window.__asideWritingEditor.getManuscript().doc.nodeAt(at)?.attrs.locator ?? null) === null,
      fresh.at,
      { timeout: 5000 }
    )
    assert.equal(
      await page.evaluate(
        (at) => window.__asideWritingEditor.getManuscript().doc.nodeAt(at)?.type.name ?? null,
        fresh.at
      ),
      'citation',
      '撤销页码把引用标一起撤掉了'
    )
  } catch (error) {
    console.log(await app.screenshot('seek-citation-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('标题行里不插行内对象：插入菜单的行禁用；打开已有文稿时光标在第一段', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'seek-title')
  try {
    await openLong(page)

    // Opening a manuscript that already has a title puts the caret in the first
    // body paragraph, not back in the title: the title is done, and typing there
    // would quietly rename the manuscript.
    const opened = await page.evaluate(() => {
      const node = window.getSelection()?.anchorNode
      const element = node?.nodeType === 3 ? node.parentElement : node
      const block = element?.closest('.we-prose > *')
      return { tag: block?.tagName ?? null, title: Boolean(element?.closest('.manuscript-title')) }
    })
    assert.equal(opened.title, false, '打开文稿时光标还落在标题里')
    assert.ok(opened.tag, '打开文稿后没有光标')

    // On the title line the inline inserts are unavailable: the 插入 menu's
    // 脚注 / 引用文献 / 交叉引用 / 公式 rows are disabled, and the block inserts
    // (图片, 表格) stay pressable. The rows live in that menu whether or not it is
    // open — `syncInsert` runs on every state — so the disabled state is read
    // from the rows themselves, without asking which way the bar folded.
    await page.locator('.manuscript-title').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('[data-insert="cite"]')?.disabled === true,
      undefined,
      { timeout: 5000 }
    )
    const state = await page.evaluate(() =>
      ['footnote', 'cite', 'cross-ref', 'formula', 'image', 'table'].reduce((out, action) => {
        const row = document.querySelector(`[data-insert="${action}"]`)
        out[action] = row instanceof HTMLButtonElement ? row.disabled : null
        return out
      }, {})
    )
    for (const action of ['footnote', 'cite', 'cross-ref', 'formula']) {
      assert.equal(state[action], true, `标题行里「插入」菜单的 ${action} 行仍可点击`)
    }
    for (const action of ['image', 'table']) {
      assert.equal(state[action], false, `标题行里「插入」菜单的 ${action} 行被误禁用`)
    }

    // Back in body text: the same rows are usable again, so the rule follows
    // the caret rather than the page.
    await page.locator('.we-prose p').first().click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('[data-insert="cite"]')?.disabled === false,
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await app.screenshot('seek-title-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
