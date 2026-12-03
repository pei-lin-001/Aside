import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import test from 'node:test'
import { manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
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
import { act, audit, gone, goto, launchApp, railRow, settle, switchTo } from './harness.mjs'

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

/**
 * A profile for the rail's selection walk: a project with one conversation, a
 * conversation outside it, a paper whose PDF opens, and a manuscript — one place
 * per row of the `docs/model.md` §四 table that this walk reaches.
 *
 * A manuscript is seeded here because 文稿 is one of the rows: without one the
 * list is empty and its entry is the place, which would pass for the wrong
 * reason. The paper's conversation is deliberately not seeded: leaving a paper
 * and coming back is where the rail showed two fills, and it happens with a
 * conversation the rail does not list too.
 */
async function launchTour(t) {
  const app = await launchApp({
    label: 'rail-selection',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'HSISR', root: folder }))
      await writeSession(
        userData,
        makeSession({ id: 'conv-project', title: 'HSISR 这周的计划', projectId: 'p1' })
      )
      await writeSession(userData, makeSession({ id: 'conv-loose', title: '闲谈' }))
      // A file the project file place can open, and a manuscript for 文稿.
      await writeFile(join(folder, 'notes.md'), ['# 阅读路线', '', '先读综述。'].join('\n'))
      await writeManuscript(folder, '方法', manuscript('方法', '正文一段。'))
      const paper = meta(READY, { title: '一篇有 PDF 的论文', addedAt: 3_000 })
      await writePaper(userData, paper, PDF)
      await writePaperIndex(userData, [paper])
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return {
    app,
    page,
    session: { project: 'conv-project', loose: 'conv-loose' },
    projectId: 'p1',
    readingFile: 'notes.md',
    manuscript: '方法'
  }
}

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

/**
 * U25: every place has exactly one solid rail selection, and it is the one
 * `docs/model.md` §四 names — a conversation row for a conversation, the 论文库
 * entry for the library and for a paper open in it, 文稿 for both manuscript
 * places.
 *
 * The audit is the judge (`railSelection`); what this case adds is the walk. A
 * paper page went wrong only after the paper had been opened twice: the second
 * open leaves the middle column the paper while the session is still the
 * conversation the paper took the screen from, and a rail that read the session
 * instead of the view then filled that conversation's row as well. Reaching each
 * place once would have missed it, so the walk visits the paper from every place
 * a reader can open it from, and each place twice.
 */
test('左栏：每个地方恰好一处实心选中，且是中栏当前那一处', { timeout: 180_000 }, async (t) => {
  // One window for the whole walk: a second `launchApp` in the same test reaps
  // the first (that is what keeps a crashed run from leaving an app behind).
  const { app, page, session, projectId, readingFile, manuscript } = await launchTour(t)
  /** What the rail shows as here in its own words: the entry's label, or a row's title. */
  const filled = () =>
    page.evaluate(() => {
      const names = []
      for (const node of document.querySelectorAll('.rail-item.is-here, .rail-entry.is-here')) {
        const entry = node.classList.contains('rail-entry')
        const label = entry
          ? node.querySelector('.rail-entry-label')?.textContent?.trim()
          : node.querySelector('.rail-title')?.textContent?.trim()
        names.push(label || node.className)
      }
      return names
    })
  const visit = async (label, place) => {
    await goto(page, place)
    await settle(page)
    // The audit's own rule, with no `known` list: a violation is a failure.
    await audit(page, { checks: ['railSelection'] })
    return { label, names: await filled() }
  }
  /** One solid fill, and it is the name the middle column's place owns. */
  const assertOne = (label, names, wanted) => {
    assert.equal(names.length, 1, `${label}：左栏实心选中 ${names.length} 处（${names.join('、') || '无'}）`)
    assert.equal(names[0], wanted, `${label}：实心选中应是「${wanted}」`)
  }
  try {
    const CONV = { kind: 'conversation', sessionId: session.loose }
    const PROJECT_CONV = { kind: 'conversation', sessionId: session.project }
    const PAPER = { kind: 'paper', paperId: READY }
    const place = (label, value) => visit(label, value)

    // Every place the table names that this seed holds, so a row that kept its
    // fill under a list entry is seen where the reader is.
    for (const [label, value, wanted] of [
      ['对话', CONV, '闲谈'],
      ['论文库', { kind: 'library' }, '论文库'],
      ['论文库（第二次）', { kind: 'library' }, '论文库'],
      ['文稿列表', { kind: 'manuscripts' }, '文稿'],
      ['文稿列表（第二次）', { kind: 'manuscripts' }, '文稿']
    ]) {
      const at = await place(label, value)
      assertOne(label, at.names, wanted)
    }

    // A project file belongs to its conversation: the row takes the fill.
    const file = await place('项目文件', {
      kind: 'projectFile',
      sessionId: session.project,
      path: readingFile
    })
    assertOne('项目文件', file.names, 'HSISR 这周的计划')

    // 文稿: the list and the editor both keep the fill on 文稿, and the
    // manuscript's own conversation — which the rail does not list — has no row
    // that could take it.
    for (const [label, value] of [
      ['文稿', { kind: 'manuscript', projectId, folder: manuscript }],
      ['文稿（第二次）', { kind: 'manuscript', projectId, folder: manuscript }]
    ]) {
      const at = await place(label, value)
      assertOne(label, at.names, '文稿')
    }
    // Out of the editor and back in: a conversation row takes the fill and 文稿
    // gives it up.
    assertOne('离开文稿', (await place('离开文稿', CONV)).names, '闲谈')
    assertOne('回到文稿', (await place('回到文稿', { kind: 'manuscripts' })).names, '文稿')

    // A conversation row, and the same one again: the fill is the row's, alone.
    const conversation = await place('对话', CONV)
    assertOne('对话', conversation.names, '闲谈')
    assertOne('对话（第二次）', (await place('对话（第二次）', CONV)).names, '闲谈')

    // A paper opened from a conversation, twice in a row. The second open is
    // the U25 path: the middle column is the paper while the session is still
    // the conversation it took the screen from.
    for (const [id, conv] of [
      ['非项目对话', CONV],
      ['项目对话', PROJECT_CONV]
    ]) {
      await place('对话', conv)
      for (const round of [1, 2]) {
        const at = await place(`论文（从 ${id}第 ${round} 次）`, PAPER)
        assertOne(`论文（从 ${id}第 ${round} 次）`, at.names, '论文库')
      }
    }
  } catch (error) {
    console.log(await app.screenshot('rail-selection-fail'))
    throw error
  }
})
