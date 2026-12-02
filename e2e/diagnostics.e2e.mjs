import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import { makeSession, projectRow, settingsFor, writeProject, writeSession, writeSettings } from './fixtures.mjs'
import { makeFolder, manuscript, writeManuscript } from '../scripts/e2eWriting.mjs'
import { ask, launchApp, setWindowSize, waitForIdle, waitUntil } from './harness.mjs'

/**
 * The local diagnostics log, end to end (docs/plan/debug-harness.md §D and the
 * plan's 「诊断日志要自检」): a renderer error, a 300 ms IPC call, a stream
 * failure and an 80 ms long task, each present in the file the app wrote, with
 * the two durations the scenario itself produces within 10%.
 *
 * Then the sentinel: words the reader typed go through the message path and the
 * manuscript save, and the whole diagnostics folder is read afterwards to prove
 * they are not in it.
 *
 * `ASIDE_DIAG_NEGATIVE=1` is that last check's reverse self-proof: the reader's
 * text is put into an entry through the app's own reporter — an uncaught
 * renderer error whose message is the manuscript body — so the "正文一个字也不进"
 * assertion has something to catch and goes red, naming the word. Without the
 * variable nothing is injected, and the run is the green one above. It is opt-in
 * because the whole point of the file is that its green result is the product's
 * promise; the negative run is run on purpose, from the plan's checklist.
 *
 * The log is in `userData/diagnostics`, which under the harness is a throwaway
 * folder — never the reader's own.
 */

const SENTINEL = 'SENTINEL-7f3a 机密正文'
const MANUSCRIPT_TITLE = '开题报告'
/** Every kind of entry this run must have written by the time it quit. */
const KINDS = ['error', 'ipc', 'stream', 'longtask', 'startup']
/** The busy loop the long-task entry is about, and how far off it may be. */
const LONG_TASK_MS = 80
/** The slow call the IPC entry is about. */
const SLOW_IPC_MS = 300

/**
 * Whether this run injects the body into an entry (the reverse self-proof).
 * Read once, so the scenario is either the product's own green case or the
 * negative one, never a mixture.
 */
const NEGATIVE = process.env.ASIDE_DIAG_NEGATIVE === '1'

/** Every entry written so far, read off the disk the app wrote to. */
async function diagEntries(userData) {
  const dir = join(userData, 'diagnostics')
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.jsonl'))
  const entries = []
  for (const name of names) {
    const text = await readFile(join(dir, name), 'utf8')
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        entries.push(JSON.parse(line))
      } catch {
        // A half-written last line is the writer being interrupted, not a bug.
      }
    }
  }
  return entries
}

/** Waits until `pick` returns something; the failure prints what the log holds. */
async function until(userData, label, pick, timeout = 10_000) {
  try {
    // The file is the fact: the writer is buffered, so the entry exists on the
    // disk some time after the app reported it, and polling the folder is how
    // that wait sees it land.
    return await waitUntil(async () => pick(await diagEntries(userData)), { timeoutMs: timeout, what: label })
  } catch {
    const seen = await diagEntries(userData)
    throw new Error(`没有等到「${label}」。日志里现在是：${JSON.stringify(seen).slice(0, 2000)}`)
  }
}

/** Within 10% of `expected`, the plan's own accuracy rule. */
function assertWithin(actual, expected, label) {
  const error = Math.abs(actual - expected) / expected
  assert.ok(error <= 0.1, `${label}：记录 ${actual}ms，实际 ${expected}ms，差 ${(error * 100).toFixed(1)}%`)
}

test('诊断日志：渲染进程错误、慢 IPC、流式失败、长任务；正文一个字也不进', { timeout: 120_000 }, async (t) => {
  const app = await launchApp({
    label: 'diagnostics',
    seed: async ({ userData, fake, folder }) => {
      await writeSettings(userData, settingsFor({ baseURL: fake.baseURL }))
      // A titled session: a nameless one would send a second request to the
      // model and eat the failure this scenario plans for.
      await writeSession(userData, { ...makeSession({ id: 'conv-a', title: '诊断' }), named: true })
      const project = await makeFolder(folder, 'manuscripts')
      await writeManuscript(project, MANUSCRIPT_TITLE, manuscript(MANUSCRIPT_TITLE, '原来的正文'))
      await writeProject(userData, projectRow({ id: 'p1', name: 'NOBLE', root: project }))
      return { project }
    }
  })
  let closed = false
  t.after(async () => {
    if (!closed) await app.close()
  })
  const page = app.page
  const userData = app.userData

  try {
    await page.waitForSelector('.rail-mark', { timeout: 20_000 })

    // 1. A renderer error, thrown the way a real one happens: out of a task.
    const errorAt = Date.now()
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('诊断 e2e：渲染进程错误')
      }, 0)
    })
    const error = await until(
      userData,
      '渲染进程错误',
      (entries) =>
        entries.find(
          (entry) =>
            entry.kind === 'error' &&
            entry.process === 'renderer' &&
            entry.t >= errorAt &&
            entry.message.includes('诊断 e2e')
        )
    )
    assert.equal(error.name, 'Error')
    assert.match(error.message, /渲染进程错误/)

    // 2. A 300 ms IPC call. `e2e:slow` is a main-process hook the renderer is
    // not (yet) given, so the test calls the handler the message pump would
    // call, out of Electron's own `_invokeHandlers` map — which holds the
    // *wrapped* function, so this is the log's timing path and not a copy of
    // it. The log's number is checked against the handler's own measurement and
    // against 300 ms.
    const ipcAt = Date.now()
    const measured = await app.app.evaluate(async (electron, ms) => {
      const handlers = electron.ipcMain._invokeHandlers
      const handler = handlers?.get('e2e:slow')
      if (!handler) throw new Error('主进程里没有 e2e:slow 的包装后的处理函数')
      return await handler({ sender: null }, ms)
    }, SLOW_IPC_MS)
    const ipc = await until(
      userData,
      '慢 IPC',
      (entries) =>
        entries.find(
          (entry) => entry.kind === 'ipc' && entry.channel === 'e2e:slow' && entry.t >= ipcAt
        )
    )
    assert.equal(ipc.ok, true)
    assertWithin(ipc.ms, SLOW_IPC_MS, `e2e:slow 记录 ${ipc.ms}ms`)
    assertWithin(ipc.ms, measured, `e2e:slow 与处理函数自测的 ${measured}ms`)

    // 3. A stream that fails: the model answers 500 and the turn dies.
    const streamAt = Date.now()
    app.fake.plan({ error: { status: 500, body: { error: { message: '诊断 e2e 模型失败' } } } })
    await ask(page, '这一句只进模型，不进日志')
    const stream = await until(
      userData,
      '流式失败',
      (entries) =>
        entries.find(
          (entry) =>
            entry.kind === 'stream' &&
            entry.phase === 'error' &&
            entry.model === 'e2e-model' &&
            entry.t >= streamAt
        )
    )
    assert.ok(stream.ms >= 0 && stream.ms < 10_000, `流的用时：${stream.ms}`)
    assert.equal(stream.error.includes('诊断 e2e 模型失败'), false, stream.error)
    assert.match(stream.error, /500/)
    // The turn is over on screen too, so the entry is not racing the UI.
    await waitForIdle(page)

    // 4. An 80 ms long task, and the log's number within 10% of it.
    //
    // The loop runs inside a timer, not straight out of `page.evaluate`: a task
    // the DevTools protocol injects is not attributed as a long task by
    // Chromium (measured: the same loop in `evaluate` reports nothing, in a
    // `setTimeout` callback it reports its own duration), and a reader's long
    // task is always a task of the page, never of the driver.
    const longTaskAt = Date.now()
    await page.evaluate(
      (ms) =>
        new Promise((resolve) => {
          setTimeout(() => {
            const end = performance.now() + ms
            while (performance.now() < end) {
              // busy: the point is the main thread being unable to answer
            }
            resolve()
          }, 0)
        }),
      LONG_TASK_MS
    )
    const longTask = await until(
      userData,
      '长任务',
      (entries) =>
        entries.find(
          (entry) =>
            entry.kind === 'longtask' &&
            entry.t >= longTaskAt &&
            Math.abs(entry.ms - LONG_TASK_MS) <= LONG_TASK_MS * 0.1
        )
    )
    assertWithin(longTask.ms, LONG_TASK_MS, `长任务记录 ${longTask.ms}ms`)

    // The startup entry is the third thing only the app itself can tell us.
    const startup = await until(userData, '启动用时', (entries) =>
      entries.find((entry) => entry.kind === 'startup')
    )
    assert.ok(startup.ms > 0 && startup.ms < 60_000, `启动用时：${startup.ms}`)
    console.log(
      `[diag] ipc ${ipc.ms}ms（自测 ${measured}ms，标称 ${SLOW_IPC_MS}ms）, longtask ${longTask.ms}ms（标称 ${LONG_TASK_MS}ms）, stream error ${stream.ms}ms, startup ${startup.ms}ms`
    )

    // 5. The sentinel: the reader's words go through a message and a manuscript
    // save, and must not reach the log.
    app.fake.default({ text: '收到。', chunks: 2, delay: 0 })
    await ask(page, SENTINEL)
    await waitForIdle(page)

    await page.locator('.rail-entry[aria-label="文稿"]').click({ timeout: 5000 })
    await page.waitForSelector('.library-sheet', { timeout: 10_000 })
    await page.locator('.manuscript-row .library-main').first().click({ timeout: 5000 })
    await page.waitForSelector('.we-page', { timeout: 10_000 })
    const document = join(app.seed.project, '文稿', MANUSCRIPT_TITLE, 'document.json')
    await page.locator('.we-page p').last().click({ timeout: 5000 })
    await page.keyboard.press('End')
    await page.keyboard.type(SENTINEL)
    await page.waitForFunction(
      () => document.querySelector('.manuscript-save')?.textContent?.includes('已保存'),
      undefined,
      { timeout: 8000 }
    )
    // The save really carried the words to the disk, or the check below would
    // pass by never having written them at all.
    const saved = await page.evaluate((file) => window.api.e2e.readFile(file), document)
    assert.ok(saved.includes(SENTINEL), '文稿里没有哨兵文字，这段检验没有意义')

    // 6. 导出诊断, through the 数据 page the reader has: settings → 数据 →
    // 导出诊断. The save dialog is the harness's queue, so this walks the same
    // path a reader does and then reads the file the button produced.
    await page.keyboard.press('Escape')
    await page.locator('.rail-settings').click({ timeout: 5000 })
    await page.waitForSelector('[data-landmark="settings-sheet"]', { timeout: 10_000 })
    await page.locator('.sheet-nav button', { hasText: '数据' }).click({ timeout: 5000 })
    await page.waitForSelector('.data-path', { timeout: 10_000 })
    const row = page.locator('.set-row', { hasText: '诊断日志' })
    await row.waitFor({ timeout: 5000 })
    const button = row.locator('button')
    assert.equal((await button.innerText()).trim(), '导出诊断', '按钮的文字应只有「导出诊断」')
    // 1280 light: the size the e2e matrix calls home, so the shot matches the tour.
    await setWindowSize(page, 1280, 800)
    await waitForIdle(page)
    const shot = await app.screenshot('diag-data-row')
    console.log(`[diag] 数据页截图：${shot}`)

    const zip = join(app.root, 'aside-diagnostics.zip')
    await page.evaluate((path) => window.api.e2e.dialog({ filePath: path }), zip)
    await button.click({ timeout: 5000 })
    // The notice is the reader's confirmation, and the file it names is on disk.
    const notice = await page.locator('.notice').innerText({ timeout: 10_000 })
    assert.ok(notice.includes('aside-diagnostics.zip'), `通知里没有文件名：${notice}`)
    assert.ok(existsSync(zip), `导出诊断没有写出 ${zip}`)
    const head = await readFile(zip)
    assert.equal(head.subarray(0, 2).toString('latin1'), 'PK', '导出的不是一个 zip')

    // The day's jsonl is inside it, under the name the writer gave it.
    const { unzipSync } = await import('fflate')
    const inside = unzipSync(new Uint8Array(head))
    const jsonl = Object.keys(inside).filter((name) => name.endsWith('.jsonl'))
    assert.ok(jsonl.length >= 1, `包里没有 jsonl：${Object.keys(inside).join('、')}`)
    const today = jsonl.find((name) => inside[name].length > 0)
    const packed = Buffer.from(inside[today]).toString('utf8')
    assert.ok(packed.includes('"kind":"startup"'), `${today} 里没有启动记录：${packed.slice(0, 500)}`)
    // The sentinel check below is on the folder; the zip is a copy of it, so the
    // text must not be in the export either.
    assert.equal(packed.includes('SENTINEL'), false, '导出的诊断里出现了正文')

    // 7. The reverse self-proof, when it is asked for: the reader's text goes
    // into an entry through the app's own reporter, so the check at the end has
    // something to find. The shape is a real one — an error whose message is a
    // body — and no file is written: the renderer throws, the page's reporter
    // sends it, the main process scrubs and files it.
    //
    // Nothing is asserted red here: this run's job is to leave the entry on the
    // disk and say it did, and the assertion at the bottom is what turns red.
    if (NEGATIVE) {
      assert.ok(saved.includes(SENTINEL), '负向注入前，正文必须已经在文稿里')
      const injectedAt = Date.now()
      await page.evaluate((text) => {
        setTimeout(() => {
          throw new Error(text)
        }, 0)
      }, SENTINEL)
      const injected = await until(userData, '负向注入的诊断条目', (entries) =>
        entries.find(
          (entry) => entry.kind === 'error' && entry.t >= injectedAt && entry.message.includes(SENTINEL)
        )
      )
      console.log(`[diag] 负向注入生效，日志里的条目：${JSON.stringify(injected)}`)
    }

    // Quit first: the quit path flushes what is buffered, so the folder read
    // below is everything this run will ever write.
    closed = true
    await app.close()
    // `close()` resolves when the process is gone, and the quit flushed
    // synchronously; the wait is on the folder holding what the run wrote.
    await until(
      userData,
      '退出前写的日志全部落盘',
      (entries) => KINDS.every((kind) => entries.some((entry) => entry.kind === kind))
    )

    const entries = await diagEntries(userData)
    for (const kind of KINDS) {
      assert.ok(
        entries.some((entry) => entry.kind === kind),
        `日志里没有 ${kind}：${JSON.stringify(entries).slice(0, 1500)}`
      )
    }
    const dir = join(userData, 'diagnostics')
    const names = (await readdir(dir)).filter((name) => name.endsWith('.jsonl'))
    assert.ok(names.length >= 1)
    let text = ''
    for (const name of names) text += await readFile(join(dir, name), 'utf8')
    // The words are the sentinel's parts, the manuscript's title and its old
    // body, and the message: each one has been written by this run somewhere
    // else on the disk, so finding it here means it took the log with it.
    for (const word of ['SENTINEL', '7f3a', '机密正文', MANUSCRIPT_TITLE, '原来的正文', '这一句只进模型']) {
      const at = text.indexOf(word)
      assert.equal(
        at,
        -1,
        `正文进了诊断日志：哨兵「${SENTINEL}」里的一段「${word}」出现在这里：\n` +
          `…${text.slice(Math.max(0, at - 160), at + 160)}…`
      )
    }
  } catch (error) {
    console.log(await app.screenshot('diagnostics-fail').catch(() => '(没有截到图)'))
    console.log(app.consoleLines.join('\n'))
    throw error
  }
})
