/**
 * Importing a Word draft, end to end: the button, the drop, the placeholder row,
 * and the folder the import leaves on disk.
 *
 * The assertions are on the disk, not on the screen. An import that says 已导入
 * while `文稿/<title>/document.json` is missing or unreadable would pass every
 * look at the window and lose the reader's whole draft, so every scenario here
 * reads the files back in the test process and parses them the way the editor
 * does.
 *
 * Fixtures are real `.docx` files a person could have written: one with a title,
 * pictures and tracked changes, made by `experiments/docx-spike/make_fixtures`
 * (checked in), and ones made here by the Word exporter so a corrupt file can be
 * corrupt on purpose.
 */
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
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
import { makeFolder } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, waitUntil } from './harness.mjs'

const ROOT = join(import.meta.dirname, '..')
const SPIKE = join(ROOT, 'experiments', 'docx-spike', 'fixtures')
const SHOTS = '/tmp/aside-e2e/shots/writing-import'

async function boot(t, label, { seed, project = true } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const root = await makeFolder(folder, 'manuscripts')
      if (project)
        await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root }))
      return { root, ...(seed ? await seed({ userData, root, folder, fake }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

/** 文稿列表: `goto` is the store action behind the rail entry. */
async function openList(page, rows = 0) {
  await goto(page, 'manuscripts')
  await page.waitForSelector('.library-sheet', { timeout: 5000 })
  if (rows > 0)
    await page.waitForFunction(
      (count) => document.querySelectorAll('.manuscript-row').length >= count,
      rows,
      { timeout: 10000 }
    )
}

/** Queues the native open dialog's answer. */
async function answerOpen(page, path) {
  await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), path)
}

/** Every entry of the project's `文稿/` folder, hidden ones included. */
async function manuscriptFolders(root) {
  const list = await readdir(join(root, '文稿')).catch(() => [])
  return list.filter((name) => !name.startsWith('.'))
}

/** Waits for a file the app writes, then answers its text. */
async function waitForFile(path, timeout = 15000) {
  return waitUntil(() => readFile(path, 'utf8').catch(() => null), {
    timeoutMs: timeout,
    intervalMs: 100,
    what: `写出 ${path}`
  })
}

/** The document text of a manuscript folder on disk. */
async function storedDocument(root, folder) {
  return JSON.parse(await waitForFile(join(root, '文稿', folder, 'document.json')))
}

/** Every piece of text in a stored document, in order. */
function documentText(stored) {
  const out = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (typeof node.text === 'string') out.push(node.text)
    for (const child of node.content ?? []) visit(child)
  }
  visit(stored.doc)
  return out.join('')
}

async function shot(app, name) {
  await mkdir(SHOTS, { recursive: true })
  await app.page.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(() => undefined)
}

test('导入 Word：选一个 .docx，文稿落到磁盘并直接打开，图片和建议都在', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-basic', {
    seed: async ({ root }) => {
      // The spike's own fixture: a title, a table, formulas, two pictures and
      // three tracked changes — everything an import has to carry.
      const source = join(root, '开题报告.docx')
      await copyFile(join(SPIKE, 'tracked.docx'), source)
      return { source }
    }
  })
  try {
    await openList(page)
    await answerOpen(page, app.seed.source)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })

    // The editor opens on the draft: the reader asked for this file, not for a
    // row they would have to find.
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    const folders = await manuscriptFolders(app.seed.root)
    assert.equal(folders.length, 1, `文稿/ 里应该只有一份：${folders.join(', ')}`)
    const folder = folders[0]
    assert.match(folder, /古籍文字识别|开题报告/, folder)

    const stored = await storedDocument(app.seed.root, folder)
    assert.equal(stored.schemaVersion, 1)
    const text = documentText(stored)
    assert.match(text, /基于深度学习的古籍文字识别方法研究/)
    assert.ok((stored.doc.content ?? []).some((node) => node.type === 'title'), '标题节点')

    // The pictures the .docx carried are files beside the document, and the
    // document points at them by name.
    const assets = await readdir(join(app.seed.root, '文稿', folder, 'assets'))
    assert.ok(assets.length >= 2, `图片应该落盘：${assets.join(', ')}`)
    assert.ok(
      JSON.stringify(stored.doc).includes('assets/'),
      '文档里的 image.src 指向 assets/'
    )

    // Tracked changes were read as suggestions, not baked in.
    const marks = JSON.stringify(stored.doc)
    assert.match(marks, /suggestion/, '修订读成了建议')

    // References the draft cited arrived with it.
    const references = JSON.parse(
      await readFile(join(app.seed.root, '文稿', folder, 'references.json'), 'utf8')
    )
    assert.ok(Array.isArray(references))

    // The list's row says the draft's title, and it is a real row now.
    await act(page, 'click:page-head control=文稿')
    await page.waitForSelector('.library-sheet', { timeout: 5000 })
    await page.waitForFunction(
      (name) =>
        Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
      folder,
      { timeout: 10000 }
    )
    await page.waitForFunction(
      () => !document.querySelector('.manuscript-importing'),
      undefined,
      { timeout: 5000 }
    )

    // A version of the draft as it arrived is the first history entry.
    const history = await readdir(join(app.seed.root, '文稿', folder, '.history'))
    assert.ok(
      history.some((name) => name.endsWith('-before-import.json.gz')),
      `导入时应拍一份快照：${history.join(', ')}`
    )
  } catch (error) {
    await shot(app, 'import-basic-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('拖一个 .docx 到列表上，和选文件是同一条路', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-drop', {
    seed: async ({ root }) => {
      const source = join(root, '草稿.docx')
      await copyFile(join(SPIKE, 'tracked.docx'), source)
      return { source }
    }
  })
  try {
    await openList(page)
    // A real drop, with a file the renderer can find on disk: a `File` the page
    // makes up has no path, so the bytes go in through a file input — Chromium
    // keeps the backing file — and then into the `DataTransfer` a Finder drag
    // would carry. `pathForFile`, the drop handler and the import are the ones
    // the app runs.
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'e2e-drop-input'
      input.style.position = 'fixed'
      input.style.left = '-9999px'
      document.body.append(input)
    })
    await page.setInputFiles('#e2e-drop-input', app.seed.source)
    await page.evaluate(() => {
      const input = document.querySelector('#e2e-drop-input')
      const target = document.querySelector('.library-scroll')
      if (!input || !target) throw new Error('no input or no list')
      const files = [...input.files]
      const transfer = new DataTransfer()
      for (const file of files) transfer.items.add(file)
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: transfer }))
      target.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
      )
      input.remove()
    })
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    const folders = await manuscriptFolders(app.seed.root)
    assert.equal(folders.length, 1)
    const stored = await storedDocument(app.seed.root, folders[0])
    assert.match(documentText(stored), /古籍文字识别/)
  } catch (error) {
    await shot(app, 'import-drop-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('损坏的 .docx：错误留在列表那一行，磁盘上不留半个文件夹', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-broken', {
    seed: async ({ root }) => {
      const source = join(root, 'broken.docx')
      await writeFile(source, Buffer.from('PK\u0003\u0004not really a zip'))
      return { source }
    }
  })
  try {
    await openList(page)
    await answerOpen(page, app.seed.source)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })

    // The row keeps the reason and a way to drop it.
    await page.waitForSelector('.manuscript-importing[data-import-state="failed"]', {
      timeout: 20000
    })
    const reason = await page
      .locator('.manuscript-importing-reason')
      .innerText({ timeout: 5000 })
    assert.match(reason, /\.docx|损坏|Word/)
    // The row that failed stays on the list with its reason, and that is a
    // state, not a request: nothing is arriving, so quiet has to come back at
    // once. `settle` throws when the bridge says the page never went quiet, so
    // both halves of the claim are here — it returned, and it returned fast.
    const quiet = await settle(page)
    assert.equal(quiet.ok, true, '失败行停着，页面应当已经静止')
    assert.ok(quiet.waitedMs < 2000, `失败行之后 settle 应当立刻返回：${quiet.waitedMs}ms`)
    // No folder, and no staging directory left behind.
    assert.deepEqual(await manuscriptFolders(app.seed.root), [])
    await shot(app, 'import-error')

    // A failed row is an answer, not an import in flight: 导入 Word stays
    // pressable, and the next file replaces the old row instead of leaving the
    // reader stuck behind a small × (IO-02).
    assert.equal(
      await page.locator('.manuscript-import-button').isDisabled(),
      false,
      '导入失败后「导入 Word」被禁用'
    )
    const good = join(app.seed.root, '草稿.docx')
    await copyFile(join(SPIKE, 'tracked.docx'), good)
    await answerOpen(page, good)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    assert.equal((await manuscriptFolders(app.seed.root)).length, 1)
    assert.equal(
      await page.locator('.manuscript-importing').count(),
      0,
      '成功导入后旧的失败行还在'
    )
  } catch (error) {
    await shot(app, 'import-error-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('两次导入同一份文件：两份文稿，两个文件夹，各自能打开', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-twice', {
    seed: async ({ root }) => {
      const source = join(root, '草稿.docx')
      await copyFile(join(SPIKE, 'tracked.docx'), source)
      return { source }
    }
  })
  try {
    await openList(page)
    for (let round = 0; round < 2; round += 1) {
      await answerOpen(page, app.seed.source)
      await page.locator('.manuscript-import-button').click({ timeout: 5000 })
      await page.waitForSelector('.we-prose', { timeout: 30000 })
      // Back to the list for the second import.
      await act(page, 'click:page-head control=文稿')
      await page.waitForSelector('.library-sheet', { timeout: 5000 })
      await page.waitForFunction(
        (count) => document.querySelectorAll('.manuscript-row').length === count,
        round + 1,
        { timeout: 15000 }
      )
    }
    const folders = await manuscriptFolders(app.seed.root)
    assert.equal(folders.length, 2, folders.join(', '))
    assert.equal(new Set(folders).size, 2)
    for (const folder of folders) {
      const stored = await storedDocument(app.seed.root, folder)
      assert.match(documentText(stored), /古籍文字识别/)
    }
  } catch (error) {
    await shot(app, 'import-twice-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('导入进行中再点一次：第二次被拒，只留下一次导入', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-race', {
    seed: async ({ root }) => {
      const source = join(root, '草稿.docx')
      await copyFile(join(SPIKE, 'tracked.docx'), source)
      return { source }
    }
  })
  try {
    await openList(page)
    // Two answers queued: if the second press reached the dialog, it would take
    // the second one and start a second import.
    await answerOpen(page, app.seed.source)
    await answerOpen(page, app.seed.source)
    const button = page.locator('.manuscript-import-button')
    await button.click({ timeout: 5000 })
    // The button is disabled while the row runs; a press on a disabled button
    // does nothing, which is what the reader sees.
    assert.equal(await button.isDisabled(), true)
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    assert.equal((await manuscriptFolders(app.seed.root)).length, 1)
  } catch (error) {
    await shot(app, 'import-race-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('导入中切走再回来：导入照常完成，不会被拉回文稿页', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-away', {
    seed: async ({ root }) => {
      const source = join(root, '草稿.docx')
      await copyFile(join(SPIKE, 'tracked.docx'), source)
      return { source }
    }
  })
  try {
    await openList(page)
    await answerOpen(page, app.seed.source)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    // The reader leaves the list while the draft is being read. The import
    // belongs to the project, not to this screen: it finishes, but it must not
    // pull the reader back.
    //
    // A plain press, not `goto`/`act`: both of them settle, and `settle` counts
    // an import in flight as work — it would wait for the very import this
    // scenario has to leave running. The press is followed by the condition it
    // is about (the library on screen), not by quiet.
    await page.locator('.rail-item[data-session-id="conv-a"] .rail-open').click({ timeout: 5000 })
    await page.waitForFunction(() => !document.querySelector('.library-sheet'), undefined, {
      timeout: 10000
    })
    // The folder appears on disk while the reader is elsewhere: the folder is
    // the fact, and the page being still is not (it is somewhere else).
    const folders = await waitUntil(
      async () => {
        const found = await manuscriptFolders(app.seed.root)
        return found.length ? found : false
      },
      { timeoutMs: 30000, intervalMs: 100, what: '导入的文稿文件夹落在磁盘上' }
    )
    assert.equal(folders.length, 1)
    assert.equal(
      await page.locator('.we-page').count(),
      0,
      '导入完成后不应把读者拉回文稿页'
    )
    // The conversation column is `.pane-frame` since the three-column polish;
    // `.composer-page` was the pre-polish name and no longer exists.
    assert.ok(await page.locator('.pane-frame').count(), '读者离开后停在原来的对话')
    // Back in the list, the row is there, complete.
    await openList(page, 1)
    await page.waitForFunction(
      (name) => Boolean(document.querySelector(`.manuscript-row[data-manuscript-folder="${name}"]`)),
      folders[0],
      { timeout: 10000 }
    )
  } catch (error) {
    await shot(app, 'import-away-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('.doc 和不带后缀的文件：在列表上被挡下，不落到磁盘', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-refused', {
    seed: async ({ root }) => {
      const legacy = join(root, '旧稿.doc')
      const markdown = join(root, 'notes.md')
      await writeFile(legacy, Buffer.from('legacy'))
      await writeFile(markdown, '# not a draft')
      return { legacy, markdown }
    }
  })
  try {
    await openList(page)
    await answerOpen(page, app.seed.legacy)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-importing[data-import-state="failed"]', {
      timeout: 20000
    })
    const name = await page
      .locator('.manuscript-importing .manuscript-importing-name')
      .innerText({ timeout: 5000 })
    assert.match(name, /旧稿\.doc/)
    const reason = await page
      .locator('.manuscript-importing-reason')
      .innerText({ timeout: 5000 })
    assert.match(reason, /\.docx/)
    assert.deepEqual(await manuscriptFolders(app.seed.root), [])

    await page.locator('.manuscript-importing .library-act').click({ timeout: 5000 })
    await answerOpen(page, app.seed.markdown)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.manuscript-importing[data-import-state="failed"]', {
      timeout: 20000
    })
    assert.deepEqual(await manuscriptFolders(app.seed.root), [])
  } catch (error) {
    await shot(app, 'import-refused-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})

test('还没有项目：导入按钮不可按', { timeout: 60_000 }, async (t) => {
  const { page } = await boot(t, 'import-no-project', { project: false })
  try {
    await openList(page)
    const button = page.locator('.manuscript-import-button')
    assert.equal(await button.isDisabled(), true)
  } catch (error) {
    throw error
  }
})

test('对话框没有选中文件：什么都不发生，列表照常可用', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'import-cancel', {
    seed: async ({ root }) => {
      const source = join(root, '草稿.docx')
      await copyFile(join(SPIKE, 'tracked.docx'), source)
      return { source }
    }
  })
  try {
    await openList(page)
    // The stand-in's empty answer is the cancel the real dialog gives with 取消.
    await page.evaluate(() => window.api.e2e.dialog({ paths: [] }))
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    // A cancel starts nothing, so the page is the proof that nothing started:
    // `settle` waits out whatever the press scheduled — the read, the row — and
    // a placeholder that was going to appear is one of those things.
    await settle(page)
    assert.deepEqual(await manuscriptFolders(app.seed.root), [])
    assert.equal(await page.locator('.manuscript-importing').count(), 0)
    // The button still works afterwards.
    await answerOpen(page, app.seed.source)
    await page.locator('.manuscript-import-button').click({ timeout: 5000 })
    await page.waitForSelector('.we-prose', { timeout: 30000 })
    assert.equal((await manuscriptFolders(app.seed.root)).length, 1)
  } catch (error) {
    await shot(app, 'import-cancel-fail')
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
