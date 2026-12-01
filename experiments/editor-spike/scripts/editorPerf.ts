/**
 * Drives the editor in a real Chromium to prove the page works and to measure
 * what it costs on the 46k-character sample.
 *
 * The browser is the Electron binary the project already depends on, launched
 * headless-ish: the window is created with `show: false`, nothing is ever
 * displayed, and the process is killed in a `finally`. No provider is called
 * and no file outside `out/` is written.
 *
 * Run with vite already serving `editor/`:
 *   pnpm vite experiments/editor-spike          # or: node scripts/serve.mjs
 *   node --experimental-strip-types scripts/editorPerf.ts
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'

const HERE = import.meta.dirname
const OUT = join(HERE, '..', 'out')
const BASE = process.env.EDITOR_URL ?? 'http://localhost:5199/'

interface Measurement {
  label: string
  ms: number
  detail?: string
}

const results: Measurement[] = []
const shots: string[] = []

function record(label: string, ms: number, detail?: string): void {
  results.push({ label, ms: Math.round(ms * 10) / 10, detail })
  console.log(`${label.padEnd(46)} ${ms.toFixed(1).padStart(8)} ms${detail ? `  ${detail}` : ''}`)
}

async function main(): Promise<void> {
  mkdirSync(join(OUT, 'shots', 'editor'), { recursive: true })
  // Playwright's own Chromium is not downloaded here (no network), so the
  // project's Electron is launched as a hidden window with a debugging port and
  // Playwright attaches over CDP. It exits on its own after `HARNESS_TTL_MS`, is
  // killed in the `finally`, and never shows a window.
  const electron = join(HERE, '..', '..', '..', 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
  const port = 9333
  const child = spawn(
    electron,
    [join(HERE, '..', '.harness-editor', 'main.cjs'), '--no-sandbox', `--remote-debugging-port=${port}`],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EDITOR_URL: BASE, HARNESS_TTL_MS: '120000' } }
  )
  child.stdout.on('data', (chunk: Buffer) => process.stdout.write(`[electron] ${chunk}`))
  child.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString()
    if (!text.includes('DevTools listening')) process.stderr.write(`[electron] ${text}`)
  })
  let browser: Browser | null = null
  try {
    // Wait for the debugging endpoint, then attach.
    let up = false
    for (let attempt = 0; attempt < 100 && !up; attempt += 1) {
      try {
        up = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    if (!up) throw new Error('Electron did not open a debugging port')
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    const context = browser.contexts()[0] ?? (await browser.newContext({ viewport: { width: 1440, height: 960 } }))
    const page = context.pages()[0] ?? (await context.newPage())
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })

    // `networkidle` never fires: MathLive keeps a font request open, so the
    // harness waits for the element instead.
    await page.goto(BASE, { waitUntil: 'load', timeout: 60_000 })
    await page.waitForFunction(() => Boolean((window as unknown as { manuscriptEditor?: unknown }).manuscriptEditor), null, {
      timeout: 30_000
    })

    // --- The page is usable at all ----------------------------------------
    const headingCount = await page.locator('.ProseMirror h1, .ProseMirror h2, .ProseMirror h3').count()
    const figureNumber = await page.locator('.ProseMirror .caption-prefix').first().textContent()
    const equationNumber = await page.locator('.ProseMirror .math-display-row').first().getAttribute('data-equation')
    record('initial render', 0, `${headingCount} headings, first caption "${figureNumber?.trim()}", first equation "${equationNumber}"`)

    await page.screenshot({ path: join(OUT, 'shots', 'editor', 'initial.png'), fullPage: false })
    shots.push('shots/editor/initial.png')

    // --- Typing latency on the 46k-character sample -----------------------
    await page.evaluate(async () => {
      await (window as never as { manuscriptEditor: { load(name: string): Promise<void> } }).manuscriptEditor.load('long')
    })
    await page.waitForTimeout(500)
    const longChars = await page.evaluate(() => (window as never as { manuscriptEditor: { plainText(): string } }).manuscriptEditor.plainText().length)

    // Typing at the end of the document, one transaction per character, which
    // is what a real keystroke does. Two numbers are taken: the synchronous
    // dispatch (transaction, decorations, DOM) and the frame it lands in.
    const typing = await page.evaluate(async () => {
      const view = (window as never as { manuscriptEditor: { view: unknown } }).manuscriptEditor.view as {
        state: { tr: unknown; doc: { content: { size: number } } }
        dispatch: (tr: unknown) => void
        focus: () => void
      }
      view.focus()
      const dispatch: number[] = []
      const frame: number[] = []
      for (let index = 0; index < 50; index += 1) {
        const started = performance.now()
        const state = view.state as unknown as {
          tr: { insertText: (text: string, pos: number) => unknown }
          selection: { to: number }
        }
        // Typing at the caret is what a keystroke does.
        view.dispatch(state.tr.insertText('字', state.selection.to))
        const dispatched = performance.now()
        // Let the browser paint so the frame cost includes layout.
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
        dispatch.push(dispatched - started)
        frame.push(performance.now() - started)
      }
      const median = (values: number[]): number => values.slice().sort((left, right) => left - right)[Math.floor(values.length / 2)]
      const p95 = (values: number[]): number => values.slice().sort((left, right) => left - right)[Math.floor(values.length * 0.95)]
      return { dispatch: median(dispatch), dispatchP95: p95(dispatch), frame: median(frame) }
    })
    record(
      'keystroke, end of 46k document',
      typing.dispatch,
      `dispatch p95 ${typing.dispatchP95.toFixed(1)} ms, frame ${typing.frame.toFixed(1)} ms`
    )

    // Typing in the *middle*: the plugin has to decorate the rest of the
    // document too, which is the case that could go quadratic.
    const middleTyping = await page.evaluate(async () => {
      const view = (window as never as { manuscriptEditor: { view: unknown } }).manuscriptEditor.view as {
        state: { tr: unknown; doc: { content: { size: number } } }
        dispatch: (tr: unknown) => void
      }
      const state = view.state as unknown as {
        tr: unknown
        doc: { resolve: (pos: number) => unknown; content: { size: number } }
      }
      const dispatch: number[] = []
      const frame: number[] = []
      const half = Math.floor(state.doc.content.size / 2)
      for (let index = 0; index < 20; index += 1) {
        const started = performance.now()
        // `insertText` alone moves the caret with the insert, which is what
        // typing in the middle does; no explicit selection is needed. The
        // transaction is built from the *current* state each time — holding one
        // across dispatches is a mismatched transaction.
        const current = view.state as unknown as { tr: { insertText: (text: string, pos: number) => unknown } }
        view.dispatch(current.tr.insertText('字', half + index))
        dispatch.push(performance.now() - started)
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
        frame.push(performance.now() - started)
      }
      const median = (values: number[]): number => values.slice().sort((left, right) => left - right)[Math.floor(values.length / 2)]
      return { dispatch: median(dispatch), frame: median(frame) }
    })
    record(
      'keystroke, middle of 46k document',
      middleTyping.dispatch,
      `frame ${middleTyping.frame.toFixed(1)} ms`
    )

    // --- Scroll: how long a whole-document scroll takes ---------------------
    await page.evaluate(() => {
      const scroller = document.querySelector('.sheet') as HTMLElement | null
      if (scroller) scroller.scrollTop = 0
      else window.scrollTo(0, 0)
    })
    const scroll = await page.evaluate(async () => {
      // The sheet scrolls inside `.sheet`, not the window, so the toolbar and
      // the status bar can stay put.
      const scroller =
        (document.querySelector('.sheet') as HTMLElement | null) ??
        (document.scrollingElement as HTMLElement) ??
        document.documentElement
      const height = scroller.scrollHeight
      const started = performance.now()
      for (let step = 0; step <= 40; step += 1) {
        scroller.scrollTop = (height * step) / 40
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
      }
      return { ms: performance.now() - started, frames: 41, height }
    })
    record(
      'scroll through the document',
      scroll.ms,
      `${scroll.frames} frames over ${Math.round(scroll.height)} px = ${(scroll.ms / scroll.frames).toFixed(1)} ms/frame`
    )

    // --- Renumbering: one full pass over the document ----------------------
    const numbering = await page.evaluate(() => {
      const api = (window as never as {
        manuscriptEditor: { renumber(): number; numbering(): unknown }
      }).manuscriptEditor
      const samples: number[] = []
      for (let index = 0; index < 20; index += 1) {
        const started = performance.now()
        api.renumber()
        samples.push(performance.now() - started)
      }
      samples.sort((left, right) => left - right)
      return {
        median: samples[Math.floor(samples.length / 2)],
        p95: samples[Math.floor(samples.length * 0.95)],
        objects: JSON.stringify(api.numbering()).length
      }
    })
    record('full renumber pass', numbering.median, `p95 ${numbering.p95.toFixed(1)} ms`)

    // --- Suggestion mode end to end ---------------------------------------
    const suggestion = await page.evaluate(async () => {
      const api = (window as never as {
        manuscriptEditor: {
          load(name: string): void
          setRecording(on: boolean): void
          view: { state: unknown; dispatch: (tr: unknown) => void }
          suggestions(): Array<{ id: string; author: string; inserted: string; deleted: string }>
          resolve(id: string, decision: 'accept' | 'reject'): void
          plainText(): string
        }
      }).manuscriptEditor
      await api.load('zh-proposal')
      api.setRecording(true)
      const view = api.view as unknown as {
        state: { selection: { to: number } }
        dispatch: (tr: unknown) => void
      }
      const text = api.plainText()
      // Type through the editor so the recording plugin sees the transaction.
      const state = view.state as unknown as { tr: { insertText: (text: string, pos: number) => unknown } }
      view.dispatch(state.tr.insertText('模型插入的句子。', (view.state as unknown as { selection: { to: number } }).selection.to))
      api.setRecording(false)
      const pending = api.suggestions()
      const beforeAccept = api.plainText()
      if (pending[0]) api.resolve(pending[0].id, 'accept')
      const afterAccept = api.plainText()
      return { pending, beforeAccept, afterAccept, textLength: text.length }
    })
    record(
      'suggestion: type then accept',
      0,
      `${suggestion.pending.length} suggestion(s), "${suggestion.pending[0]?.inserted ?? ''}" inserted, text kept=${suggestion.afterAccept.includes('模型插入的句子。')}`
    )

    // --- Model-facing API: a replacement over a range ----------------------
    const replacement = await page.evaluate(async () => {
      const api = (window as never as {
        manuscriptEditor: {
          load(name: string): void
          view: { state: unknown; dispatch: (tr: unknown) => void }
          suggest(from: number, to: number, text: string, author: string): boolean
          suggestions(): Array<{ id: string; deleted: string; inserted: string }>
          resolve(id: string, decision: 'accept' | 'reject'): void
          plainText(): string
        }
      }).manuscriptEditor
      await api.load('zh-proposal')
      const text = api.plainText()
      // The model-facing entry point takes the range and the replacement text;
      // author and time are stamped here, as the agent would.
      api.suggest(1, 12, '这是模型给出的新句子。', '模型')
      const pending = api.suggestions()
      if (pending[0]) api.resolve(pending[0].id, 'reject')
      return { pending, restored: api.plainText() === text }
    })
    record(
      'suggestion API: replace a range, reject',
      0,
      `${replacement.pending[0]?.deleted.length ?? 0} chars replaced, document restored=${replacement.restored}`
    )

    // --- Screenshots of the real editor -----------------------------------
    await page.evaluate(async () => {
      await (window as never as { manuscriptEditor: { load(name: string): Promise<void> } }).manuscriptEditor.load('stress')
    })
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(OUT, 'shots', 'editor', 'stress.png') })
    shots.push('shots/editor/stress.png')
    // The table, the footnote and the suggestion marks are further down.
    await page.evaluate(() => {
      const target = document.querySelector('.ProseMirror table')
      target?.scrollIntoView({ block: 'start' })
    })
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(OUT, 'shots', 'editor', 'stress-table.png') })
    shots.push('shots/editor/stress-table.png')
    await page.evaluate(async () => {
      const api = (window as never as { manuscriptEditor: { load(name: string): Promise<void>; view: unknown } }).manuscriptEditor
      await api.load('zh-proposal')
    })
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(OUT, 'shots', 'editor', 'zh-proposal.png') })
    shots.push('shots/editor/zh-proposal.png')

    const summary = {
      base: BASE,
      sampleChars: longChars,
      measurements: results,
      screenshots: shots,
      pageErrors: errors
    }
    writeFileSync(join(OUT, 'editor-perf.json'), JSON.stringify(summary, null, 1) + '\n')
    console.log(`\nwrote ${join(OUT, 'editor-perf.json')}`)
    if (errors.length) {
      console.log('\npage errors:')
      for (const error of errors) console.log('  ' + error)
    }
  } finally {
    if (browser) await browser.close()
    // Only this harness's own process, by the PID just started.
    child.kill('SIGTERM')
    setTimeout(() => child.kill('SIGKILL'), 3000)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
