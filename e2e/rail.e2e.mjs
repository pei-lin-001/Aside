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
import { gone, launchApp, railRow, switchTo } from './harness.mjs'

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
  const debt = meta(DEBT, {
    title: 'A Paper With Missing Translation',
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
      // Three type entries since 文稿 exists; all of them are places.
      () => document.querySelectorAll('.rail-entry').length === 3,
      undefined,
      { timeout: 10000 }
    )
    // Both counts are data: three papers, no notes.
    assert.match(await entry(page, '论文库').innerText(), /论文库\s*3/)
    assert.match(await entry(page, '笔记').innerText(), /笔记\s*0/)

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

test('笔记入口：打开面板到全部，再点关闭', async (t) => {
  const { app, page } = await boot(t, { papers: false })
  try {
    await entry(page, '笔记').click()
    await page.waitForSelector('.note-panel.is-open', { timeout: 5000 })
    await page.waitForFunction(
      () =>
        document.querySelector('.note-scope button[aria-pressed="true"]')?.textContent?.trim() ===
        '全部',
      undefined,
      { timeout: 5000 }
    )
    assert.equal(await entry(page, '笔记').getAttribute('aria-pressed'), 'true')

    // The sheet is the notebook's; the entry toggles it closed again.
    await entry(page, '笔记').click()
    await gone(page, '.note-panel.is-open')
    assert.equal(await entry(page, '笔记').getAttribute('aria-pressed'), 'false')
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
