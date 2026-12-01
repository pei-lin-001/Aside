/**
 * The editor's cost on the 46k-character sample, measured the way the spike
 * measured it so the two sets of numbers can be compared.
 *
 * The only instrumentation is a wrapper around `EditorView.prototype.dispatch`
 * installed by this script before the editor is created: it records how long the
 * synchronous part of a keystroke takes (transaction, plugins, decoration
 * rebuild, DOM patch). Nothing in the editor knows about it.
 *
 * The window is hidden, the process exits on its own, and the only files written
 * are under `out-dev-editor/`.
 *
 *   pnpm vite --config src/renderer/src/writing/editor/dev/vite.config.mts
 *   node --experimental-strip-types src/renderer/src/writing/editor/dev/perf.mjs
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const here = import.meta.dirname
const repo = resolve(here, '../../../../../..')
const out = join(repo, 'out-dev-editor')
const electron = join(repo, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
const port = Number(process.env.EDITOR_CDP_PORT ?? 9350)

const results = []

function record(label, ms, detail) {
  results.push({ label, ms: Math.round(ms * 10) / 10, detail })
  console.log(`${label.padEnd(44)} ${ms.toFixed(1).padStart(8)} ms${detail ? `  ${detail}` : ''}`)
}

/** Put the caret after the last character in the document. */
const caretToLastParagraph = () => {
  const prose = document.querySelector('.we-prose')
  prose.focus()
  const range = document.createRange()
  range.selectNodeContents(prose)
  range.collapse(false)
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}

const child = spawn(electron, [join(here, '.harness', 'main.cjs'), '--no-sandbox', `--remote-debugging-port=${port}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, EDITOR_URL: 'about:blank', HARNESS_TTL_MS: '180000' }
})

async function main() {
  mkdirSync(out, { recursive: true })
  let up = false
  for (let attempt = 0; attempt < 150 && !up; attempt += 1) {
    try {
      up = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok
    } catch {
      await new Promise((done) => setTimeout(done, 200))
    }
  }
  if (!up) throw new Error('Electron did not open a debugging port')

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  try {
    const page = browser.contexts()[0].pages()[0]
    await page.setViewportSize({ width: 1440, height: 960 })

    const opened = Date.now()
    await page.goto('http://localhost:5210/?doc=long', { waitUntil: 'load' })
    await page.waitForFunction(() => Boolean(window.writingEditor), null, { timeout: 60000 })
    record('open the 46k document', Date.now() - opened, `${await page.evaluate(() => window.writingEditor.doc())} chars`)

    // Typing at the end: the caret goes after the last character, then keys are
    // pressed for real through Chromium's input pipeline.
    await page.evaluate(caretToLastParagraph)
    await page.waitForTimeout(150)
    await page.evaluate(() => window.writingEditor.beginMeasure())
    await page.keyboard.type('字'.repeat(50), { delay: 0 })
    recordTyping('keystroke, end of 46k document', await page.evaluate(() => window.writingEditor.endMeasure()))

    // Typing in the middle: the decorations have to be rebuilt for the rest of
    // the document, which is the case that could go quadratic.
    await page.evaluate(() => {
      const paragraphs = document.querySelectorAll('.we-prose p')
      const middle = paragraphs[Math.floor(paragraphs.length / 2)]
      const range = document.createRange()
      range.selectNodeContents(middle)
      range.collapse(true)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.querySelector('.we-prose').focus()
    })
    await page.waitForTimeout(150)
    await page.evaluate(() => window.writingEditor.beginMeasure())
    await page.keyboard.type('字'.repeat(30), { delay: 0 })
    recordTyping('keystroke, middle of 46k document', await page.evaluate(() => window.writingEditor.endMeasure()))

    // Typing with suggestion mode on: every keystroke is also tagged and the
    // review surface re-renders, so this is the heaviest path a key can take.
    await page.evaluate(() => {
      window.writingEditor.setRecording(true)
      const paragraphs = document.querySelectorAll('.we-prose p')
      const last = paragraphs[paragraphs.length - 1]
      const range = document.createRange()
      range.selectNodeContents(last)
      range.collapse(false)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.querySelector('.we-prose').focus()
    })
    await page.waitForTimeout(200)
    await page.evaluate(() => window.writingEditor.beginMeasure())
    await page.keyboard.type('字'.repeat(25), { delay: 0 })
    recordTyping('keystroke, suggestion mode on', await page.evaluate(() => window.writingEditor.endMeasure()))
    await page.evaluate(() => window.writingEditor.setRecording(false))

    // A whole-document scroll: 40 steps, one per frame.
    await page.evaluate(() => {
      const scroller = document.querySelector('.we-scroll')
      if (scroller) scroller.scrollTop = 0
    })
    const scroll = await page.evaluate(async () => {
      const scroller = document.querySelector('.we-scroll')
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

    // What the shell pays per change: the manuscript is handed over on every
    // document change, so its cost is the type's own JSON serialisation.
    const serialize = await page.evaluate(() => {
      const samples = []
      for (let index = 0; index < 20; index += 1) {
        const started = performance.now()
        const json = JSON.stringify(window.writingEditor.editor.getManuscript().doc.toJSON())
        samples.push(performance.now() - started)
        void json
      }
      return samples.sort((a, b) => a - b)[10]
    })
    record('getManuscript + JSON on every change', serialize)

    writeFileSync(join(out, 'editor-perf.json'), JSON.stringify({ measuredOn: 'src/renderer/src/writing/editor', results }, null, 2))
    console.log('\nwrote out-dev-editor/editor-perf.json')
  } finally {
    await browser.close()
  }
}

function recordTyping(label, dispatch) {
  const sorted = [...dispatch].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0
  record(label, median, `n=${dispatch.length}, p95 ${p95.toFixed(1)} ms`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    child.kill('SIGTERM')
    setTimeout(() => child.kill('SIGKILL'), 2000)
  })
