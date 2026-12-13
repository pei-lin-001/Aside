import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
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
  writeSettings,
  tinyPdf
} from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { act, goto, launchApp, settle, unfoldRail, waitUntil } from './harness.mjs'

/**
 * 文稿 and the world around it: pictures pasted in, the four 导出 formats, the
 * reference picker, and quitting with a save queued.
 *
 * The byte-level checks live here rather than in the list scenarios because each
 * of them starts from a manuscript with an image already in it — the single
 * paste path that produces `assets/<hash>.<ext>` is the editor's, and dragging
 * a real paste through a hidden window needs a Chromium clipboard a test can
 * write; the file's own address is what every reader-visible rule depends on.
 *
 * The exports are read from disk here, in the test process: an export's whole
 * point is the file, and a notice that says 已导出 while the folder is empty is
 * exactly the bug these scenarios exist to catch.
 */

const PAPER_ID = 'aaaaaaaaaaaaaaaa'
const FIGURE = 'diagram.png'

/** One reference, so the exported `.bib` has an entry and not only its header. */
const REFERENCES = [
  {
    id: 'li2020',
    type: 'article-journal',
    title: '面向长文档的增量排版方法',
    author: [{ family: '李', given: '明' }],
    'container-title': '计算机学报',
    issued: { 'date-parts': [[2020]] },
    volume: '43',
    issue: '2',
    page: '1-10'
  }
]

const PNG = Buffer.from(
  // A 1×1 transparent PNG; small enough to paste into a document and to read
  // back byte-for-byte as the content hash's input.
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64'
)

// A real picture for the exports: the Typst compiler decodes it, so a PNG whose
// CRC only Chromium tolerates would fail the PDF and pass the docx.
const FIGURE_BYTES = readFileSync(
  join(import.meta.dirname, '..', 'tests', 'fixtures', 'writing', 'assets', 'pipeline.png')
)

async function boot(t, label, { seed, papers = false } = {}) {
  const app = await launchApp({
    label,
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', title: '写作', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      if (papers) {
        await writePaper(userData, {
          id: PAPER_ID,
          title: 'A Small Fixture Paper',
          authors: ['Ada Lovelace', 'Alan Turing'],
          year: 1998
        }, tinyPdf('A fixture sentence.'))
        await writePaperIndex(userData, [
          {
            id: PAPER_ID,
            title: 'A Small Fixture Paper',
            authors: ['Ada Lovelace', 'Alan Turing'],
            year: 1998,
            status: 'ready',
            projectIds: [],
            addedAt: 1
          }
        ])
      }
      return { project, ...(seed ? await seed({ userData, root: project, fake }) : {}) }
    }
  })
  t.after(() => app.close())
  const page = app.page
  await page.waitForSelector('.rail-mark', { timeout: 20000 })
  return { app, page }
}

const entry = (page, label) => page.locator(`.rail-entry[aria-label="${label}"]`)

/**
 * `manuscript()` plus a figure whose bytes sit in the draft's own `assets/`.
 * The image is what the LaTeX and Markdown exporters have to copy beside the
 * document, and what Word has to embed in the .docx.
 */
async function manuscriptWithFigure(root, folder, title, text) {
  const dir = await writeManuscript(
    root,
    folder,
    {
      schemaVersion: 1,
      doc: {
        type: 'doc',
        attrs: { lang: 'zh', headingNumbering: true },
        content: [
          { type: 'title', content: [{ type: 'text', text: title }] },
          { type: 'paragraph', content: [{ type: 'text', text }] },
          {
            type: 'figure',
            attrs: { id: 'fig-diagram' },
            content: [
              { type: 'image', attrs: { src: `assets/${FIGURE}`, alt: '示意图', width: 480, height: 200 } },
              { type: 'figure_caption', content: [{ type: 'text', text: '示意图' }] }
            ]
          }
        ]
      }
    },
    REFERENCES
  )
  await writeFile(join(dir, 'assets', FIGURE), FIGURE_BYTES)
  return dir
}

/**
 * A page count from `pdfinfo` when the machine has it, otherwise from the page
 * objects in the file. The fallback excludes `/PageLabel` and `/Pages`.
 */
function pdfPages(path, bytes) {
  try {
    const info = execFileSync('pdfinfo', [path], { encoding: 'utf8', timeout: 15000 })
    const pages = /^Pages:\s+(\d+)$/m.exec(info)
    if (pages) return Number(pages[1])
  } catch {
    // pdfinfo is not part of the project; the object count is the fallback.
  }
  return (bytes.toString('latin1').match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length
}

/** Every `<w:t>` run joined: Word breaks a sentence into runs, the words are what matters. */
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
  return waitUntil(() => readFile(path), {
    timeoutMs: timeout,
    what: `写出 ${path}`
  })
}

/** A manuscript by folder: `goto` takes the same action the list row calls. */
async function openManuscript(page, folder, projectId = 'p1') {
  await goto(page, { kind: 'manuscript', projectId, folder })
  await page.waitForSelector('.we-page', { timeout: 10000 })
  await settle(page)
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

test('粘贴图片：落到 assets/<内容哈希>.<扩展名>，文档里引的是它', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-asset', {
    seed: async ({ root }) =>
      writeManuscript(root, '带图', manuscript('带图', '正文'))
  })
  try {
    await openManuscript(page, '带图')
    // The editor's contenteditable is the paste target; the page element above
    // it is the sheet around the document.
    await page.locator('.we-prose').click({ timeout: 5000 })
    await page.keyboard.press('End')

    // A real paste event through the editor's own handler, with the bytes a
    // clipboard would carry. The asset store is the whole point: IPC, hash,
    // extension, and the `src` that reaches the document.
    console.error('[step] paste')
    await page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const file = new File([bytes], 'paste.png', { type: 'image/png' })
      const data = new DataTransfer()
      data.items.add(file)
      const target = document.querySelector('.we-prose')
      target?.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      )
    }, PNG.toString('base64'))

    // The editor awaits `saveAsset` before it inserts the figure, so the file
    // being on disk is the condition for the document to name it.
    console.error('[step] wait figure')
    await page.waitForFunction(
      () => Boolean(document.querySelector('.we-page figure img[src^="aside://manuscript"]')),
      undefined,
      { timeout: 15000 }
    )
    console.error('[step] saved')
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 15000 }
    )
    const dir = join(app.seed.project, '文稿', '带图')
    const assets = await page.evaluate((target) => window.api.e2e.dir(target), join(dir, 'assets'))
    assert.equal(assets.length, 1)
    assert.match(assets[0], /^[a-f0-9]{64}\.png$/)

    const text = await readFile(join(dir, 'document.json'), 'utf8')
    assert.match(text, new RegExp(`assets/${assets[0]}`))
    // The bytes are the paste's bytes, not a re-encode.
    assert.deepEqual(await readFile(join(dir, 'assets', assets[0])), PNG)

    // The image renders through the custom protocol, not through a data URL.
    const loaded = await page.evaluate(async () => {
      const image = document.querySelector('.we-page figure img')
      if (!image) return 'no image'
      return await image.decode().then(
        () => (image.naturalWidth > 0 ? 'ok' : 'empty'),
        (error) => String(error)
      )
    })
    assert.equal(loaded, 'ok')
    // And it is the custom protocol, not a data URL: the bytes stay in the
    // folder and the renderer only holds an address.
    const protocol = await page.evaluate(
      () => new URL(document.querySelector('.we-page figure img')?.getAttribute('src') ?? '').protocol
    )
    assert.equal(protocol, 'aside:')
  } catch (error) {
    console.log(await app.screenshot('writing-asset-fail'))
    throw error
  }
})

test('导出四种格式：主文件真实可读，陪衬文件在旁边，提示带在访达中显示', { timeout: 180_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-export-formats', {
    seed: async ({ root }) => manuscriptWithFigure(root, '开题报告', '开题报告', '正文一句。')
  })
  try {
    await openManuscript(page, '开题报告')
    const out = join(app.userData, 'exports')
    const formats = [
      { label: 'Word', file: '开题报告.docx' },
      { label: 'PDF', file: '开题报告.pdf' },
      { label: 'LaTeX', file: '开题报告.tex' },
      { label: 'Markdown', file: '开题报告.md' }
    ]
    for (const format of formats) {
      const target = join(out, format.file)
      await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
      await act(page, 'click:page-head control=导出')
      await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
      await page
        .locator('.manuscript-export-menu .library-menu-row', { hasText: format.label })
        .click({ timeout: 5000 })
      // The notice arrives below the page head, under the pointer that just
      // pressed the menu row. A pointer resting on its button pauses the
      // countdown by design; move it off so this scenario waits on the clock.
      await page.mouse.move(8, 760)

      // The notice is the app saying it is done; the file below is checked on
      // its own, so a notice without bytes cannot pass. An error is the other
      // answer and is read here rather than after it has timed out.
      console.error(`[step] ${format.label}`)
      const outcome = await page.waitForFunction(
        () => {
          if (document.querySelector('.notice.is-state')?.textContent?.includes('已导出')) return 'exported'
          const error = document.querySelector('.notice.is-error')
          if (error?.textContent?.trim()) return `error: ${error.textContent}`
          return false
        },
        undefined,
        { timeout: 30_000, polling: 100 }
      )
      assert.equal(await outcome.jsonValue(), 'exported', `${format.label} 导出没有完成`)
      const notice = await page.locator('.notice').innerText({ timeout: 5000 })
      assert.match(notice, /已导出/, `${format.label} 的提示没有说已导出`)
      // 已导出 carries the way to the folder, because the save dialog could
      // have been anywhere. It is a state notice, so it is read before its 2.5 s
      // are up.
      assert.equal(
        await page.locator('.notice-action').innerText({ timeout: 5000 }),
        '在访达中显示',
        `${format.label} 的提示没有带动作`
      )

      if (format.label === 'Word') {
        // A .docx is a zip; the body is an XML part, and the picture is a media
        // part Word knows how to place.
        const bytes = await readFile(target)
        const entries = unzipSync(new Uint8Array(bytes))
        assert.ok(entries['word/document.xml'], 'docx 里没有 word/document.xml')
        const text = docxText(strFromU8(entries['word/document.xml']))
        assert.match(text, /开题报告/, 'docx 正文里没有题目')
        assert.match(text, /正文一句/, 'docx 正文里没有正文')
        const media = Object.keys(entries).filter((name) => name.startsWith('word/media/'))
        assert.equal(media.length, 1, `docx 里的图片数不对：${media.join(', ') || '没有'}`)
        assert.deepEqual(Buffer.from(entries[media[0]]), FIGURE_BYTES)
      }

      if (format.label === 'PDF') {
        const bytes = await readFile(target)
        assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-')
        const pages = pdfPages(target, bytes)
        assert.ok(pages >= 1, `PDF 页数是 ${pages}`)
      }

      if (format.label === 'LaTeX') {
        const tex = await readFile(target, 'utf8')
        assert.match(tex, /开题报告/, 'tex 里没有题目')
        // The .bib beside it is the bibliography a journal or BibTeX can use.
        const bib = await readFile(join(out, '开题报告.bib'), 'utf8')
        assert.match(bib, /@article\{li2020/, '.bib 里没有文献条目')
        // The figure is written at the path the .tex includes, so a compile in
        // this folder finds it; the bytes are the manuscript's own.
        assert.match(tex, /\\includegraphics(?:\[[^\]]*\])?\{assets\/diagram\.png\}/)
        assert.deepEqual(await readFile(join(out, 'assets', FIGURE)), FIGURE_BYTES)
      }

      if (format.label === 'Markdown') {
        const md = await readFile(target, 'utf8')
        assert.match(md, /^---\ntitle: "开题报告"/)
        // Pandoc's figure form: the caption is the alt text, the path is the one
        // the exporter wrote the bytes to.
        assert.match(md, /!\[示意图\]\(assets\/diagram\.png\)/)
        assert.deepEqual(await readFile(join(out, 'assets', FIGURE)), FIGURE_BYTES)
      }

      // Let the state notice leave before the next format; otherwise the next
      // 已导出 could be read off this one. The button is enabled again only when
      // the export's own `finally` has run.
      // A state carrying 在访达中显示 lives 8 s in this build (the undo notice's
      // lifetime), so the wait has to outlast it rather than race it.
      await page.waitForFunction(() => !document.querySelector('.notice.is-state'), undefined, {
        timeout: 12_000
      })
      await page.waitForFunction(
        () => !document.querySelector('.manuscript-export')?.hasAttribute('disabled'),
        undefined,
        { timeout: 5000 }
      )
    }

    // The chosen Chinese names, not sanitised ones.
    const names = await readdir(out)
    for (const format of formats) assert.ok(names.includes(format.file), `${format.file} 没有写出`)
  } catch (error) {
    const note = await page.locator('.notice').innerText({ timeout: 1000 }).catch(() => '')
    if (note) console.log(`[notice] ${note}`)
    for (const line of app.consoleLines) console.log(line)
    console.log(await app.screenshot('writing-export-formats-fail'))
    throw error
  }
})

test(
  '导出写不进去：提示说「写入」和目录名，不是笼统的「没有权限读取」',
  { timeout: 90_000 },
  async (t) => {
    const { app, page } = await boot(t, 'writing-export-readonly', {
      seed: async ({ root }) => writeManuscript(root, '要导出的', manuscript('要导出的', '正文一句。'))
    })
    const dir = join(app.userData, 'readonly')
    await mkdir(dir, { recursive: true })
    await chmod(dir, 0o500)
    try {
      await openManuscript(page, '要导出的')
      const target = join(dir, '要导出的.md')
      await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
      await act(page, 'click:page-head control=导出')
      await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
      await page.locator('.manuscript-export-menu .library-menu-row', { hasText: 'Markdown' }).click()
      await page.waitForSelector('.notice.is-error', { timeout: 30000 })
      const text = await page.locator('.notice-text').innerText()
      assert.match(text, /无法写入「readonly」/, `提示没有说写入和目录：${text}`)
      assert.match(text, /没有权限/, `提示没有说原因：${text}`)
      assert.doesNotMatch(text, /读取/, `把写入失败说成了读取：${text}`)
      // Nothing was written, not even an empty file.
      assert.deepEqual(await readdir(dir), [])
      await settle(page)
      assert.equal(
        await page.locator('.manuscript-export-menu').count(),
        0,
        '导出失败后菜单没有收起'
      )
      await app.screenshot('writing-export-readonly')
    } finally {
      await chmod(dir, 0o755)
    }
  }
)

test('导出中切走：导出照常完成，提示仍出现', { timeout: 90_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-export-leave', {
    seed: async ({ root }) => {
      await writeManuscript(root, '要导出的', manuscript('要导出的', '正文一句。'))
      await writeManuscript(root, '别的', manuscript('别的', '正文'))
    }
  })
  try {
    await openManuscript(page, '要导出的')
    // A state notice lives 2.5 s; this scenario leaves the view while the file
    // is still being written, so every 已导出 that reaches the screen is
    // recorded here rather than raced for after coming back.
    await page.evaluate(() => {
      const seen = []
      window.__exportNotices = seen
      const record = () => {
        const line = document.querySelector('.notice.is-state')
        if (!line || !line.textContent?.includes('已导出')) return
        const entry = {
          text: line.querySelector('.notice-text')?.textContent ?? '',
          action: line.querySelector('.notice-action')?.textContent ?? ''
        }
        if (!seen.some((item) => item.text === entry.text && item.action === entry.action)) {
          seen.push(entry)
        }
      }
      record()
      new MutationObserver(record).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      })
    })

    const target = join(app.userData, 'out', '要导出的.md')
    await page.evaluate((file) => window.api.e2e.dialog({ filePath: file }), target)
    await act(page, 'click:page-head control=导出')
    await page.waitForSelector('.manuscript-export-menu', { timeout: 5000 })
    await page
      .locator('.manuscript-export-menu .library-menu-row', { hasText: 'Markdown' })
      .click({ timeout: 5000 })
    // Leave the view while the export is running. Its work belongs to the
    // manuscript, not to the screen, so it must finish and report either way.
    await act(page, 'click:page-head control=文稿')
    await page.waitForSelector('.library-sheet', { timeout: 5000 })

    const written = await waitForFile(target, 20_000)
    assert.match(written.toString('utf8'), /正文一句/)
    await page.waitForFunction(() => (window.__exportNotices?.length ?? 0) > 0, undefined, {
      timeout: 5000
    })
    const notices = await page.evaluate(() => window.__exportNotices)
    assert.match(notices[0].text, /已导出/)
    assert.equal(notices[0].action, '在访达中显示')
  } catch (error) {
    console.log(await app.screenshot('writing-export-leave-fail'))
    throw error
  }
})

test('退出前写完：存盘后关窗口，重开句子还在', { timeout: 60_000 }, async (t) => {
  const first = await launchApp({
    label: 'writing-quit-a',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', projectId: 'p1' }))
      const project = await makeFolder(folder, 'manuscripts')
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      await writeManuscript(project, '开题报告', manuscript('开题报告', '正文'))
      return { project }
    }
  })
  let second
  try {
    const page = first.page
    await page.waitForSelector('.rail-mark', { timeout: 20000 })
    await openManuscript(page, '开题报告')
    await page.locator('.we-page p').last().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.type('退出前的一句。')
    // Quit inside the debounce: the flush on the way out is the only thing
    // that can save this sentence.
    await first.app.close().catch(() => undefined)
    const text = await readFile(join(first.seed.project, '文稿', '开题报告', 'document.json'), 'utf8')
    assert.match(text, /退出前的一句/)

    // And a second launch reads it back. The rail may come back folded (it
    // was folded on the manuscript page, and the window is the same size), so
    // readiness is the page itself, not the rail. 文稿's entry is unfolded
    // below, the way the reader would.
    second = await launchApp({ label: 'writing-quit-b', dataDir: first.userData, mineru: false, seed: async () => undefined })
    const page2 = second.page
    await page2.waitForSelector('[data-landmark="middle"]', { timeout: 20000 })
    await unfoldRail(page2)
    await entry(page2, '文稿').click({ timeout: 5000 })
    await page2.waitForSelector('.library-sheet', { timeout: 5000 })
    await page2.waitForFunction(
      () => Boolean(document.querySelector('.manuscript-row')),
      undefined,
      { timeout: 10000 }
    )
    await page2.locator('.manuscript-row .library-main').click({ timeout: 5000 })
    await page2.waitForSelector('.we-page', { timeout: 5000 })
    await page2.waitForFunction(
      () => document.querySelector('.we-page')?.textContent?.includes('退出前的一句'),
      undefined,
      { timeout: 5000 }
    )
  } catch (error) {
    console.log(await (second ?? first).screenshot('writing-quit-fail'))
    throw error
  } finally {
    await second?.close().catch(() => undefined)
    await first.close().catch(() => undefined)
  }
})

test('渲染进程不回话：超时后照样退得出去', { timeout: 60_000 }, async () => {
  // The failure this guards: a page that never answers `writing:leaving` (a
  // crashed dev renderer, a reload mid-quit) leaves `before-quit` prevented
  // forever, and the app stays alive with no window. The grace is the only
  // thing that ends it, so the assertion is about the process, not the UI.
  const app = await launchApp({
    label: 'writing-quit-mute',
    seed: async ({ userData, fake }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      await writeSession(userData, makeSession({ id: 'conv-a', projectId: 'p1' }))
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: '/tmp/aside-e2e/unused' }))
    }
  })
  try {
    await app.page.waitForSelector('.rail-mark', { timeout: 20000 })
    // Swallow the question: the preload's own listener is replaced, so nothing
    // ever sends `writing:left` back.
    await app.page.evaluate(() => {
      window.api.onLeaving(() => new Promise(() => {}))
    })
    const started = Date.now()
    const pid = app.app.process().pid
    await app.app.evaluate(({ app }) => app.quit())
    // The wait is for a process to disappear, not for the page: there is no
    // page left to ask. Each turn asks the kernel (`kill(pid, 0)`) whether the
    // app is still alive, and `aliveFor` is the answer the assertions read.
    const ended = await waitUntil(
      () => {
        try {
          process.kill(pid, 0)
          return false
        } catch {
          return true
        }
      },
      { timeoutMs: 15_000, intervalMs: 250, what: '应用退出（进程消失）' }
    ).then(() => true, () => false)
    const aliveFor = ended ? Date.now() - started : -1
    // 3 s grace plus the time Electron needs to tear down; anything near the
    // harness's own 8 s kill would mean the grace is not doing the work.
    assert.ok(aliveFor >= 0, '应用在超时后仍然活着')
    assert.ok(aliveFor < 8000, `退出用了 ${aliveFor} ms`)
  } catch (error) {
    console.log(await app.screenshot('writing-quit-mute-fail'))
    throw error
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('两个快速新建：名字不冲突，各是各的文件夹', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-create-race')
  try {
    await entry(page, '文稿').click({ timeout: 5000 })
    await page.waitForSelector('.library-drop', { timeout: 5000 })
    // Both calls are in flight before either answers: the folder names have to
    // be decided on disk, not from a list the other creator has not updated.
    const folders = await page.evaluate(async () => {
      const [one, two] = await Promise.all([
        window.api.writing.create('p1'),
        window.api.writing.create('p1')
      ])
      return [one.folder, two.folder]
    })
    assert.notEqual(folders[0], folders[1])
    assert.deepEqual(folders.slice().sort(), ['未命名文稿', '未命名文稿 2'])
    const names = await page.evaluate(
      (target) => window.api.e2e.dir(target),
      join(app.seed.project, '文稿')
    )
    assert.deepEqual(names.sort(), folders.slice().sort())
  } catch (error) {
    console.log(await app.screenshot('writing-create-race-fail'))
    throw error
  }
})

/**
 * The citation picker, opened from the editor's own door: the sheet's rows are
 * a popover with no landmark of their own, so those presses stay locators.
 */

 test('选文献浮层：论文库里的论文能选，.bib 能导入', { timeout: 60_000 }, async (t) => {
  const { app, page } = await boot(t, 'writing-reference', {
    papers: true,
    seed: async ({ root, userData }) => {
      await writeManuscript(root, '开题报告', manuscript('开题报告', '正文'))
      const bib = join(userData, 'refs.bib')
      const { writeFile } = await import('node:fs/promises')
      await writeFile(
        bib,
        '@article{lovelace1998,\n  title = {A BibTeX Paper},\n  author = {Lovelace, Ada},\n  year = {1998}\n}\n'
      )
      return { bib }
    }
  })
  try {
    await openManuscript(page, '开题报告')
    // Two widths: 1024 with the conversation open leaves the bar 364px of room
    // and 1728 leaves it the paper's own 500 — the insert row is on the bar at
    // both, and the picker behind it must be the same one.
    await page.waitForSelector('.margin', { timeout: 5000 })
    for (const width of [1024, 1728]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForFunction((next) => window.innerWidth === next, width, { timeout: 10000 })
      // The right column re-clamps after the resize and may animate, so the bar
      // can fold and unfold on the way: wait until the row has held for 300ms.
      await page.evaluate(async () => {
        const state = () =>
          [...document.querySelectorAll('.we-bar-group')]
            .map((group) => (group.classList.contains('is-folded') ? '1' : '0'))
            .join('')
        let since = performance.now()
        let last = state()
        const end = since + 5000
        while (performance.now() < end) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          const next = state()
          if (next !== last) last = next
          else if (performance.now() - since > 300) return
        }
      })
      assert.equal(
        await page.evaluate(
          () => document.querySelector('.we-bar-button[aria-label="插入"]')?.offsetParent !== null
        ),
        true,
        `${width} 宽时「插入」不在工具条上，插入类操作又被藏起来了`
      )
      await clickCite(page)
      await page.waitForSelector('.reference-sheet', { timeout: 5000 })
      await page.locator('.reference-close').click()
      await page.waitForFunction(() => !document.querySelector('.reference-sheet'), undefined, {
        timeout: 5000
      })
    }
    // The editor asks the shell for a reference; typed here so the picker is
    // opened through the same call the editor makes.
    await clickCite(page)
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    // The library's rows are there, and the search narrows them.
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-row').length > 0,
      undefined,
      { timeout: 8000 }
    )
    assert.match(await page.locator('.reference-sheet').innerText({ timeout: 5000 }), /A Small Fixture Paper/)

    // A library row is a citation: pick it and the reference carries the paper's
    // own id, so citing the same paper again is the same entry rather than a
    // second one that happens to look alike.
    await page.locator('.reference-row').first().click({ timeout: 5000 })
    await page.waitForFunction(
      () => !document.querySelector('.reference-sheet'),
      undefined,
      { timeout: 5000 }
    )
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 8000 }
    )
    const cited = await page.evaluate(
      async (file) => JSON.parse(await window.api.e2e.readFile(file)),
      join(app.seed.project, '文稿', '开题报告', 'references.json')
    )
    assert.deepEqual(cited.map((item) => item.id), [`paper-${PAPER_ID}`])
    assert.equal(cited[0].title, 'A Small Fixture Paper')

    // Then the search, on a picker opened again.
    await clickCite(page)
    await page.waitForSelector('.reference-sheet', { timeout: 5000 })
    await page.locator('.reference-input').fill('Turing', { timeout: 5000 })
    assert.equal(await page.locator('.reference-row').count(), 1)

    // .bib goes through the main process's picker, the parser and back.
    await page.evaluate((file) => window.api.e2e.dialog({ paths: [file] }), app.seed.bib)
    await page
      .locator('.reference-foot button', { hasText: '从 .bib / .ris 导入' })
      .click({ timeout: 5000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.reference-imported .reference-row').length === 1,
      undefined,
      { timeout: 8000 }
    )
    assert.match(await page.locator('.reference-imported').innerText({ timeout: 5000 }), /A BibTeX Paper/)

    // Picking one inserts a citation; the references land in the file.
    await page.locator('.reference-imported .reference-row').click({ timeout: 5000 })
    await page.waitForFunction(
      () => !document.querySelector('.reference-sheet'),
      undefined,
      { timeout: 5000 }
    )
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 8000 }
    )
    const references = await page.evaluate(
      (file) => window.api.e2e.readFile(file),
      join(app.seed.project, '文稿', '开题报告', 'references.json')
    )
    const parsed = JSON.parse(references)
    const bibbed = parsed.find((item) => item.title === 'A BibTeX Paper')
    assert.ok(bibbed, '.bib 里那篇没进 references.json')
    // The importer's id, not the key: it is what a second citation of the same
    // entry would match, and it must be there before the first save.
    assert.ok(bibbed.id, '文献没有 id')
  } catch (error) {
    console.log(await app.screenshot('writing-reference-fail'))
    throw error
  }
})
