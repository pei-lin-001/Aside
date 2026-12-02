import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
  makeSession,
  projectRow,
  settingsFor,
  writeProject,
  writeSession,
  writeSettings
} from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

/**
 * 历史, end to end: a version per save, the panel, the comparison and a restore.
 *
 * The assertions are on `document.json` and `.history/`, not on the screen. A
 * restore that says 已恢复 while the file still holds the old text is the bug
 * these scenarios exist to catch, and the race they care about most is the one
 * between the restore and a save the reader had already typed: the queued
 * autosave must not write the pre-restore text back after the restore.
 */

const SHOTS = '/tmp/aside-e2e/shots/writing-history'

async function boot(t, label, { seed, session = true } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      if (session)
        await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project, ...(seed ? await seed({ userData, root: project, folder, fake }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

async function openList(page, rows) {
  await goto(page, 'manuscripts')
  await page.waitForFunction(
    (count) => document.querySelectorAll('.manuscript-row').length === count,
    rows,
    { timeout: 10000 }
  )
  await settle(page)
}

async function openManuscript(page, folder, projectId = 'p1') {
  // `goto` is the same action the list row calls. The row is still waited for
  // by name first: a list read before it has landed would be an empty one.
  await act(page, 'click:rail control=文稿')
  await page.waitForFunction(
    (name) => Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
    folder,
    { timeout: 15000 }
  )
  await goto(page, { kind: 'manuscript', projectId, folder })
  await page.waitForSelector('.we-page', { timeout: 10000 })
}

async function shot(app, name) {
  await mkdir(SHOTS, { recursive: true })
  await app.page.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(() => undefined)
}

/**
 * Waits until the manuscript on disk says what `predicate` asks.
 *
 * The file is the fact: the page can look still while the debounced save is
 * still queued, so this polls the disk rather than sleeping.
 */
async function waitForDocument(path, predicate, timeout = 10000) {
  let last = ''
  let text = ''
  try {
    await waitUntil(
      async () => {
        last = await readFile(path, 'utf8').catch(() => '')
        try {
          text = last ? textOf(JSON.parse(last)) : ''
        } catch {
          text = '' // still being written
        }
        return Boolean(text && predicate(text))
      },
      { timeoutMs: timeout, what: 'document.json 的新内容' }
    )
  } catch {
    throw new Error(`${timeout} ms 内没等到：现在 ${text.slice(0, 200)}`)
  }
  return last
}

function textOf(stored) {
  const out = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.text === 'string') out.push(node.text)
    for (const child of node.content ?? []) visit(child)
  }
  visit(stored.doc)
  return out.join('')
}

/** The snapshot files of a manuscript, oldest name first. */
async function snapshots(dir) {
  const names = await readdir(join(dir, '.history')).catch(() => [])
  return names.filter((name) => name.endsWith('.json.gz')).sort()
}

async function saved(page) {
  await page.waitForFunction(
    () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
    undefined,
    { timeout: 10000 }
  )
}

/** The 历史 button opens the panel; the panel is the reader's next surface. */
async function openHistory(page) {
  await act(page, 'click:page-head control=历史')
  await page.waitForSelector('.history-panel', { timeout: 5000 })
}

/** Types at the end of the last paragraph of the open manuscript. */
async function typeAtEnd(page, text) {
  await act(page, 'click:sheet-text')
  // The editor is the thing being typed into: its caret is the state the next
  // keystrokes land on.
  await settle(page)
  // The end of the document, not of the visual line the click landed on: a
  // narrower sheet wraps the last paragraph and End would stop mid-sentence.
  await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.type(text)
}

test('写一句、保存，历史里就有这一版；每 3 分钟之外才再拍一份', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-saves', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('开题报告', '原来的正文'))
      return { dir }
    }
  })
  try {
    await openManuscript(page, '开题报告')
    await typeAtEnd(page, '第一句。')
    await saved(page)

    const file = join(app.seed.dir, 'document.json')
    await waitForDocument(file, (text) => text.includes('第一句'))

    // The autosave wrote a version of the first real save.
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 5000 }
    )
    const first = await snapshots(app.seed.dir)
    assert.equal(first.length, 1, `应该正好一份快照：${first.join(', ')}`)
    assert.match(first[0], /-auto\.json\.gz$/)

    // A second save within the throttle window is the same minute of writing:
    // it does not add a version. (The file on disk still gets the text.)
    await typeAtEnd(page, '第二句。')
    await saved(page)
    await waitForDocument(file, (text) => text.includes('第二句'))
    assert.equal((await snapshots(app.seed.dir)).length, 1, '节流窗口内不应再拍一份')

    // The panel lists that version, with its time and word count.
    await openHistory(page)
    await page.waitForSelector('.history-row', { timeout: 10000 })
    const rows = await page.locator('.history-row').count()
    assert.equal(rows, 1)
    assert.match(await page.locator('.history-row').first().innerText(), /\d{2}:\d{2}/)
    assert.match(await page.locator('.history-row').first().innerText(), /字/)
    await shot(app, 'history-panel')
  } catch (error) {
    await shot(app, 'history-saves-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('比较一个版本：只读、插入删除有样式；Esc 回到同一页，接着写', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-compare', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('开题报告', '原来的正文'))
      return { dir }
    }
  })
  try {
    await openManuscript(page, '开题报告')
    await typeAtEnd(page, '旧的结尾。')
    await saved(page)
    await waitForDocument(join(app.seed.dir, 'document.json'), (text) => text.includes('旧的结尾'))
    await typeAtEnd(page, '后来加的一句。')
    await saved(page)
    await waitForDocument(
      join(app.seed.dir, 'document.json'),
      (text) => text.includes('后来加的一句')
    )

    await openHistory(page)
    await page.locator('.history-row').first().click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { timeout: 10000 })
    // The comparison says what restoring would change: the older version has
    // 旧的结尾 and not 后来加的一句, so the latter reads as a deletion.
    const prose = await page.locator('.history-prose').innerText({ timeout: 5000 })
    assert.match(prose, /旧的结尾/)
    assert.match(prose, /后来加的一句/)
    assert.ok(
      (await page.locator('.history-prose .history-del, .history-prose .history-block-del').count()) >
        0,
      '旧版本里没有的字应该以删除样式出现'
    )
    // Not editable: the editor is mounted underneath (so 返回 keeps its place)
    // but hidden, and the comparison itself has no contenteditable.
    assert.equal(
      await page.evaluate(() => document.querySelector('.manuscript-mount').hidden),
      true
    )
    assert.equal(
      await page.evaluate(
        () => document.querySelector('.history-prose')?.getAttribute('contenteditable')
      ),
      null
    )
    assert.equal(await page.locator('.history-prose .ProseMirror').count(), 0)
    await shot(app, 'history-compare')

    // Esc goes back to the page exactly as it was, and typing continues.
    await page.keyboard.press('Escape')
    await page.waitForSelector('.history-compare', { state: 'detached', timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 5000 })
    await typeAtEnd(page, '返回后再写。')
    await saved(page)
    // The caret comes back where the reader left it, which may be mid-sentence
    // (the click that focuses the paragraph puts it where the pointer was), so
    // the new words split the old sentence. What matters is that typing lands in
    // the same document and is written.
    const back = await waitForDocument(
      join(app.seed.dir, 'document.json'),
      (text) => text.includes('返回后再写')
    )
    const backText = textOf(JSON.parse(back))
    assert.match(backText, /旧的结尾。/)
    assert.match(backText, /后来加的一/)
    assert.match(backText, /句。/)
  } catch (error) {
    await shot(app, 'history-compare-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('恢复：文件回到旧版本，恢复前的版本仍在历史里；恢复后马上打字不被旧内容覆盖', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-restore', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('开题报告', '第一版正文'))
      return { dir }
    }
  })
  try {
    const file = join(app.seed.dir, 'document.json')
    await openManuscript(page, '开题报告')
    // Two edits: the first save writes the only version of this session (the
    // throttle holds the second), so that version is exactly the one from before
    // the last sentence — the version a reader would pick to undo it.
    await typeAtEnd(page, '后来的一段。')
    await saved(page)
    await waitForDocument(file, (text) => text.includes('后来的一段'))
    await typeAtEnd(page, '最后又补的一句。')
    await saved(page)
    await waitForDocument(file, (text) => text.includes('最后又补的一句'))

    await openHistory(page)
    await page.waitForSelector('.history-row', { timeout: 10000 })
    const rows = await page.locator('.history-row').count()
    assert.equal(rows, 1)
    await page.locator('.history-row').first().click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { timeout: 10000 })

    // Restore, then type at once: the queued autosave of the *old* text must not
    // win. This is the race the restore's flush-then-write order exists for.
    await page.locator('.history-restore').click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { state: 'detached', timeout: 15000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await page.keyboard.type('恢复后马上写。')
    await saved(page)

    // The file holds the restored version plus the new sentence — not the last
    // sentence that was on screen before the restore.
    const after = await waitForDocument(
      file,
      (text) => text.includes('恢复后马上写')
    )
    const text = textOf(JSON.parse(after))
    assert.match(text, /第一版正文/)
    assert.match(text, /后来的一段/)
    assert.equal(text.includes('最后又补的一句'), false, `恢复后的文件里还有旧文字：${text}`)

    // The version that was replaced is in the list, with the reason it exists.
    const files = await snapshots(app.seed.dir)
    assert.ok(
      files.some((name) => name.includes('-before-restore')),
      `恢复前的版本应该还在：${files.join(', ')}`
    )
    await openHistory(page)
    await page.waitForSelector('.history-row', { timeout: 10000 })
    const list = await page.locator('.history-panel').innerText({ timeout: 5000 })
    assert.match(list, /恢复前/)

    // And restoring *that* one is possible: the way back exists after a restore.
    const restoredRows = await page.locator('.history-row').count()
    assert.ok(restoredRows >= 2, `历史里应有恢复前后两版以上：${restoredRows}`)
  } catch (error) {
    await shot(app, 'history-restore-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('恢复后撤销：旧文字不会因为一次撤销又回到文件里', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-undo', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('开题报告', '原始正文'))
      return { dir }
    }
  })
  try {
    const file = join(app.seed.dir, 'document.json')
    await openManuscript(page, '开题报告')
    await typeAtEnd(page, '第一次改动。')
    await saved(page)
    await waitForDocument(file, (text) => text.includes('第一次改动'))
    await typeAtEnd(page, '新加的一段。')
    await saved(page)
    await waitForDocument(file, (text) => text.includes('新加的一段'))

    await openHistory(page)
    await page.locator('.history-row').first().click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { timeout: 10000 })
    await page.locator('.history-restore').click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { state: 'detached', timeout: 15000 })
    await page.waitForSelector('.we-prose', { timeout: 10000 })
    await saved(page)

    // Undo is a new editor's history: it cannot reach across the restore and
    // put the old text back. The way back is the version in history.
    await act(page, 'click:sheet-text')
    await page.keyboard.press('Meta+z')
    // Nothing is being waited for here: the assertion is that the undo does NOT
    // reach the file, so the page has to be given the chance to write whatever
    // it was going to write. The old text would arrive in the queued autosave,
    // i.e. inside the debounce window, so this is the wait whose whole subject
    // is elapsed time.
    await page.waitForTimeout(1200) // time-is-the-subject: 撤销后给排队中的自动保存跑完，才能断言旧文字没有被写回文件
    const stored = textOf(JSON.parse(await readFile(file, 'utf8')))
    assert.match(stored, /原始正文/)
    assert.equal(stored.includes('新加的一段'), false, `撤销把旧文字带回来了：${stored}`)
  } catch (error) {
    await shot(app, 'history-undo-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('历史面板开着时切换文稿：面板关掉，比较视图不属于新文稿', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-switch', {
    seed: async ({ root }) => {
      await writeManuscript(root, '甲', manuscript('甲文稿', '甲正文'))
      await writeManuscript(root, '乙', manuscript('乙文稿', '乙正文'))
    }
  })
  try {
    await openManuscript(page, '甲')
    await typeAtEnd(page, '甲加一句。')
    await saved(page)
    await openHistory(page)
    await page.waitForSelector('.history-row', { timeout: 10000 })

    await page.locator('.manuscript-back').click({ timeout: 5000 })
    await openList(page, 2)
    await goto(page, { kind: 'manuscript', projectId: 'p1', folder: '乙' })
    await page.waitForSelector('.we-prose', { timeout: 10000 })

    assert.equal(await page.locator('.history-panel').count(), 0, '历史面板应该随着文稿关掉')
    assert.equal(await page.locator('.history-compare').count(), 0)
    assert.match(await page.locator('.we-page').innerText({ timeout: 5000 }), /乙正文/)
  } catch (error) {
    await shot(app, 'history-switch-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('从没保存过的文稿：历史是空的，只有一个空状态', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-empty', {
    seed: async ({ root }) => {
      // A paragraph with no text node: an empty text node is not valid
      // ProseMirror and would fail before the history is opened.
      await writeManuscript(root, '空文稿', {
        schemaVersion: 1,
        doc: {
          type: 'doc',
          attrs: { lang: 'zh', headingNumbering: true },
          content: [
            { type: 'title', content: [{ type: 'text', text: '空文稿' }] },
            { type: 'paragraph' }
          ]
        }
      })
    }
  })
  try {
    await openManuscript(page, '空文稿')
    await openHistory(page)
    await page.waitForSelector('.history-panel', { timeout: 5000 })
    await page.waitForFunction(
      () => Boolean(document.querySelector('.history-empty')),
      undefined,
      { timeout: 10000 }
    )
    assert.equal(await page.locator('.history-row').count(), 0)
    // No explanatory sentence: the empty state is one word.
    assert.equal((await page.locator('.history-empty').innerText()).trim(), '暂无')
  } catch (error) {
    await shot(app, 'history-empty-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('一份损坏的快照不影响列表，也不影响别的版本', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'history-corrupt', {
    seed: async ({ root }) => {
      const dir = await writeManuscript(root, '开题报告', manuscript('开题报告', '正文'))
      // A real version, then a file with a snapshot's name and junk inside it.
      const good = '2026-12-01T09-00-00.000Z-manual'
      await mkdir(join(dir, '.history'), { recursive: true })
      const payload = {
        version: 1,
        at: '2026-12-01T09:00:00.000Z',
        reason: 'manual',
        manuscript: {
          schemaVersion: 1,
          doc: {
            type: 'doc',
            attrs: { lang: 'zh', headingNumbering: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧版本的一句话' }] }]
          }
        },
        references: []
      }
      await writeFile(join(dir, '.history', `${good}.json.gz`), gzipSync(JSON.stringify(payload)))
      await writeFile(
        join(dir, '.history', '2026-12-02T10-00-00.000Z-auto.json.gz'),
        Buffer.from('not gzip at all')
      )
      return { dir }
    }
  })
  try {
    await openManuscript(page, '开题报告')
    await openHistory(page)
    await page.waitForSelector('.history-row', { timeout: 10000 })
    assert.equal(await page.locator('.history-row').count(), 1, '损坏的一份不应出现在列表里')
    // The good one still opens.
    await page.locator('.history-row').first().click({ timeout: 5000 })
    await page.waitForSelector('.history-compare', { timeout: 10000 })
    assert.match(await page.locator('.history-prose').innerText({ timeout: 5000 }), /旧版本的一句话/)
  } catch (error) {
    await shot(app, 'history-corrupt-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
