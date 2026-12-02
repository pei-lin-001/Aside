import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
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
} from './fixtures.mjs'
import { act, gone, launchApp, railRow, settle, switchTo } from './harness.mjs'

/**
 * The rail's two type entries and the library they open.
 *
 * The promises a wrong implementation breaks visibly:
 *
 *   - 论文库 and 笔记 are places, not accordions: the library fills the middle
 *     column and says it is there, and a conversation row puts it away;
 *   - the notebook entry opens the sheet on 全部, and a second press on a sheet
 *     already there folds it;
 *   - the library shows the rows with their own state, filters by project, opens
 *     a row's PDF in the same column as a file, and deletes only after a second
 *     confirmation.
 *
 * Finished rows are written straight to the library folder — no MinerU and no
 * translator for a state the pipeline is not being tested for. The one row that
 * is parsing comes through the real pipeline against the fake MinerU, because a
 * stage and its count are the pipeline's to say.
 */

const PDF = tinyPdf('A fixture sentence.')

const READY = 'aaaaaaaaaaaaaaaa'
const DEBT = 'bbbbbbbbbbbbbbbb'
const FAILED = 'cccccccccccccccc'

const meta = (id, fields) => ({
  id,
  title: '',
  authors: [],
  year: null,
  status: 'ready',
  projectIds: [],
  addedAt: Date.now(),
  ...fields
})

async function seed(userData, folder) {
  const ready = meta(READY, {
    title: 'A Small Fixture Paper',
    authors: ['Ada Lovelace', 'Alan Turing'],
    year: 1998,
    projectIds: ['p1'],
    addedAt: 3_000
  })
  // A finished paper with translation debt says so; a failure says why.
  // Long enough to be cut in a 900px window: the row ellipsises the title, it
  // never pushes the status and the actions out of the sheet.
  const debt = meta(DEBT, {
    title:
      'Advancing Image Super-resolution Techniques in Remote Sensing: A Comprehensive Survey of Learning-based Methods and Open Problems',
    authors: ['Grace Hopper'],
    failedUnits: 2,
    pendingUnits: 3,
    projectIds: ['p2'],
    addedAt: 2_000
  })
  const failed = meta(FAILED, {
    title: 'A Paper That Failed',
    status: 'failed',
    error: '没有 MinerU key',
    addedAt: 1_000
  })
  await writePaper(userData, ready, PDF)
  await writePaper(userData, debt, PDF)
  await writePaper(userData, failed)
  await writePaperIndex(userData, [ready, debt, failed])
  await writeProject(userData, [
    projectRow({ id: 'p1', name: 'NOBLE', root: folder }),
    projectRow({ id: 'p2', name: 'HSISR', root: folder })
  ])
}

async function boot(t, { papers = true } = {}) {
  const app = await launchApp({
    label: 'rail-entries',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: folder }))
      await writeSession(userData, makeSession({ id: 'conv-loose', title: '闲谈' }))
      if (papers) await seed(userData, folder)
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

const entry = (page, label) => page.locator(`.rail-entry[aria-label="${label}"]`)

async function openLibrary(page, rows) {
  await entry(page, '论文库').click()
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (count) => document.querySelectorAll('.library-row').length === count,
    rows,
    { timeout: 10000 }
  )
}

test('左栏入口：论文库打开中栏列表，点对话回到对话', async (t) => {
  const { app, page } = await boot(t)
  try {
    await page.waitForFunction(
      // Two type entries: 论文库 and 文稿. Notes have no row here — the
      // floating launcher is their only door.
      () => document.querySelectorAll('.rail-entry').length === 2,
      undefined,
      { timeout: 10000 }
    )
    // The count is data: three papers.
    assert.match(await entry(page, '论文库').innerText(), /论文库\s*3/)
    assert.equal(await entry(page, '笔记').count(), 0, '左栏不该再有「笔记」入口')

    await openLibrary(page, 3)
    assert.equal(await entry(page, '论文库').getAttribute('aria-current'), 'page')

    // A conversation row is the way back: the library is a place, not a mode.
    await switchTo(page, 'conv-loose')
    await gone(page, '.library-sheet')
    assert.equal(await entry(page, '论文库').getAttribute('aria-current'), null)

    // Pressing the conversation already on screen also leaves: the library is
    // a column beside it, and asking for the conversation is asking for it.
    await openLibrary(page, 3)
    await railRow(page, 'conv-loose').locator('.rail-open').click()
    await gone(page, '.library-sheet')
  } catch (error) {
    console.log(await app.screenshot('rail-entries-fail'))
    throw error
  }
})

test('笔记：左栏没有入口，只有右下角的启动钮', async (t) => {
  const { app, page } = await boot(t, { papers: false })
  try {
    // One door only: a rail row would be a second, and it only pressed this one.
    assert.equal(await entry(page, '笔记').count(), 0, '左栏不该再有「笔记」入口')

    await page.locator('.note-launch').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    assert.equal(await page.locator('.note-launch').getAttribute('aria-expanded'), 'true')

    // The launcher toggles it closed again.
    await page.locator('.note-launch').click()
    await gone(page, '.note-panel.is-open')
    assert.equal(await page.locator('.note-launch').getAttribute('aria-expanded'), 'false')
  } catch (error) {
    console.log(await app.screenshot('rail-notes-fail'))
    throw error
  }
})

test('论文库列表：状态、筛选与打开原文', async (t) => {
  const app = await launchApp({
    label: 'rail-library',
    seed: async ({ userData, fake, folder, root }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-loose', title: '闲谈' }))
      await seed(userData, folder)
      // A real import stays in 解析中: the fake MinerU is told to answer
      // `running` for long enough that the row is on screen while it does.
      const jobs = join(root, 'pdfs')
      await mkdir(jobs, { recursive: true })
      await writeFile(join(jobs, 'slow.pdf'), tinyPdf('A paper being parsed.'))
      return { slow: join(jobs, 'slow.pdf') }
    }
  })
  t.after(() => app.close())
  const page = app.page
  try {
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    app.mineru.setPolls(1_000_000)
    const [result] = await page.evaluate(
      (file) => window.api.papers.import([file]),
      app.seed.slow
    )
    assert.equal(result.created, true)

    await openLibrary(page, 4)
    const row = (id) => page.locator(`.library-row[data-paper-id="${id}"]`)

    // The importing row is written by the pipeline: its id, its stage.
    await page.waitForFunction(
      (id) => Boolean(document.querySelector(`.library-row[data-paper-id="${id}"]`)),
      result.paperId
    )
    assert.match(await row(result.paperId).locator('.library-status').innerText(), /解析中/)
    assert.equal(await row(result.paperId).locator('.spinner').count(), 1, '解析中有转圈')
    // Before MinerU answers there is no title: the row says the file the
    // reader imported, never the content hash.
    assert.match(await row(result.paperId).locator('.library-paper-title').innerText(), /slow\.pdf/)

    // A finished row: title, byline, project, and no status at all.
    assert.match(await row(READY).innerText(), /A Small Fixture Paper/)
    assert.match(await row(READY).innerText(), /Ada Lovelace, Alan Turing · 1998/)
    assert.match(await row(READY).innerText(), /NOBLE/)
    assert.equal(
      (await row(READY).locator('.library-status').innerText()).trim(),
      '',
      '完成的论文不显示状态'
    )
    assert.equal(await row(READY).locator('.spinner').count(), 0)
    // Debt and failure are both data on the row.
    assert.equal(
      (await row(DEBT).locator('.library-status').innerText()).trim(),
      '2 段未译 · 3 段待译'
    )
    assert.equal(
      (await row(FAILED).locator('.library-status').innerText()).trim(),
      '没有 MinerU key'
    )
    // The count follows the list, not the filter.
    assert.match(await page.locator('.library-count').innerText(), /4 篇/)

    // The filter is a place; the count follows it.
    await page.locator('.library-filter button', { hasText: 'NOBLE' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 1)
    assert.equal(await row(READY).count(), 1)
    assert.match(await page.locator('.library-count').innerText(), /1 篇/)
    await page.locator('.library-filter button', { hasText: 'HSISR' }).click()
    await page.waitForFunction(
      (id) => Boolean(document.querySelector(`.library-row[data-paper-id="${id}"]`)),
      DEBT
    )
    await page.locator('.library-filter button', { hasText: '全部' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 4)

    // Opening a row shows its own PDF in the middle column, as a file would,
    // and the head names it the way the row does.
    await row(READY).locator('.library-main').click()
    await page.waitForSelector('.file-head', { timeout: 10000 })
    await page.waitForFunction(
      () => document.querySelector('.file-name')?.textContent?.trim() === 'A Small Fixture Paper',
      undefined,
      { timeout: 10000 }
    )
    await page.waitForSelector('.pdf-page', { timeout: 20000 })

    // Back to the list, which is still where it was.
    await entry(page, '论文库').click()
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 4)
  } catch (error) {
    console.log(await app.screenshot('rail-library-fail'))
    throw error
  }
})

test('删除论文：先问，取消则还在，确认才走', async (t) => {
  const { app, page } = await boot(t)
  try {
    await openLibrary(page, 3)
    const row = page.locator(`.library-row[data-paper-id="${FAILED}"]`)

    await row.hover()
    await row.locator('.library-act[aria-label="删除论文"]').click()
    await page.waitForSelector('.scrim-confirm', { timeout: 5000 })
    assert.match(await page.locator('.confirm-title').innerText(), /A Paper That Failed/)
    await page.locator('.confirm-acts .btn-secondary').click()
    await gone(page, '.scrim-confirm')
    assert.equal(await row.count(), 1, '取消后论文还在')

    await row.hover()
    await row.locator('.library-act[aria-label="删除论文"]').click()
    await page.waitForSelector('.scrim-confirm', { timeout: 5000 })
    await page.locator('.confirm-acts .btn-danger').click()
    await gone(page, '.scrim-confirm')
    await gone(page, `.library-row[data-paper-id="${FAILED}"]`)
    assert.equal(await page.locator('.library-row').count(), 2)
    assert.match(await entry(page, '论文库').innerText(), /论文库\s*2/, '入口的计数跟着走')
  } catch (error) {
    console.log(await app.screenshot('rail-delete-fail'))
    throw error
  }
})

test('设置：页脚的键位真的能打开面板', async (t) => {
  const { app, page } = await boot(t, { papers: false })
  try {
    // The footer advertises ⌘,: a key nothing answers would be a lie.
    await page.keyboard.press('Meta+Comma')
    await page.waitForSelector('.sheet', { timeout: 5000 })
    await page.keyboard.press('Escape')
    await gone(page, '.sheet')

    await page.locator('.rail-foot .ghost').click()
    await page.waitForSelector('.sheet', { timeout: 5000 })
    assert.match(await page.locator('.rail-foot .rail-kbd').innerText(), /⌘,/)
  } catch (error) {
    console.log(await app.screenshot('rail-settings-fail'))
    throw error
  }
})

test('空论文库：只有导入', async (t) => {
  const { app, page } = await boot(t, { papers: false })
  try {
    await entry(page, '论文库').click()
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForFunction(() => Boolean(document.querySelector('.library-drop')))
    assert.equal(await page.locator('.library-row').count(), 0)
    assert.equal(
      (await page.locator('.library-drop').innerText()).trim(),
      '导入',
      '空状态只有一个动作，没有说明句'
    )
  } catch (error) {
    console.log(await app.screenshot('rail-empty-fail'))
    throw error
  }
})

test('列表行：悬停填色与所在纸同心，右端状态与操作不重叠，长标题只截字', async (t) => {
  const { app, page } = await boot(t)
  try {
    // The first entry is 论文库 (`rail-entry` is a row landmark, so it is
    // addressed by index): the press is the reader's, hit-checked before it is
    // sent, and `settle` waits for the sheet's own entrance.
    await act(page, 'click:rail-entry[0]')
    await page.waitForSelector('.library-row', { timeout: 10000 })

    // A row's fill has to be inset from the sheet on every side by the same
    // amount, with the corner the sheet's radius less that inset: a fill that
    // reaches the sheet's edges (or sits square inside a rounded card) shows
    // the card's own corner outside itself, which is what a reader sees as a
    // grey band cut off by a white curve.
    for (const width of [900, 1280, 1600]) {
      await page.setViewportSize({ width, height: 800 })
      await page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 5000 })
      // A resize re-lays the sheet and its rows out; the geometry below is read
      // from the layout that has stopped moving, not from a guess of how long
      // the resize takes.
      await settle(page)
      const card = await page.evaluate(() => {
        const sheet = document.querySelector('.library-sheet').getBoundingClientRect()
        const rows = document.querySelectorAll('.library-row')
        // The first row's top and the last row's bottom are the two places the
        // sheet's own padding is visible; a middle row has rows, not paper,
        // above and below it.
        const first = rows[0].getBoundingClientRect()
        const last = rows[rows.length - 1].getBoundingClientRect()
        const row = rows[0].getBoundingClientRect()
        const style = getComputedStyle(rows[0])
        return {
          inset: {
            top: Math.round(first.top - sheet.top),
            bottom: Math.round(sheet.bottom - last.bottom),
            left: Math.round(row.left - sheet.left),
            right: Math.round(sheet.right - row.right)
          },
          radius: parseFloat(style.borderTopLeftRadius),
          sheetRadius: parseFloat(
            getComputedStyle(document.querySelector('.library-sheet')).borderTopLeftRadius
          )
        }
      })
      // The last row's bottom is the sheet's padding, the first row's top is
      // the same: the row's own box is the fill's box.
      for (const [side, value] of Object.entries(card.inset)) {
        assert.ok(
          Math.abs(value - 4) <= 1,
          `${width} 宽时行离纸的${side}是 ${value}px，四边应同为 4`
        )
      }
      assert.ok(
        Math.abs(card.radius - (card.sheetRadius - 4)) <= 0.5,
        `${width} 宽时行圆角 ${card.radius}，纸圆角 ${card.sheetRadius}，应差 4（同心）`
      )
    }

    // The row's right end is one slot: the status while it rests, the actions
    // while it is hovered. The slot is never narrower than the actions, so a
    // three-button row cannot cross into the words.
    await page.setViewportSize({ width: 900, height: 800 })
    await settle(page)
    // The widest state on the row: a failed paper carries three buttons, and
    // its reason is free to be long.
    const rest = await page.evaluate(
      ([failedId, readyId]) => {
        const row = document.querySelector(`.library-row[data-paper-id="${failedId}"]`)
        const slot = row.querySelector('.library-tail').getBoundingClientRect()
        const acts = row.querySelector('.library-row-acts').getBoundingClientRect()
        const title = document.querySelector(
          `.library-row[data-paper-id="${readyId}"] .library-paper-title .inline-text`
        )
        return {
          slotWidth: Math.round(slot.width),
          actsWidth: Math.round(acts.width),
          idle: getComputedStyle(row.querySelector('.library-tail-idle')).opacity,
          actsOpacity: getComputedStyle(row.querySelector('.library-row-acts')).opacity,
          clipped: title.scrollWidth > title.clientWidth
        }
      },
      [FAILED, DEBT]
    )
    assert.ok(rest.slotWidth >= rest.actsWidth, `槽位 ${rest.slotWidth} 比操作 ${rest.actsWidth} 窄`)
    assert.equal(rest.idle, '1', '静止时状态在')
    assert.equal(rest.actsOpacity, '0', '静止时操作不可见')
    assert.ok(rest.clipped, '长标题在窄窗里被截断，而不是把右端挤出去')

    await page.locator(`.library-row[data-paper-id="${FAILED}"] .library-main`).hover()
    // The slot cross-fades: the opacities below are read once the transitions
    // have run, which is the state the reader ends at.
    await settle(page)
    const hovered = await page.evaluate((id) => {
      const row = document.querySelector(`.library-row[data-paper-id="${id}"]`)
      return {
        idle: getComputedStyle(row.querySelector('.library-tail-idle')).opacity,
        acts: getComputedStyle(row.querySelector('.library-row-acts')).opacity
      }
    }, FAILED)
    assert.equal(hovered.idle, '0', '悬停时状态淡出')
    assert.equal(hovered.acts, '1', '悬停时操作淡入')
  } catch (error) {
    console.log(await app.screenshot('rail-row-fill-fail'))
    throw error
  }
})
