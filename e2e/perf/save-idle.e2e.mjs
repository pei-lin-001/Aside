/**
 * 「保存中」 must end: every action followed by stillness reaches 已保存 within
 * two seconds, and stillness itself writes at most once.
 *
 * The screenshot scenario in `writing-references.e2e.mjs` takes four 1280-wide
 * shots between a quarter and three quarters of a second after a citation is
 * inserted. That is inside the 800 ms debounce (`SAVE_DELAY`), so those pictures
 * legitimately show 保存中; the 900-wide shots come after it, when the write has
 * landed. This
 * file pins the invariant behind that appearance, so a real leak — an onChange
 * fired by a decoration, a selection transaction, the bibliography or the
 * reference sheet — cannot hide behind "it is only the screenshot timing":
 *
 * - after the action, `.manuscript-save` is not `is-saving` within 2 s and reads
 *   已保存;
 * - for the next 2 s the state does not flip, the document object does not
 *   change once (each `docChanged` transaction is an `onChange`), and at most
 *   one `document.json` write lands.
 *
 * The writes are counted on disk in this process, not read off the UI: the app
 * may only write through `writing:save`, and one save is one write. The disk is
 * read, not watched — `trackWrites` says why.
 */
import assert from 'node:assert/strict'
import { readdir, stat } from 'node:fs/promises'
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
import { makeFolder, manuscript, writeManuscript } from '../../scripts/e2eWriting.mjs'
import { act, launchApp, settle } from '../harness.mjs'

/**
 * The insertions the bar keeps in its 插入 menu rather than on the row
 * (`writing/editor/formatBar.ts` → `INSERTS`).
 */
const INSERT_ROWS = new Set([
  '图片',
  '表格',
  '公式',
  '行内公式',
  '脚注',
  '引用文献',
  '交叉引用',
  '目录',
  '分页符'
])

const FOLDER = '开题报告'
const SECOND = '第二篇'

const PAPER = {
  id: 'eeeeeeeeeeeeeeee',
  title: 'A Still Fixture',
  authors: ['Ada Lovelace'],
  year: 2022,
  doi: ''
}

/** The paper's parsed text: no DOI, so the citation's background fill is silent. */
function paperDoc(paper) {
  return {
    paperId: paper.id,
    front: {
      title: paper.title,
      authors: paper.authors,
      abstract: 'A fixture abstract with no identifier in it.',
      abstractLabel: 'Abstract',
      indexTerms: '',
      meta: []
    },
    blocks: [
      {
        kind: 'paragraph',
        id: `${paper.id}-p`,
        order: 0,
        source: 'A body paragraph that does not change the answer.',
        sectionPath: ['Introduction']
      }
    ],
    pageSize: [612, 792],
    columns: 1
  }
}

/** The header's state, as the reader sees it. */
const SAVE_STATE = `(() => {
  const el = document.querySelector('.manuscript-save')
  if (!el) return 'none'
  if (el.classList.contains('is-saving')) return 'saving'
  if (el.classList.contains('is-failed')) return 'failed'
  return el.textContent
})()`

/**
 * Counts `document.json` writes by reading the file, never by subscribing to
 * change notifications.
 *
 * A save is atomic: the writer puts the bytes in `document.json.<pid>.<n>.tmp`
 * and renames it over `document.json`, so the file is a new inode every time.
 * `fs.watch` is not a dependable witness for that — measured on 2026-12-02,
 * one recursive watcher on `文稿/` delivered a batch of nine events for the
 * save at t=3.6 s and then nothing at all for the save at t=19.6 s, while the
 * file on disk had a new inode and mtime.
 *
 * `(ino, mtimeMs, size)` names one version of the file: a rename leaves a new
 * inode, and no write can reproduce a version that was already there. The
 * tracker remembers the version of every manuscript folder it has seen and
 * records one write each time an unfamiliar version shows up. A 20 ms interval
 * sits far below the editor's 800 ms `SAVE_DELAY`, so two saves cannot hide in
 * one sample. `sync()` samples on demand: what an assertion counts must not
 * depend on where the interval happens to be.
 */
function trackWrites(root) {
  /** Folder name → the version last accounted for. */
  const versions = new Map()
  /** One entry per observed write, in the order the disk showed them. */
  const times = []
  let stopped = false
  let timer = null
  let sampling = Promise.resolve()

  async function sample() {
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      return
    }
    const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    for (const folder of folders) {
      let info
      try {
        info = await stat(join(root, folder, 'document.json'))
      } catch {
        // Nothing to name a version of; a file appearing later is a write.
        versions.delete(folder)
        continue
      }
      const version = `${info.ino}:${info.mtimeMs}:${info.size}`
      if (versions.get(folder) === version) continue
      const firstSighting = !versions.has(folder)
      versions.set(folder, version)
      if (!firstSighting) times.push(Date.now())
    }
    for (const folder of [...versions.keys()]) {
      if (!folders.includes(folder)) versions.delete(folder)
    }
  }

  /** Reads the tree now; resolves once this read is part of the count. */
  function sync() {
    sampling = sampling.then(sample, sample)
    return sampling
  }

  async function loop() {
    if (stopped) return
    await sync()
    if (stopped) return
    timer = setTimeout(loop, 20)
  }

  void loop()
  return {
    times,
    sync,
    close: () => {
      stopped = true
      if (timer !== null) clearTimeout(timer)
    }
  }
}

test('每种操作停手 2 秒内回到已保存，静止期间不再触发 onChange', { timeout: 240_000 }, async (t) => {
  const app = await launchApp({
    label: 'save-idle',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-idle', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writePaper(userData, PAPER, tinyPdf('A fixture sentence.'))
      await writePaperIndex(userData, [
        {
          id: PAPER.id,
          title: PAPER.title,
          authors: PAPER.authors,
          year: PAPER.year,
          status: 'ready',
          projectIds: [],
          addedAt: 1
        }
      ])
      await writeManuscript(project, FOLDER, manuscript('开题报告', '正文一句。'))
      await writeManuscript(project, SECOND, manuscript('第二篇', '另一篇正文。'))
      return { project }
    }
  })
  t.after(() => app.close())
  const page = app.page
  const writes = trackWrites(join(app.seed.project, '文稿'))
  t.after(() => writes.close())

  /** The state probe lives in the page: a store read per test step is a race. */
  async function install() {
    await page.evaluate(() => {
      const read = () => {
        const el = document.querySelector('.manuscript-save')
        if (!el) return 'none'
        if (el.classList.contains('is-saving')) return 'saving'
        if (el.classList.contains('is-failed')) return 'failed'
        return 'idle'
      }
      const probe = {
        saving: read(),
        flips: 0,
        changes: 0,
        doc: window.__asideWritingEditor?.getManuscript().doc ?? null
      }
      probe.reset = () => {
        probe.saving = read()
        probe.flips = 0
        probe.changes = 0
        probe.doc = window.__asideWritingEditor?.getManuscript().doc ?? null
      }
      setInterval(() => {
        const now = read()
        if (now !== probe.saving) {
          probe.saving = now
          probe.flips += 1
        }
        const editor = window.__asideWritingEditor
        if (!editor) return
        const doc = editor.getManuscript().doc
        if (doc === probe.doc) return
        probe.doc = doc
        probe.changes += 1
      }, 20)
      window.__saveIdle = probe
    })
  }

  async function expectSettled(label, timeout = 2000) {
    try {
      await page.waitForFunction(
        () => !document.querySelector('.manuscript-save')?.classList.contains('is-saving'),
        undefined,
        { timeout }
      )
    } catch {
      const state = await page.evaluate(SAVE_STATE)
      throw new Error(`${label}：${timeout} ms 后头部仍是 ${state}`)
    }
    const state = await page.evaluate(SAVE_STATE)
    assert.equal(state, '已保存', `${label}：停手后头部不是已保存，而是 ${state}`)
  }

  /** Two seconds of doing nothing: no flips, no document change, ≤ 1 write. */
  async function expectStill(label) {
    // Read the disk before the window starts: a save that landed while the
    // previous step was finishing belongs to that step, not to the stillness.
    await writes.sync()
    const before = writes.times.length
    await page.evaluate(() => window.__saveIdle.reset())
    // The 2 s of stillness is the thing being measured: a shorter window would
    // not be the invariant this test is about.
    await page.waitForTimeout(2000) // time-is-the-subject: 静止的这 2 秒就是被测的窗口，短于它就证明不了「不回来了」
    const probe = await page.evaluate(() => ({
      flips: window.__saveIdle.flips,
      changes: window.__saveIdle.changes,
      state: window.__saveIdle.saving
    }))
    await writes.sync()
    const saved = writes.times.length - before
    assert.equal(probe.flips, 0, `${label}：静止的 2 秒里保存状态又变了 ${probe.flips} 次`)
    assert.equal(
      probe.changes,
      0,
      `${label}：静止的 2 秒里文档又变了 ${probe.changes} 次（有东西在触发 onChange）`
    )
    assert.ok(saved <= 1, `${label}：静止的 2 秒里写了 ${saved} 次 document.json`)
    assert.equal(probe.state, 'idle', `${label}：静止 2 秒后仍是 ${probe.state}`)
  }

  /**
   * One action, then the rules: the document changed as often as this action
   * should change it, it settled within 2 s, it cost the expected number of
   * writes, and it then stayed still.
   *
   * `changes` is the point of the look-only entries: opening a sheet, pressing
   * a citation marker or opening the export menu must not fire `onChange` at
   * all. One `onChange` is one new document object, and `saves` counts the
   * `document.json` writes that followed.
   */
  async function actionSettles(label, action, { changes, saves } = {}) {
    await page.evaluate(() => window.__saveIdle.reset())
    // The baseline is read before the action, not inferred from when the last
    // notification happened to arrive.
    await writes.sync()
    const before = writes.times.length
    await action()
    if (changes === 0) {
      const saving = await page.evaluate(() =>
        Boolean(document.querySelector('.manuscript-save')?.classList.contains('is-saving'))
      )
      assert.equal(saving, false, `${label}：这个只看不改的操作让头部进了保存中`)
    }
    // The probe samples the document object on a 20 ms timer; a synchronous edit
    // can land between two samples. Give it a few cycles before reading — for a
    // look-only action the wait is also what proves the zero: a change would
    // have left the header in `saving` before the debounce could hide it.
    if (changes !== undefined && changes > 0) {
      await page
        .waitForFunction((count) => window.__saveIdle.changes >= count, changes, { timeout: 2000 })
        .catch(() => undefined)
    }
    // The sampling window is the subject: "no further change" is only visible as
    // several probe samples that saw nothing, so this is time, not a page state.
    await page.waitForTimeout(150) // time-is-the-subject: 探针每 20ms 采一次，要放它几个周期，「没有多出来的变化」才是可观测的
    const seen = await page.evaluate(() => window.__saveIdle.changes)
    if (changes !== undefined)
      assert.equal(seen, changes, `${label}：文档变了 ${seen} 次（应为 ${changes} 次）`)
    await expectSettled(label)
    // The header flips only after the save's answer arrives, and the rename is
    // on disk before that answer; this read is what proves the write landed.
    await writes.sync()
    const written = writes.times.length - before
    if (saves !== undefined)
      assert.equal(written, saves, `${label}：写了 ${written} 次 document.json（应为 ${saves} 次）`)
    await expectStill(label)
  }

  async function openManuscript(folder) {
    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 5000 })
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForFunction(
      (name) => Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
      folder,
      { timeout: 10_000 }
    )
    await page.locator(`.manuscript-row[data-manuscript-folder="${folder}"] .library-main`).click({
      timeout: 5000
    })
    await page.waitForSelector('.we-prose', { timeout: 15_000 })
    await expectSettled('打开文稿')
  }

  /**
   * One toolbar action by name: on the row, a row of the 插入 menu, or folded
   * into 更多.
   *
   * The bar is one row by rule (`docs/ui-assets.md`: 工具条始终只有一行，放不下的
   * 分组从右往左整组收进「更多」), so which buttons are on it depends on the pane's
   * width — at 1280 with a manuscript open the last groups are already in the
   * menu. A press on the row's hidden copy would hang until its timeout and
   * measure nothing. The fold follows the pane's width, so it is read once the
   * page is quiet, and the press itself goes through `act`, which checks it
   * would land before it sends anything.
   *
   * The insertions (图片 / 表格 / 引用文献 / …) are rows of the 插入 menu rather
   * than buttons of their own (`writing/editor/formatBar.ts` → `INSERTS`); a bar
   * narrow enough to fold 插入 keeps the same rows in 更多.
   */
  async function barAction(name) {
    await settle(page)
    const onScreen = (selector) =>
      page.evaluate((sel) => Boolean(document.querySelector(sel)?.offsetParent), selector)
    if (await onScreen(`.we-bar-button[aria-label="${name}"]`)) {
      return act(page, `click:toolbar control=${name}`)
    }
    const insert = '.we-bar-button[aria-label="插入"]'
    if (INSERT_ROWS.has(name) && (await onScreen(insert))) {
      await act(page, 'click:toolbar control=插入')
      await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
      // The whole name: 公式 is also inside 行内公式.
      return page
        .locator('.we-menu-insert .we-menu-item')
        .filter({ hasText: new RegExp(`^${name}$`) })
        .click({ timeout: 5000 })
    }
    await act(page, 'click:toolbar control=更多')
    await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
    return page.locator('.we-menu-more .we-menu-item', { hasText: name }).click({ timeout: 5000 })
  }

  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10_000 })
    await page.waitForSelector('.rail-mark', { timeout: 20_000 })
    await openManuscript(FOLDER)
    await install()

    await actionSettles('刚打开文稿', async () => {}, { changes: 0, saves: 0 })

    // The reported case: cite a library paper, exactly as the screenshot
    // scenario does. The header is legitimately 保存中 while the 800 ms
    // debounce runs; what must not happen is it still being 保存中 2 s later.
    // The citation is the one thing that changes the document here: inserting
    // it is one `onChange`, and the 800 ms debounce turns it into one write.
    await actionSettles('引用论文库的一篇', async () => {
      await page.locator('.we-prose p').first().click({ timeout: 5000 })
      await barAction('引用文献')
      await page.waitForSelector('.reference-sheet', { timeout: 5000 })
      await page.waitForFunction(
        (title) =>
          [...document.querySelectorAll('.reference-row')].some((row) =>
            row.textContent?.includes(title)
          ),
        PAPER.title,
        { timeout: 10_000 }
      )
      await page.locator('.reference-row', { hasText: PAPER.title }).first().click({ timeout: 5000 })
      await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
        timeout: 5000
      })
    }, { changes: 1, saves: 1 })
    // The four screenshots of that scenario are taken in this window, which is
    // why they show 保存中: one onChange, 800 ms of debounce. `actionSettles`
    // is the invariant that keeps that appearance honest.

    await actionSettles('点参考文献条目打开浮层 → Esc', async () => {
      await page.locator('.we-bib-item').first().click({ timeout: 5000 })
      await page.waitForSelector('.reference-edit', { timeout: 5000 })
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.reference-edit'), undefined, {
        timeout: 5000
      })
    }, { changes: 0, saves: 0 })

    await actionSettles('点引用标 → Esc', async () => {
      await page.locator('.citation-run').first().click({ timeout: 5000 })
      await page.waitForSelector('.citation-sheet', { timeout: 5000 })
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.citation-sheet'), undefined, {
        timeout: 5000
      })
    }, { changes: 0, saves: 0 })

    await actionSettles('打开导出菜单 → Esc', async () => {
      await page.locator('.manuscript-export').click({ timeout: 5000 })
      await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.manuscript-export-menu'), undefined, {
        timeout: 5000
      })
    }, { changes: 0, saves: 0 })

    await actionSettles('只移动光标', async () => {
      await page.locator('.we-prose p').first().click({ timeout: 5000 })
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowLeft')
    }, { changes: 0, saves: 0 })

    // A manuscript with no citations: one keystroke is one save, then silence.
    // Opening the second manuscript rebuilds the editor, which is a new
    // document object but not an edit; the stillness check clears that.
    await openManuscript(SECOND)
    await expectStill('打开第二篇')
    await actionSettles('普通文稿打一个字', async () => {
      await page.locator('.we-prose p').first().click({ timeout: 5000 })
      await page.keyboard.type('好')
    }, { changes: 1, saves: 1 })
  } catch (error) {
    console.log(await app.screenshot('save-idle-fail'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
