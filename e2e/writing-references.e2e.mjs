import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'

import {
  makeSession,
  projectRow,
  settingsFor,
  writePaper,
  writePaperIndex,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

/**
 * 参考文献: the library's paper becomes a complete GB/T entry, or the reader
 * fills it in by hand; a citation carries its own page; the export menu says
 * what is still incomplete.
 *
 * Every network answer comes from `e2e/fakeDoi.mjs`; the disk is read back in
 * the test process, so a notice on screen without a field in references.json
 * cannot pass.
 */

const PAPER_FULL = {
  id: 'aaaaaaaaaaaaaaaa',
  title: 'A Complete Fixture',
  authors: ['Ada Lovelace', 'Alan Turing'],
  year: 2024,
  doi: '10.1000/complete'
}

const PAPER_SLOW = {
  id: 'dddddddddddddddd',
  title: 'A Slow Fixture',
  authors: ['Ada Lovelace'],
  year: 2023,
  doi: '10.1000/slow'
}

const PAPER_BARE = {
  id: 'bbbbbbbbbbbbbbbb',
  title: 'A Bare Fixture',
  authors: ['Grace Hopper'],
  year: 2022,
  doi: ''
}

/** `paper.json`: the parsed text the autofill scans for a DOI. */
function paperDoc(paper) {
  return {
    paperId: paper.id,
    front: {
      title: paper.title,
      authors: paper.authors,
      abstract: paper.doi
        ? `A fixture abstract. The paper is available at doi:${paper.doi}.`
        : 'A fixture abstract with no identifier in it.',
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

async function seedPaper(userData, paper) {
  const dir = join(userData, 'library', paper.id)
  await writePaper(userData, paper, null)
  await writeFile(join(dir, 'paper.json'), JSON.stringify(paperDoc(paper), null, 2))
}

async function boot(t, label, papers, { theme } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      const settings = settingsFor({ baseURL: fake.baseURL })
      if (theme) settings.preferences = { theme }
      await writeSettings(userData, settings)
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      for (const paper of papers) await seedPaper(userData, paper)
      await writePaperIndex(
        userData,
        papers.map((paper) => ({
          id: paper.id,
          title: paper.title,
          authors: paper.authors,
          year: paper.year,
          status: 'ready',
          projectIds: [],
          addedAt: 1
        }))
      )
      await writeManuscript(project, '开题报告', manuscript('开题报告', '正文一句。'))
      await writeManuscript(project, '第二篇', manuscript('第二篇', '另一篇正文。'))
      return { project }
    }
  })
  t.after(() => app.close())
  await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page: app.page }
}

async function openManuscript(page, folder) {
  await act(page, 'click:rail control=文稿')
  await page.waitForFunction(
    (name) => Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
    folder,
    { timeout: 10000 }
  )
  await goto(page, { kind: 'manuscript', projectId: 'p1', folder })
  await page.waitForSelector('.we-prose', { timeout: 15000 })
}

/** 引用文献: one row of the 插入 menu, the row the bar keeps its insertions in. */
async function clickCite(page) {
  if (await page.locator('.we-bar-button[aria-label="插入"]').isVisible()) {
    await act(page, 'click:toolbar control=插入')
    await page.waitForSelector('.we-menu-insert:not([hidden])', { timeout: 5000 })
    await page.locator('.we-menu-insert .we-menu-item', { hasText: '引用文献' }).click({ timeout: 5000 })
    return
  }
  // A bar narrow enough to fold 插入 keeps the same row in 更多.
  await act(page, 'click:toolbar control=更多')
  await page.waitForSelector('.we-menu-more:not([hidden])', { timeout: 5000 })
  await page.locator('.we-menu-more .we-menu-item', { hasText: '引用文献' }).click({ timeout: 5000 })
}

async function citePaper(page, title) {
  // The editor opens with the caret on the title line. A citation belongs in
  // the prose, so the scenario puts the caret in the first paragraph first —
  // exactly what a reader writing does before pressing 引用文献.
  await page.locator('.we-prose p').first().click({ timeout: 5000 })
  await clickCite(page)
  await page.waitForSelector('.reference-sheet', { timeout: 5000 })
  await page.waitForFunction(
    (needle) =>
      [...document.querySelectorAll('.reference-row')].some((row) =>
        row.textContent?.includes(needle)
      ),
    title,
    { timeout: 10000 }
  )
  await page.locator('.reference-row', { hasText: title }).first().click({ timeout: 5000 })
  await page.locator('.reference-sheet').waitFor({ state: 'detached', timeout: 5000 })
}

function manuscriptDir(project, folder = '开题报告') {
  return join(project, '文稿', folder)
}

function referencesPath(project, folder = '开题报告') {
  return join(manuscriptDir(project, folder), 'references.json')
}

/**
 * Waits for `references.json` to say what `predicate` asks.
 *
 * The file is the only fact: a citation is inserted first and the metadata
 * arrives later, and the page looks still while the write is queued.
 */
async function waitForReferences(project, predicate, timeout = 12000, folder = '开题报告') {
  const path = referencesPath(project, folder)
  let last = null
  try {
    return await waitUntil(
      async () => {
        try {
          const parsed = JSON.parse(await readFile(path, 'utf8'))
          last = parsed
          return predicate(parsed) ? parsed : false
        } catch (error) {
          last = error
          return false
        }
      },
      { timeoutMs: timeout, what: 'references.json 的预期内容' }
    )
  } catch {
    throw new Error(`references.json 没有等到预期的内容：${JSON.stringify(last)}`)
  }
}

function docxText(xml) {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
    .map((match) => match[1])
    .join('')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Waits for a file the app writes, with the export's own budget. */
async function waitForFile(path, timeout = 20000) {
  return waitUntil(() => readFile(path), { timeoutMs: timeout, what: `写出 ${path}` })
}

test('论文库引用先插入，后台把 DOI 元数据补进条目和磁盘', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-autofill', [PAPER_FULL])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Complete Fixture')

    await page.waitForFunction(
      () => document.querySelector('.we-bib-item')?.textContent?.includes('Journal of Fixtures'),
      undefined,
      { timeout: 15000 }
    )
    assert.match(
      await page.locator('.we-bib-item').first().innerText(),
      /\[J\]\. Journal of Fixtures/,
      'DOI 解析地址让条目印成了 [J/OL]'
    )
    const references = await waitForReferences(
      app.seed.project,
      (list) => list.some((item) => item['container-title'] === 'Journal of Fixtures')
    )
    const reference = references.find((item) => item.id === `paper-${PAPER_FULL.id}`)
    assert.ok(reference, 'references.json 里没有这条文献')
    assert.equal(reference.title, 'A Complete Fixture')
    assert.equal(reference.volume, '12')
    assert.equal(reference.issue, '3')
    assert.equal(reference.page, '23-31')
    assert.equal(reference.DOI, '10.1000/complete')
    // The resolver address the service answers with is not the item's address:
    // it is the DOI, and keeping it would print `[J/OL] … https://doi.org/…`.
    assert.equal(reference.URL, undefined, 'DOI 解析地址被存进了 URL')
    assert.equal(await page.locator('.we-bib-missing').count(), 0, '补全后仍有「缺」标签')
  } catch (error) {
    console.log(await app.screenshot('refs-autofill-fail'))
    throw error
  }
})

test('自动补全回来时读者已经改过这条：自动结果作废', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-autofill-edit', [PAPER_SLOW])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Slow Fixture')
    // The fake answers this DOI after two seconds; the reader opens the sheet
    // and saves a title before it does.
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('#reference-title').fill('编辑过的题名', { timeout: 5000 })
    await page.locator('.reference-edit-actions .btn-primary').click({ timeout: 5000 })
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    // The autofill for this DOI is answered two seconds after the request; the
    // assertion is that it does NOT land. The request itself is the fact that
    // can be watched, so the test waits for the answer to have been sent and
    // then gives the page the time it declared before reading the disk — the
    // window is the subject, not a guess about how long a save takes.
    await waitForRecord(app, 'slow')
    await page.waitForTimeout(2600) // time-is-the-subject: 假服务 2 秒后才答，这之后才是「自动结果没有覆盖」可被证伪的时刻
    const references = JSON.parse(await readFile(referencesPath(app.seed.project), 'utf8'))
    assert.equal(references[0].title, '编辑过的题名', '自动补全覆盖了读者改过的题名')
    assert.equal(references[0]['container-title'], undefined, '自动补全把期刊写了回来')
    assert.doesNotMatch(
      await page.locator('.we-bib-item').first().innerText(),
      /Another Complete Fixture/
    )
  } catch (error) {
    console.log(await app.screenshot('refs-autofill-edit-fail'))
    throw error
  }
})

test('缺字段的条目带标签，按标题查找选候选后标签消失、磁盘更新', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-fill', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.waitForSelector('.we-bib-missing', { timeout: 10000 })
    const tag = await page.locator('.we-bib-missing').first().innerText()
    assert.match(tag, /缺 期刊/)
    assert.doesNotMatch(tag, /[。；]/, '缺字段标签不应写句子')

    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('.reference-edit-search').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-candidate').length > 0,
      undefined,
      { timeout: 8000 }
    )
    assert.ok(
      (await page.locator('.reference-candidate').count()) <= 5,
      '候选行超过 5 条'
    )
    assert.match(await page.locator('.reference-candidate').first().innerText(), /A Found Fixture/)
    await page.locator('.reference-candidate').first().click({ timeout: 5000 })
    await page.locator('.reference-edit-actions .btn-primary').click({ timeout: 5000 })
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    await page.waitForFunction(() => !document.querySelector('.we-bib-missing'), undefined, {
      timeout: 12000
    })
    const references = await waitForReferences(
      app.seed.project,
      (list) => list.some((item) => item['container-title'] === 'Found Journal')
    )
    const reference = references.find((item) => item['container-title'] === 'Found Journal')
    assert.equal(reference.volume, '5')
    assert.equal(reference.issue, '2')
    assert.equal(reference.page, '10-19')
    assert.equal(reference.DOI, '10.1000/found')
  } catch (error) {
    console.log(await app.screenshot('refs-fill-fail'))
    throw error
  }
})

test('按标题查找：Crossref 的垃圾条目被排到后面，预印本印成 [EB/OL]', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-rank', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    // The fake answers with nine 2025 entries first and the real 2017 preprint
    // last; the sheet's own ordering must put the paper first.
    await page.locator('#reference-title').fill('Attention is all you need', { timeout: 5000 })
    await page.locator('.reference-edit-search').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-candidate').length > 0,
      undefined,
      { timeout: 8000 }
    )
    const candidates = await page.locator('.reference-candidate').allInnerTexts()
    assert.equal(candidates.length, 5)
    assert.match(candidates[0], /Attention Is All You Need/)
    assert.doesNotMatch(candidates[0], /advances in/)

    await page.locator('.reference-candidate').first().click({ timeout: 5000 })
    assert.match(
      await page.locator('.reference-field .select-button').first().innerText(),
      /网页 EB/,
      '预印本的类型不是「网页 EB」'
    )
    assert.equal(await page.locator('#reference-venue').inputValue(), '')
    assert.equal(await page.locator('#reference-url').inputValue(), 'https://arxiv.org/abs/1706.03762')
    await page.locator('.reference-edit-actions .btn-primary').click({ timeout: 5000 })
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    await page.waitForFunction(
      () => document.querySelector('.we-bib-item')?.textContent?.includes('Attention Is All You Need'),
      undefined,
      { timeout: 12000 }
    )
    const text = await page.locator('.we-bib-item').first().innerText()
    assert.match(text, /\[EB\/OL\]/, '预印本没有印成 [EB/OL]')
    assert.match(text, /arXiv\.1706\.03762/, '预印本没有 DOI')
    assert.doesNotMatch(text, /\[A/, '预印本印成了 [A]')
    const references = await waitForReferences(
      app.seed.project,
      (list) => list.some((item) => item.title === 'Attention Is All You Need')
    )
    const preprint = references.find((item) => item.title === 'Attention Is All You Need')
    assert.equal(preprint.URL, 'https://arxiv.org/abs/1706.03762')
    assert.equal(preprint.DOI, '10.48550/arXiv.1706.03762')
  } catch (error) {
    console.log(await app.screenshot('refs-rank-fail'))
    throw error
  }
})

test('文献编辑：Esc 丢弃，⌘Enter 保存并写进 references.json', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-edit', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await waitForReferences(app.seed.project, (list) => list.length === 1)

    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('#reference-venue').fill('改过的刊名', { timeout: 5000 })
    await page.keyboard.press('Escape')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })
    // Esc discarded the field; the assertion is that nothing reached the disk.
    // A write queued by the discard would land inside the save debounce, so the
    // debounce window is elapsed time that has to pass before the file can be
    // read as the answer.
    await page.waitForTimeout(1200) // time-is-the-subject: 越过自动保存的 800ms 去抖窗口，才能断言 Esc 一个字段也没写进磁盘
    const afterEscape = JSON.parse(await readFile(referencesPath(app.seed.project), 'utf8'))
    assert.equal(afterEscape[0]['container-title'], undefined, 'Esc 之后字段仍然写进了磁盘')

    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('#reference-venue').fill('期刊乙', { timeout: 5000 })
    await page.keyboard.press('Meta+Enter')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })
    const saved = await waitForReferences(
      app.seed.project,
      (list) => list[0]?.['container-title'] === '期刊乙'
    )
    assert.equal(saved[0].title, 'A Bare Fixture')
  } catch (error) {
    console.log(await app.screenshot('refs-edit-fail'))
    throw error
  }
})

test('引用页码：正文 [1]23，⌘Z 撤回，重做后导出 .docx 带上页码', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-locator', [PAPER_FULL])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Complete Fixture')
    await page.waitForSelector('.citation-run', { timeout: 10000 })
    // A person opens the sheet and types a page after the citation is on the
    // page; the pause is what keeps the two edits in different undo groups,
    // because ProseMirror's history groups changes within 500 ms of each other.
    // The grouping is the subject here: no condition in the page can be polled
    // for "the history has now separated the two edits".
    await page.waitForTimeout(700) // time-is-the-subject: 200ms<700ms 的石阶，让插入引用与改页码落进两个撤销组

    await page.locator('.citation-run').first().click({ timeout: 5000 })
    await page.waitForSelector('.citation-sheet', { timeout: 5000 })
    await page.locator('#citation-locator').fill('23', { timeout: 5000 })
    await page.keyboard.press('Enter')
    await page.locator('.citation-sheet').waitFor({ state: 'detached', timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.citation-run')?.getAttribute('data-marker') === '[1]23',
      undefined,
      { timeout: 5000 }
    )

    // The editor has the keyboard for its own history shortcuts.
    await page.locator('.we-prose').click({ timeout: 5000 })
    await page.keyboard.press('Meta+Z')
    await page.waitForFunction(
      () => document.querySelector('.citation-run')?.getAttribute('data-marker') === '[1]',
      undefined,
      { timeout: 5000 }
    )
    await page.keyboard.press('Meta+Shift+Z')
    await page.waitForFunction(
      () => document.querySelector('.citation-run')?.getAttribute('data-marker') === '[1]23',
      undefined,
      { timeout: 5000 }
    )

    const target = join(app.userData, 'exports', '开题报告.docx')
    await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page
      .locator('.manuscript-export-menu .library-menu-row', { hasText: 'Word' })
      .click({ timeout: 5000 })
    const bytes = await waitForFile(target)
    const entries = unzipSync(new Uint8Array(bytes))
    assert.ok(entries['word/document.xml'], 'docx 里没有 word/document.xml')
    assert.match(docxText(strFromU8(entries['word/document.xml'])), /\[1\]23/)
  } catch (error) {
    console.log(await app.screenshot('refs-locator-fail'))
    throw error
  }
})

test('查找出错：500、404、断网各一行，字段不动', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-errors', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })

    await page.locator('#reference-doi').fill('10.1000/broken', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.reference-edit-error')?.textContent?.includes('500'),
      undefined,
      { timeout: 8000 }
    )
    assert.equal(await page.locator('#reference-title').inputValue(), 'A Bare Fixture')

    await page.locator('#reference-doi').fill('10.1000/missing', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.reference-edit-error')?.textContent?.includes('没找到这个 DOI'),
      undefined,
      { timeout: 8000 }
    )
    assert.equal(await page.locator('#reference-title').inputValue(), 'A Bare Fixture')

    // Closing the fake is the scenario's own network failure: the next fetch
    // has nothing to connect to.
    await app.doi.close()
    await page.locator('#reference-doi').fill('10.1000/complete', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('.reference-edit-error')?.textContent?.includes('连不上'),
      undefined,
      { timeout: 8000 }
    )
    assert.equal(await page.locator('#reference-title').inputValue(), 'A Bare Fixture')
    assert.equal(await page.locator('.reference-edit').count(), 1)
  } catch (error) {
    console.log(await app.screenshot('refs-errors-fail'))
    throw error
  }
})

test('查找中关浮层、换文稿：迟到的结果不写；再点查找只认最后一次', { timeout: 120_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-cancel', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await waitForReferences(app.seed.project, (list) => list.length === 1)

    // 1. Close the sheet while the fake is still working.
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('#reference-doi').fill('10.1000/slow', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await waitForRecord(app, 'slow')
    await page.keyboard.press('Escape')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })
    // The fake answers two seconds after the request. The claim is that the
    // late answer writes nothing, so the answer's own moment has to pass first:
    // 2400 ms is past the fake's two seconds plus the save debounce.
    await page.waitForTimeout(2400) // time-is-the-subject: 等假服务 2s 的迟到答案真的发完，才能断言它什么也没写
    const beforeReplace = JSON.parse(await readFile(referencesPath(app.seed.project), 'utf8'))
    assert.equal(beforeReplace[0].title, 'A Bare Fixture')
    assert.equal(beforeReplace[0]['container-title'], undefined)

    // 2. Two presses: the slow one is replaced by the fast one.
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('#reference-doi').fill('10.1000/slow', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await waitForRecord(app, 'slow', 2)
    await page.locator('#reference-doi').fill('10.1000/complete', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelector('#reference-title')?.value === 'A Complete Fixture',
      undefined,
      { timeout: 8000 }
    )
    // And the slow answer is still on its way: the sheet has to keep the fast
    // one for the rest of the window the fake declared.
    await page.waitForTimeout(2400) // time-is-the-subject: 让被替换的那次慢查真正迟到，才能断言它没有覆盖后一次
    assert.equal(
      await page.locator('#reference-title').inputValue(),
      'A Complete Fixture',
      '迟到的慢结果覆盖了后一次查找'
    )
    await page.locator('.reference-edit-actions .btn-primary').click({ timeout: 5000 })
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })
    const saved = await waitForReferences(
      app.seed.project,
      (list) => list[0]?.title === 'A Complete Fixture'
    )
    assert.equal(saved[0]['container-title'], 'Journal of Fixtures')

    // 3. Switching manuscripts while a lookup is running cancels it.
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.locator('#reference-doi').fill('10.1000/slow', { timeout: 5000 })
    await page.locator('.reference-edit-find').click({ timeout: 5000 })
    await waitForRecord(app, 'slow', 3)
    await act(page, 'click:page-head control=文稿')
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForFunction(
      () => Boolean(document.querySelector('.manuscript-row[data-manuscript-folder="第二篇"]')),
      undefined,
      { timeout: 8000 }
    )
    await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '第二篇' })
    await page.waitForSelector('.we-prose', { timeout: 15000 })
    // The lookup was cancelled by the switch; the answer the fake still sends
    // two seconds later is the thing that must not land anywhere.
    await page.waitForTimeout(2400) // time-is-the-subject: 等被取消的那次查询的答案真的到达，才能断言切文稿后它什么也没写
    const afterSwitch = JSON.parse(await readFile(referencesPath(app.seed.project), 'utf8'))
    assert.equal(afterSwitch[0].title, 'A Complete Fixture')
  } catch (error) {
    console.log(await app.screenshot('refs-cancel-fail'))
    throw error
  }
})

/**
 * Waits until the fake service has seen the n-th request for one DOI.
 *
 * The server's own record is the fact: it says the request left the app, which
 * is what a cancellation or a replacement is proved against. The 50 ms poll is
 * the default of `waitUntil`, not a claim about how long the request takes.
 */
async function waitForRecord(app, needle, count = 1, timeout = 5000) {
  return waitUntil(
    () => app.doi.records.filter((record) => record.path.includes(needle)).length >= count,
    { timeoutMs: timeout, what: `假服务收到第 ${count} 次 ${needle} 请求` }
  )
}

/**
 * The sheet's rows share one label column and one input column: DOI, 类型 and
 * 年 begin on the same x, and the DOI row, the fields and the year line end on
 * the same right edge.
 */
async function assertColumns(page) {
  const boxes = {}
  for (const [name, selector] of [
    ['DOI', '#reference-doi'],
    ['类型', '.reference-field .select-button'],
    ['年', '.reference-edit-year'],
    ['DOI 行', '.reference-edit-lookup'],
    ['年行', '.reference-field-line .reference-edit-line']
  ]) {
    const box = await page.locator(selector).first().boundingBox()
    assert.ok(box, `${name} 没有盒子`)
    boxes[name] = box
  }
  const spread = (values) => Math.max(...values) - Math.min(...values)
  const left = spread([boxes.DOI.x, boxes['类型'].x, boxes['年'].x])
  assert.ok(left <= 1, `左边线不齐（差 ${left}px）：${JSON.stringify(boxes)}`)
  const right = spread([
    boxes['DOI 行'].x + boxes['DOI 行'].width,
    boxes['类型'].x + boxes['类型'].width,
    boxes['年行'].x + boxes['年行'].width
  ])
  assert.ok(right <= 1, `右边线不齐（差 ${right}px）：${JSON.stringify(boxes)}`)
  assert.ok(boxes['年行'].height <= 34, `年行折行了：${JSON.stringify(boxes['年行'])}`)
}

test('导出菜单：N 条文献不全 · 查看打开第一条的浮层', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-menu', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.waitForSelector('.we-bib-missing', { timeout: 10000 })

    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    const state = page
      .locator('.manuscript-export-menu .manuscript-export-state', { hasText: '条文献不全' })
      .first()
    assert.match(await state.innerText(), /1 条文献不全/)
    await state.locator('button').click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    assert.equal(await page.locator('#reference-title').inputValue(), 'A Bare Fixture')
  } catch (error) {
    console.log(await app.screenshot('refs-menu-fail'))
    throw error
  }
})

test('900 宽：两个浮层都在窗口里，不被裁', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-narrow', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })

    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await assertColumns(page)
    const edit = await page.locator('.reference-edit').boundingBox()
    assert.ok(edit, '文献浮层没有盒子')
    assert.ok(edit.x >= 0 && edit.x + edit.width <= 900, `文献浮层横向出界：${JSON.stringify(edit)}`)
    assert.ok(edit.y >= 0 && edit.y + edit.height <= 900, `文献浮层纵向出界：${JSON.stringify(edit)}`)
    await page.keyboard.press('Escape')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    await page.locator('.citation-run').first().click({ timeout: 5000 })
    await page.waitForSelector('.citation-sheet', { timeout: 5000 })
    const cite = await page.locator('.citation-sheet').boundingBox()
    assert.ok(cite, '引用页码浮层没有盒子')
    assert.ok(cite.x >= 0 && cite.x + cite.width <= 900, `引用页码浮层横向出界：${JSON.stringify(cite)}`)
    assert.ok(cite.y >= 0 && cite.y + cite.height <= 900, `引用页码浮层纵向出界：${JSON.stringify(cite)}`)
  } catch (error) {
    console.log(await app.screenshot('refs-narrow-fail'))
    throw error
  }
})


/**
 * A sheet is anchored to a box in the page, and the page under it keeps moving:
 * resizing the window makes the paper's fit-width zoom re-lay the page out and
 * re-anchor the scroller, a few frames *after* the resize landed. A sheet opened
 * before that reflow was placed against a box that was about to move, and the
 * re-anchoring scroll closed it in the same frame it opened. It follows its
 * anchor now, so nothing the page does behind it takes the sheet away.
 */
test('900 宽：浮层开着时把窗口改窄，浮层跟着锚点、仍在窗口里', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'refs-narrow-follow', [PAPER_BARE])
  try {
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.waitForSelector('.we-bib-item', { timeout: 10000 })

    /** The anchor holds still: the re-layout a resize starts has finished. */
    const holdsStill = async (selector) => {
      const box = () => page.locator(selector).first().boundingBox()
      await waitUntil(
        async () => {
          const first = await box()
          await page.evaluate(
            () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
          )
          const second = await box()
          return Boolean(
            first &&
              second &&
              Math.round(first.x) === Math.round(second.x) &&
              Math.round(first.y) === Math.round(second.y)
          )
        },
        { timeoutMs: 5000, what: `${selector} 的盒子稳定下来` }
      )
    }

    /** The sheet is open, inside 900×900, and lines up with its anchor. */
    const follows = async (sheet, anchor, what) => {
      const pair = await page.evaluate(
        ([sheet, anchor]) => {
          const panel = document.querySelector(sheet)
          const target = document.querySelector(anchor)
          if (!panel || !target) return null
          const box = panel.getBoundingClientRect()
          const at = target.getBoundingClientRect()
          return {
            sheet: { x: box.x, y: box.y, right: box.right, bottom: box.bottom },
            anchor: { x: at.x, y: at.y, right: at.right, bottom: at.bottom }
          }
        },
        [sheet, anchor]
      )
      assert.ok(pair, `${what}没有开着`)
      const { sheet: box, anchor: at } = pair
      assert.ok(box.x >= 0 && box.right <= 900, `${what}横向出界：${JSON.stringify(box)}`)
      assert.ok(box.y >= 0 && box.bottom <= 900, `${what}纵向出界：${JSON.stringify(box)}`)
      assert.ok(Math.abs(box.x - at.x) <= 1, `${what}没有对着锚点：${JSON.stringify(pair)}`)
      const gap = Math.min(Math.abs(box.y - at.bottom), Math.abs(box.bottom - at.y))
      assert.ok(gap <= 12, `${what}没有贴着锚点：${JSON.stringify(pair)}`)
    }

    // 文献浮层：1280 打开，窗口改到 900 之后仍然开着、跟着条目
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await holdsStill('.we-bib-item')
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await holdsStill('.we-bib-item')
    await settle(page)
    await follows('.reference-edit', '.we-bib-item', '文献浮层')
    await page.keyboard.press('Escape')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    // 引用页码浮层：同样 1280 打开、改到 900 之后仍然开着、跟着引用标
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await holdsStill('.citation-run')
    await page.locator('.citation-run').first().click({ timeout: 5000 })
    await page.waitForSelector('.citation-sheet', { timeout: 5000 })
    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await holdsStill('.citation-run')
    await settle(page)
    await follows('.citation-sheet', '.citation-run', '引用页码浮层')
  } catch (error) {
    console.log(await app.screenshot('refs-narrow-follow-fail'))
    throw error
  }
})

const SHOTS = process.env.ASIDE_REFERENCE_SHOTS === '1'

test('参考文献截图（浅 / 深、1280 / 900）', { timeout: 180_000, skip: !SHOTS }, async (t) => {
  const dir = '/tmp/aside-e2e/shots/refs'
  await mkdir(dir, { recursive: true })
  const shoot = async (theme) => {
    const { page } = await boot(t, `refs-shots-${theme}`, [PAPER_BARE], { theme })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 1280, undefined, { timeout: 10000 })
    await openManuscript(page, '开题报告')
    await citePaper(page, 'A Bare Fixture')
    await page.waitForSelector('.we-bib-missing', { timeout: 10000 })
    const shot = async (name) => {
      // Saved status settles 800ms after the last edit; a shot taken inside
      // that window shows 保存中 over a page that is already on disk.
      await page
        .waitForFunction(
          () => !document.querySelector('.manuscript-save.is-saving'),
          undefined,
          { timeout: 3000 }
        )
        .catch(() => undefined)
      await settle(page)
      await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' })
    }

    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await assertColumns(page)
    await shot(`reference-edit-1280-${theme}`)
    await page.locator('.reference-edit-search').click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-candidate').length > 0,
      undefined,
      { timeout: 8000 }
    )
    await shot(`reference-candidates-1280-${theme}`)
    await page.keyboard.press('Escape')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    await page.locator('.citation-run').first().click({ timeout: 5000 })
    await page.waitForSelector('.citation-sheet', { timeout: 5000 })
    await shot(`citation-sheet-1280-${theme}`)
    await page.keyboard.press('Escape')
    await page.locator('.citation-sheet').waitFor({ state: 'detached', timeout: 5000 })

    await page.locator('.manuscript-export').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await shot(`export-missing-1280-${theme}`)
    await page.keyboard.press('Escape')
    await page.locator('.manuscript-export-menu').waitFor({ state: 'detached', timeout: 5000 })

    await page.setViewportSize({ width: 900, height: 900 })
    await page.waitForFunction(() => window.innerWidth === 900, undefined, { timeout: 10000 })
    await page.locator('.we-bib-item').first().click({ timeout: 5000 })
    await page.waitForSelector('.reference-edit', { timeout: 5000 })
    await assertColumns(page)
    await shot(`reference-edit-900-${theme}`)
    await page.keyboard.press('Escape')
    await page.locator('.reference-edit').waitFor({ state: 'detached', timeout: 5000 })

    await page.locator('.citation-run').first().click({ timeout: 5000 })
    await page.waitForSelector('.citation-sheet', { timeout: 5000 })
    await shot(`citation-sheet-900-${theme}`)
  }
  await shoot('light')
  await shoot('dark')
})
